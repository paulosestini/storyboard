/**
 * What the user decides about the current board: answers, notes, findings, approval. Text
 * still being typed is asked for when it is needed, not before: the last keys may still be
 * on their way to the state. Nothing here knows about screens or selections.
 */
import { lastRound, persistNow, persistSoon, type Runtime, withExcerpts } from './board'
import type { Host } from './host'
import {
  answersMessage,
  approvalMessage,
  approvalNotes,
  approvedPlanMarkdown,
  decisionsMessage,
  feedbackMessage,
} from './messages'
import { nextNoteId, recommendedOption } from './plan'
import { startingPoint } from './progress'
import { save } from './storage'
import type { Finding, Note, NoteKind, NoteTarget, Plan, Triage } from './types'
import { isLocked, plural } from './util'

const EMPTY_TRIAGE: Triage = { decision: null, choice: null, text: '', quote: null }

function newNote(notes: Note[], round: number, target: NoteTarget, kind: NoteKind, text: string): Note {
  return { id: nextNoteId(notes), round, target, kind, text, isSent: false }
}

/** Reads the note on the plan still being written: '' when there is none. */
export type TypedNote = () => Promise<string>

/** The round's unsent notes, now marked sent; the plan note not yet added goes too. */
async function takePending(host: Host, round: number, typedNote: TypedNote): Promise<Note[]> {
  const slot = host.state.notes
  const typed = await typedNote()
  if (typed) await slot.update(notes => [...notes, newNote(notes, round, { kind: 'general' }, 'comment', typed)])
  const notes = await slot.get()
  const pending = notes.filter(n => n.round === round && !n.isSent)
  if (pending.length > 0) await slot.update(() => notes.map(n => (n.round === round ? { ...n, isSent: true } : n)))
  return pending
}

export type Decisions = ReturnType<typeof decisions>

export function decisions(host: Host, rt: Runtime) {
  const { state, agent } = host
  const waiting = () => host.status(`Storyboard: waiting for ${agent.name}…`)
  /** The plan, while the findings take decisions; else null. */
  const inTriage = async (): Promise<Plan | null> => {
    const plan = await state.plan.get()
    return isLocked(plan, false, 'triage') ? null : plan
  }

  /** Whether notes can be added to the drafts now: in review, not while the agent revises. */
  const canNote = async () => !isLocked(await state.plan.get(), false, 'review')

  /** Changes a finding's decision, only while the findings take decisions. */
  const setTriage = async (id: string, fn: (t: Triage) => Triage) => {
    if (!(await inTriage())) return
    await state.triage.update(all => ({ ...all, [id]: fn(all[id] ?? EMPTY_TRIAGE) }))
    persistSoon(host, rt)
  }

  /** `run`, unless a send is already under way. The check and the mark are made at once, before anything is awaited. */
  const oneAtATime =
    <A extends unknown[]>(run: (...args: A) => Promise<void>) =>
    async (...args: A) => {
      if (rt.isSending) return
      rt.isSending = true
      try {
        await run(...args)
      } finally {
        rt.isSending = false
      }
    }

  return {
    canNote,
    setTriage,

    /** False when the drafts take no notes now. */
    addNote: async (target: NoteTarget, kind: NoteKind, text: string): Promise<boolean> => {
      if (!(await canNote())) return false
      const round = lastRound(await state.plan.get())
      if (!round) return false
      await state.notes.update(notes => [...notes, newNote(notes, round.n, target, kind, text)])
      persistSoon(host, rt)
      return true
    },
    deleteNote: async (id: string) => {
      await state.notes.update(notes => notes.filter(n => n.id !== id || n.isSent))
      persistSoon(host, rt)
    },
    /** Asks for a whole file to be written out, or takes the request back. */
    toggleElaborate: async (nodeId: string) => {
      if (!(await canNote())) return
      const round = lastRound(await state.plan.get())
      if (!round) return
      await state.notes.update(notes => {
        const isAsked = (n: Note) =>
          n.round === round.n &&
          !n.isSent &&
          n.kind === 'elaborate' &&
          n.target.kind === 'node' &&
          n.target.node === nodeId
        return notes.some(isAsked)
          ? notes.filter(n => !isAsked(n))
          : [...notes, newNote(notes, round.n, { kind: 'node', node: nodeId }, 'elaborate', '')]
      })
      persistSoon(host, rt)
    },
    markVisited: (id: string) => state.visited.update(list => (list.includes(id) ? list : [...list, id])),

    /** Picks an option; picking the same one again clears it. */
    setAnswerChoice: async (pointId: string, choice: string) => {
      await state.answers.update(a => ({
        ...a,
        [pointId]: { choice: a[pointId]?.choice === choice ? null : choice, text: a[pointId]?.text ?? '' },
      }))
      persistSoon(host, rt)
    },
    setAnswerText: async (pointId: string, text: string) => {
      await state.answers.update(a => ({ ...a, [pointId]: { choice: a[pointId]?.choice ?? null, text } }))
      persistSoon(host, rt)
    },
    sendAnswers: oneAtATime(async () => {
      const plan = await state.plan.get()
      if (!plan.clarify || isLocked(plan, false, 'clarify')) return
      const text = answersMessage(agent, plan, await state.answers.get())
      await save(host, plan, `answers-${plan.clarify.n}.md`, text)
      await state.plan.update(p => ({ ...p, isWaiting: true }))
      waiting()
      host.send(text)
    }),

    /** Sends the round's notes, and the one still being written. */
    submitFeedback: oneAtATime(async (typedNote: TypedNote) => {
      const plan = await state.plan.get()
      const round = lastRound(plan)
      if (!round || isLocked(plan, false, 'review')) return
      const pending = await takePending(host, round.n, typedNote)
      if (pending.length === 0) {
        host.notify('Add at least one note before submitting, or approve the plan.')
        return
      }
      const text = feedbackMessage(agent, round, pending, await state.visited.get())
      await save(host, plan, `feedback-${round.n}.md`, text)
      await state.plan.update(p => ({ ...p, isWaiting: true }))
      await host.changed({ kind: 'feedback' })
      await persistNow(host)
      waiting()
      host.notify(`Sent ${plural(pending.length, 'note')} to ${agent.name}`)
      host.send(text)
    }),
    /**
     * Approves round `shown`, the one on the user's screen: not one that arrived as they
     * pressed. Unsent notes, and the one still being written, go with it or are dropped.
     */
    approve: oneAtATime(async (shown: number, withNotes: boolean, typedNote: TypedNote) => {
      const plan = await state.plan.get()
      const round = lastRound(plan)
      if (!round || isLocked(plan, false, 'review')) return
      if (round.n !== shown) return host.notify(`Round ${round.n} just arrived: look at it before approving.`)
      // Before the agent is told to start: what its changes are measured against.
      const { built, ...start } = await startingPoint(host, plan, round)
      const approved: Plan = { ...plan, phase: 'approved', ...start }
      const triage = await state.triage.get()
      // With notes: they go with the approval, and stay listed as sent. Without: dropped.
      const notes = withNotes ? approvalNotes(round, await takePending(host, round.n, typedNote)) : ''
      const path = await save(
        host,
        approved,
        'approved-plan.md',
        approvedPlanMarkdown(approved, round, triage) + (notes ? `\n${notes}\n` : ''),
      )
      await state.notes.update(all => all.filter(n => !(n.round === round.n && !n.isSent)))
      rt.checkCount++
      await state.plan.update(() => approved)
      await state.built.update(() => built)
      rt.watchedTurn = undefined
      await host.changed({ kind: 'approved' })
      await persistNow(host)
      host.status('Storyboard: approved, implementing')
      host.send(approvalMessage(agent, approved, round, triage, path, notes))
    }),

    /** Every undecided finding with a recommendation: fix it that way. */
    acceptRecommended: async () => {
      const plan = await inTriage()
      if (!plan) return
      await state.triage.update(all => {
        const next = { ...all }
        for (const f of plan.review?.findings ?? []) {
          if (f.recommendation === null || next[f.id]?.decision) continue
          next[f.id] = { ...(next[f.id] ?? EMPTY_TRIAGE), decision: 'fix', choice: recommendedOption(f) }
        }
        return next
      })
      persistSoon(host, rt)
    },
    /** Every undecided minor finding: later. */
    deferMinor: async () => {
      const plan = await inTriage()
      if (!plan) return
      await state.triage.update(all => {
        const next = { ...all }
        for (const f of plan.review?.findings ?? []) {
          if (f.severity === 'minor' && !next[f.id]?.decision)
            next[f.id] = { ...(next[f.id] ?? EMPTY_TRIAGE), decision: 'later', choice: null }
        }
        return next
      })
      persistSoon(host, rt)
    },
    /** Moves a filtered candidate into the findings, undecided. False when it cannot be moved now. */
    promote: async (id: string): Promise<boolean> => {
      const r = (await inTriage())?.review
      const x = r?.filtered.find(f => f.id === id)
      if (!r || !x) return false
      const finding: Finding = {
        id: x.id,
        title: x.title,
        severity: x.severity,
        category: '',
        confidence: 'low',
        path: x.path,
        line: x.line,
        endLine: x.line,
        explanation: `${agent.name} left this out: ${x.reason}`,
        scenario: null,
        options: [],
        recommendation: null,
        isQuickFix: false,
        reply: null,
        isPromoted: true,
        excerpt: [],
        isFileRead: false,
      }
      const promoted = await withExcerpts(host, { ...r, findings: [finding] })
      await state.plan.update(p =>
        p.review
          ? {
              ...p,
              review: {
                ...p.review,
                findings: [...p.review.findings, ...promoted.findings],
                filtered: p.review.filtered.filter(f => f.id !== id),
              },
            }
          : p,
      )
      persistSoon(host, rt)
      return true
    },
    /** Sends the decisions. `saveTyped` saves a comment still being written, so it goes too. */
    sendDecisions: oneAtATime(async (saveTyped: () => Promise<void>) => {
      const plan = await inTriage()
      const r = plan?.review
      if (!plan || !r) return
      await saveTyped()
      const triage = await state.triage.get()
      const count = (d: string) => r.findings.filter(f => triage[f.id]?.decision === d).length
      const text = decisionsMessage(agent, plan, triage)
      if (count('fix') === 0 && count('discuss') === 0) {
        // Nothing to fix or talk about: the review ends here, with no turn spent.
        const closed: Plan = { ...plan, phase: 'closed' }
        await save(host, closed, `decisions-${r.n}.md`, text)
        await state.plan.update(() => closed)
        await persistNow(host)
        host.notify('Review closed: nothing to fix. Your decisions are saved.')
        return
      }
      await save(host, plan, `decisions-${r.n}.md`, text)
      await state.plan.update(p => ({ ...p, isWaiting: true }))
      await persistNow(host)
      waiting()
      host.send(text)
    }),
  }
}
