import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, Timer } from 'claude-code'

import type { Board, BoardKind, DraftNode, Finding, Note, NoteKind, NoteTarget, Plan, Review, Round, Saved, Screen, Triage, Verdict, View } from '../types'
import { forgetFields, startDrawing } from './fields'
import { boardOf, loadAll, planDir, save, saveState, sessionRoot } from './persist'
import {
  answersMessage,
  applyPresent,
  approvalNotes,
  approvedPlanMarkdown,
  boardSlug,
  builtSummary,
  decisionsMessage,
  EMPTY_PLAN,
  EMPTY_VIEW,
  excerptOf,
  feedbackMessage,
  homeScreen,
  locateLines,
  nextNoteId,
  recommendedOption,
  toClarify,
  toReview,
  uncoveredFindings,
  unplacedLines,
  verifyInstruction,
} from './plan'
import {
  CLARIFY_SPEC,
  CLARIFY_TOOL,
  type Dismissed,
  FINDINGS_SPEC,
  FINDINGS_TOOL,
  PRESENT_SPEC,
  PRESENT_TOOL,
  protocol,
  reviewProtocol,
  VERIFY_SPEC,
  VERIFY_TOOL,
} from './protocol'
import { findingWhere, isApprovedPhase, isFinished, isLocked, plural } from './util'
import { ClarifyView } from './views/clarify'
import type { Actions, Ctx } from './views/common'
import { DiagramView } from './views/diagram'
import { DraftView } from './views/draft'
import { FindingsView, shownFindings } from './views/findings'
import { Header, Section, withListButton } from './views/kit'
import { ListView } from './views/list'
import { Story } from './views/story'

const PANE = 'storyboard'
/** Rounds kept in session state; every round is also on disk. */
const ROUNDS_KEPT = 4

const planAtom = atom({ plugin: 'storyboard', key: 'plan' } as const, EMPTY_PLAN, { shape: 'plan-3' })
const notesAtom = atom({ plugin: 'storyboard', key: 'notes' } as const, [], { shape: 'notes-1' })
const answersAtom = atom({ plugin: 'storyboard', key: 'answers' } as const, {}, { shape: 'answers-1' })
const viewAtom = atom({ plugin: 'storyboard', key: 'view' } as const, EMPTY_VIEW, { shape: 'view-3' })
const triageAtom = atom({ plugin: 'storyboard', key: 'triage' } as const, {}, { shape: 'triage-1' })
const agentsAtom = atom({ plugin: 'storyboard', key: 'agents' } as const, [], { shape: 'agents-1' })
const visitedAtom = atom({ plugin: 'storyboard', key: 'visited' } as const, [], { shape: 'visited-1' })
const builtAtom = atom({ plugin: 'storyboard', key: 'built' } as const, [], { shape: 'built-1' })
const boardsAtom = atom({ plugin: 'storyboard', key: 'boards' } as const, [], { shape: 'boards-1' })
const viewingAtom = atom({ plugin: 'storyboard', key: 'viewing' } as const, null, { shape: 'viewing-1' })

/**
 * The main turn answering the pane (after Send, Submit or Approve), set at its start so a
 * turn already running is not mistaken for it. When it ends with the pane still waiting,
 * Claude answered in the transcript; when it ends after approval, the implementation is done.
 */
let watchedTurn: string | undefined
/** The current board's view, kept while an earlier board is open from the list. */
let parkedView: View | null = null
let saveTimer: Timer | null = null

const lastRound = (plan: Plan): Round | undefined => plan.rounds[plan.rounds.length - 1]
const setView = ($: EngineInterface, patch: Partial<View>) => update($, viewAtom, v => ({ ...v, ...patch }))

/**
 * Opens (or retitles) the pane. Docked beside the transcript it is at most 45% of the
 * terminal wide, a cap the person's drag cannot pass either; `full` asks for the whole
 * window, which only the person's own command or press can earn (Escape leaves it).
 */
/**
 * Storyboard draws in the terminal only. A session started elsewhere (the desktop app)
 * gets the command, which says so, and no tools; a terminal session that a remote app
 * also shows works in the terminal, and the pane says so on the other surface.
 */
const hasTerminal = async ($: EngineInterface) => (await $.session.surfaces()).includes('terminal')
const TERMINAL_ONLY =
  'Storyboard works only in the Claude Code terminal (fullscreen layout). Run `claude` in a terminal and use /storyboard there.'

function openPane($: EngineInterface, title: string, full = false) {
  // Transparent: the terminal's own background shows through, as it does behind the transcript.
  return $.ui.open({
    id: PANE,
    title: title ? `Storyboard · ${title}` : 'Storyboard',
    columns: 96,
    backgroundColor: 'transparent',
    ...(full ? { placement: 'full' as const } : {}),
  })
}

/**
 * Sends text to Claude as the next turn. Sent from a timer, so it runs after the
 * hook that asked has returned: a `command.run` hook may not submit a prompt
 * itself, since the prompt would wait on the command's own run.
 */
function sendToClaude($: EngineInterface, text: string) {
  $.clock.after(50, () => {
    $.prompt.submit({ text }).catch(error => $.ui.toast(`Storyboard could not send: ${String(error)}`))
  })
}

/** A tool's result: what the pane shows, its warnings, and the instruction to end the turn. */
async function shown($: EngineInterface, title: string, what: string, warnings: string[], next: string): Promise<string> {
  const opened = await openPane($, title)
  return [
    what,
    warnings.length ? `Warnings: ${warnings.join('; ')}.` : '',
    opened.isPlaced ? '' : 'The pane is waiting for room: tell the user to run /storyboard to open it.',
    `End your turn now: ${next}`,
  ]
    .filter(Boolean)
    .join(' ')
}

/** Writes plan.json from the session's state: the plan, every note (sent or not), the answers and decisions. */
async function persistNow($: EngineInterface) {
  const plan = await read($, planAtom)
  if (!plan.slug) return
  await saveState($, {
    plan,
    notes: await read($, notesAtom),
    answers: await read($, answersAtom),
    built: await read($, builtAtom),
    triage: await read($, triageAtom),
  })
  const board = await boardOf($, plan)
  await update($, boardsAtom, list => [...list.filter(b => b.seq !== board.seq), board].sort((a, b) => a.seq - b.seq))
}

/** Saves a moment after the last edit, so typing does not write on every key. */
function persistSoon($: EngineInterface) {
  saveTimer?.cancel()
  saveTimer = $.clock.after(800, () => {
    saveTimer = null
    void persistNow($)
  })
}

const EMPTY_SAVED: Saved = { plan: EMPTY_PLAN, notes: [], answers: {}, built: [], triage: {} }

/** Makes `saved` the current board, from a clean slate: no visits, agents, earlier board or view. */
async function loadBoard($: EngineInterface, saved: Saved, screen: Screen = homeScreen(saved.plan)) {
  saveTimer?.cancel()
  saveTimer = null
  watchedTurn = undefined
  parkedView = null
  await update($, planAtom, () => saved.plan)
  await update($, notesAtom, () => saved.notes)
  await update($, answersAtom, () => saved.answers)
  await update($, builtAtom, () => saved.built)
  await update($, triageAtom, () => saved.triage)
  await update($, visitedAtom, () => [])
  await update($, agentsAtom, () => [])
  await update($, viewingAtom, () => null)
  await setView($, { ...EMPTY_VIEW, screen })
}

/** Loads this session's storyboards from disk: the list, and the newest one as the current board. */
async function restore($: EngineInterface): Promise<Saved | null> {
  const all = await loadAll($)
  const boards: Board[] = []
  for (const saved of all) boards.push(await boardOf($, saved.plan))
  await update($, boardsAtom, () => boards)
  const loaded = all[all.length - 1]
  if (!loaded) {
    await loadBoard($, EMPTY_SAVED)
    return null
  }
  loaded.plan = { ...loaded.plan, sessionId: await $.session.id() }
  await loadBoard($, loaded)
  return loaded
}

/**
 * What Claude needs to carry on with a board reloaded from disk: the protocol, and the one
 * file to read if the conversation no longer shows the board (never plan.json, the pane's
 * own state). A plan under review is written out merged, as current-plan.md.
 */
async function resumeContext($: EngineInterface, plan: Plan, earlier: Board[]): Promise<string> {
  const rules = plan.kind === 'review' ? reviewProtocol(plan.request, earlier) : protocol(plan.request || plan.title, earlier)
  const dir = await planDir($, plan)
  const round = lastRound(plan)
  let file: string | null = null
  if (isApprovedPhase(plan.phase)) file = 'approved-plan.md'
  else if (round) {
    file = 'current-plan.md'
    await save($, plan, file, approvedPlanMarkdown(plan, round, await read($, triageAtom), false))
  } else if (plan.review) file = `findings-${plan.review.n}.json`
  else if (plan.clarify) file = `clarify-${plan.clarify.n}.json`
  const read_ = file
    ? ` If this conversation no longer shows it, read \`${file}\` when the user's next Storyboard message arrives (it is complete: patches are merged), then carry on with the protocol. Do not read plan.json: it holds the pane's own state.`
    : ' Carry on with the protocol.'
  return `${rules}

## Resumed
The user reopened Storyboard #${plan.seq} "${plan.title}" (phase: ${plan.phase}, round ${round?.n ?? 0}). Its files are in \`${dir ?? '(not saved)'}/\`.${read_}`
}

/** The plan's session and number, filled in when Claude calls a tool without `/storyboard` first. */
async function ensureIds($: EngineInterface, plan: Plan): Promise<Pick<Plan, 'sessionId' | 'seq'>> {
  const sessionId = plan.sessionId || (await $.session.id())
  if (plan.seq > 0) return { sessionId, seq: plan.seq }
  const boards = await read($, boardsAtom)
  return { sessionId, seq: Math.max(0, ...boards.map(b => b.seq)) + 1 }
}

/** Reads a changed file as it is now and works out where each draft line goes in it. */
async function withFileLines($: EngineInterface, node: DraftNode): Promise<DraftNode> {
  if (node.change === 'add') return { ...node, fileLines: locateLines(node, null), isFileRead: undefined }
  const text = await $.fs.read(node.path).catch(() => null)
  const fileText = typeof text === 'string' ? text : null
  return { ...node, fileLines: locateLines(node, fileText), isFileRead: fileText !== null }
}

/** Reads each finding's file as it is now and keeps the code around its lines. */
async function withExcerpts($: EngineInterface, review: Review): Promise<Review> {
  const texts = new Map<string, string | null>()
  const findings: Finding[] = []
  for (const f of review.findings) {
    if (!texts.has(f.path)) {
      const text = f.path ? await $.fs.read(f.path).catch(() => null) : null
      texts.set(f.path, typeof text === 'string' ? text : null)
    }
    const text = texts.get(f.path) ?? null
    findings.push({ ...f, isFileRead: text !== null, excerpt: text !== null && f.line > 0 ? excerptOf(text, f.line, f.endLine) : [] })
  }
  return { ...review, findings }
}

/** Findings marked not a bug in this session's reviews, so a new review does not raise them again. */
function dismissedOf(all: Saved[]): Dismissed[] {
  const out: Dismissed[] = []
  for (const saved of all) {
    for (const f of saved.plan.review?.findings ?? []) {
      const t = saved.triage[f.id]
      if (t?.decision === 'dismiss') out.push({ seq: saved.plan.seq, where: findingWhere(f, '-'), title: f.title, reason: t.text.trim() })
    }
  }
  return out
}

function newNote(notes: Note[], round: number, target: NoteTarget, kind: NoteKind, text: string): Note {
  return { id: nextNoteId(notes), round, target, kind, text, isSent: false }
}

const EMPTY_TRIAGE: Triage = { decision: null, choice: null, text: '', quote: null }

/** Changes a finding's decision, only while the findings take decisions. */
async function setTriage($: EngineInterface, id: string, fn: (t: Triage) => Triage) {
  if ((await read($, viewingAtom)) !== null || isLocked(await read($, planAtom), false, 'triage')) return
  await update($, triageAtom, all => ({ ...all, [id]: fn(all[id] ?? EMPTY_TRIAGE) }))
  persistSoon($)
}

/** Whether notes can be added to the drafts now: in review, not while Claude revises. */
const canNote = async ($: EngineInterface) => !isLocked(await read($, planAtom), (await read($, viewingAtom)) !== null, 'review')

/** Actions that only move around: the ones an earlier board, opened read-only, keeps. */
const VIEW_ONLY = new Set<keyof Actions>([
  'go',
  'setChapter',
  'openNode',
  'openDiagram',
  'openBoard',
  'closeBoard',
  'setFull',
  'cancelNote',
  'cancelApprove',
  'toggleDiff',
  'openFinding',
  'moveFinding',
  'setSeverityFilter',
  'toggleUndecided',
  'showAllFindings',
  'toggleFiltered',
])

/**
 * A comment typed but not saved is kept when you leave its finding or send: saved if it
 * has text, else the composer just closes (the comment it was editing stays).
 */
async function flushComment($: EngineInterface) {
  const view = await read($, viewAtom)
  if (!view.commentFor) return
  const text = view.commentText.trim()
  if (text) await setTriage($, view.commentFor, t => ({ ...t, text }))
  await setView($, { commentFor: null, commentText: '' })
}

/**
 * New filters on the findings: the finding you were on is no longer kept, and the open
 * one is the first shown, unless the one open is still there.
 */
async function refilter($: EngineInterface, change: Partial<View>) {
  await flushComment($)
  const viewing = await read($, viewingAtom)
  const plan = viewing?.plan ?? (await read($, planAtom))
  const view = { ...(await read($, viewAtom)), ...change, pinned: null }
  const shownNow = plan.review ? shownFindings(plan.review, view, viewing?.triage ?? (await read($, triageAtom))) : []
  const finding = shownNow.some(f => f.id === view.finding) ? view.finding : (shownNow[0]?.id ?? null)
  await setView($, { ...change, pinned: null, finding })
}

/**
 * The round's unsent notes, now marked sent; a plan note typed into the open composer
 * but not yet added goes too.
 */
async function takePending($: EngineInterface, round: number): Promise<Note[]> {
  const view = await read($, viewAtom)
  const typed = view.composeGeneral ? view.generalText.trim() : ''
  if (typed) await update($, notesAtom, notes => [...notes, newNote(notes, round, { kind: 'general' }, 'comment', typed)])
  const notes = await read($, notesAtom)
  const pending = notes.filter(n => n.round === round && !n.isSent)
  if (pending.length > 0) await update($, notesAtom, () => notes.map(n => (n.round === round ? { ...n, isSent: true } : n)))
  return pending
}

function actions($: EngineInterface, isReadOnly = false): Actions {
  const clearNote: Partial<View> = {
    selFrom: null,
    selTo: null,
    element: null,
    noteText: '',
    confirmApprove: false,
    composeWhole: false,
  }
  const markVisited = (id: string) => {
    if (!isReadOnly) void update($, visitedAtom, list => (list.includes(id) ? list : [...list, id]))
  }

  const all: Actions = {
    go: screen => void setView($, { screen, ...clearNote }),
    setChapter: chapter => void setView($, { chapter }),
    openNode: id => {
      void setView($, { screen: 'node', target: id, showDiff: false, ...clearNote })
      markVisited(id)
    },
    openDiagram: id => {
      void setView($, { screen: 'diagram', target: id, ...clearNote })
      markVisited(id)
    },
    openBoard: async seq => {
      const plan = await read($, planAtom)
      const viewing = await read($, viewingAtom)
      if (seq === plan.seq) return void all.closeBoard()
      const saved = (await loadAll($)).find(s => s.plan.seq === seq)
      if (!saved) {
        $.ui.toast(`Storyboard #${seq} could not be read from disk.`)
        return
      }
      // The current board's place (chapter, file, typed plan note) waits for the way back.
      if (viewing === null) parkedView = await read($, viewAtom)
      await update($, viewingAtom, () => saved)
      await setView($, { ...EMPTY_VIEW, screen: homeScreen(saved.plan) })
    },
    closeBoard: async () => {
      const plan = await read($, planAtom)
      await update($, viewingAtom, () => null)
      // Back where the current board was; from the list, on its home screen, chapter and file kept.
      const back = parkedView ?? EMPTY_VIEW
      await setView($, { ...back, screen: back.screen === 'list' || back === EMPTY_VIEW ? homeScreen(plan) : back.screen })
      parkedView = null
    },
    setFull: async full => {
      const plan = await read($, planAtom)
      await openPane($, plan.title, full)
    },
    pickElement: element => void setView($, { element }),
    setNoteKind: noteKind => void setView($, { noteKind }),
    setNoteText: noteText => void setView($, { noteText }),
    addNote: async (target: NoteTarget, text: string) => {
      if (!(await canNote($))) return
      const plan = await read($, planAtom)
      const view = await read($, viewAtom)
      const round = lastRound(plan)
      if (!round) return
      // A note on the plan has no kind picker: it is a comment.
      const kind = target.kind === 'general' ? 'comment' : view.noteKind
      await update($, notesAtom, notes => [...notes, newNote(notes, round.n, target, kind, text)])
      persistSoon($)
      await setView($, target.kind === 'general' ? { generalText: '', composeGeneral: false, confirmApprove: false } : clearNote)
    },
    commitNote: async target => {
      const view = await read($, viewAtom)
      const text = view.noteText.trim()
      if (!text && view.noteKind !== 'elaborate') {
        $.ui.toast('Type the note first.')
        return
      }
      await all.addNote(target, text)
    },
    cancelNote: () => void setView($, clearNote),
    openWholeNote: () => void setView($, { ...clearNote, composeWhole: true }),
    // Closing the plan note's composer drops what was typed in it.
    toggleGeneralNote: () =>
      void update($, viewAtom, v => (v.composeGeneral ? { ...v, composeGeneral: false, generalText: '' } : { ...v, composeGeneral: true })),
    commitGeneral: async () => {
      const view = await read($, viewAtom)
      if (!view.generalText.trim()) {
        $.ui.toast('Type the note first.')
        return
      }
      await all.addNote({ kind: 'general' }, view.generalText.trim())
    },
    deleteNote: async id => {
      await update($, notesAtom, notes => notes.filter(n => n.id !== id || n.isSent))
      persistSoon($)
    },
    toggleElaborate: async nodeId => {
      if (!(await canNote($))) return
      const round = lastRound(await read($, planAtom))
      if (!round) return
      await update($, notesAtom, notes => {
        const isAsked = (n: Note) =>
          n.round === round.n && !n.isSent && n.kind === 'elaborate' && n.target.kind === 'node' && n.target.node === nodeId
        return notes.some(isAsked)
          ? notes.filter(n => !isAsked(n))
          : [...notes, newNote(notes, round.n, { kind: 'node', node: nodeId }, 'elaborate', '')]
      })
      persistSoon($)
    },
    toggleDiff: () => void update($, viewAtom, v => ({ ...v, ...clearNote, showDiff: !v.showDiff })),
    setAnswerChoice: async (pointId, choice) => {
      await update($, answersAtom, a => ({
        ...a,
        // Pressing the picked option again clears it.
        [pointId]: { choice: a[pointId]?.choice === choice ? null : choice, text: a[pointId]?.text ?? '' },
      }))
      persistSoon($)
    },
    setAnswerText: async (pointId, text) => {
      await update($, answersAtom, a => ({ ...a, [pointId]: { choice: a[pointId]?.choice ?? null, text } }))
      persistSoon($)
    },
    sendAnswers: async () => {
      const plan = await read($, planAtom)
      if (!plan.clarify || isLocked(plan, false, 'clarify')) return
      const text = answersMessage(plan, await read($, answersAtom))
      await save($, plan, `answers-${plan.clarify.n}.md`, text)
      await update($, planAtom, p => ({ ...p, isWaiting: true }))
      $.ui.status('Storyboard: waiting for Claude…')
      sendToClaude($, text)
    },
    setGeneralText: generalText => void setView($, { generalText }),
    submitFeedback: async () => {
      const plan = await read($, planAtom)
      const round = lastRound(plan)
      if (!round || isLocked(plan, false, 'review')) return
      const pending = await takePending($, round.n)
      if (pending.length === 0) {
        $.ui.toast('Add at least one note before submitting, or approve the plan.')
        return
      }
      const text = feedbackMessage(plan, round, pending, await read($, visitedAtom))
      await save($, plan, `feedback-${round.n}.md`, text)
      await update($, planAtom, p => ({ ...p, isWaiting: true }))
      await setView($, { ...clearNote, generalText: '', composeGeneral: false })
      await persistNow($)
      $.ui.status('Storyboard: waiting for Claude…')
      $.ui.toast(`Sent ${plural(pending.length, 'note')} to Claude`)
      sendToClaude($, text)
    },
    approve: () => void setView($, { confirmApprove: true }),
    approveConfirmed: async withNotes => {
      const plan = await read($, planAtom)
      const round = lastRound(plan)
      if (!round || isLocked(plan, false, 'review')) return
      const approved: Plan = { ...plan, phase: 'approved' }
      const triage = await read($, triageAtom)
      // With notes: they go with the approval, and stay listed as sent. Without: dropped.
      const notes = withNotes ? approvalNotes(round, await takePending($, round.n)) : ''
      const path = await save($, approved, 'approved-plan.md', approvedPlanMarkdown(approved, round, triage) + (notes ? `\n${notes}\n` : ''))
      await update($, notesAtom, all => all.filter(n => !(n.round === round.n && !n.isSent)))
      await update($, planAtom, () => approved)
      await update($, builtAtom, () => [])
      watchedTurn = undefined
      await setView($, { ...clearNote, screen: 'story' })
      await persistNow($)
      $.ui.status('Storyboard: approved, implementing')
      // The drafts are in the conversation already: the file is for when they are not.
      sendToClaude(
        $,
        `## Storyboard: plan approved\n\nThe user approved round ${round.n} of "${round.title}": your drafts as last sent in this conversation, with your patches applied. Implement them now: fill in every TODO(draft) placeholder as agreed, and keep to the decisions. Tell the user if something in the plan turns out not to work. The merged plan is also in \`${path}\`; read it only if the rounds are no longer in your context.${verifyInstruction(approved, triage)}${notes ? `\n${notes}` : ''}`,
      )
    },
    cancelApprove: () => void setView($, { confirmApprove: false }),

    openFinding: async id => {
      await flushComment($)
      await setView($, { screen: 'findings', finding: id, pinned: id })
    },
    moveFinding: async step => {
      await flushComment($)
      const viewing = await read($, viewingAtom)
      const plan = viewing?.plan ?? (await read($, planAtom))
      if (!plan.review) return
      const view = await read($, viewAtom)
      const triage = viewing?.triage ?? (await read($, triageAtom))
      const shownNow = shownFindings(plan.review, view, triage)
      const at = Math.max(0, shownNow.findIndex(f => f.id === view.finding))
      // Leaving a decided finding kept only because you were on it: it drops out, and
      // the move lands on its neighbour in what is left.
      const isLeaving = view.undecidedOnly && view.finding !== null && view.finding === view.pinned && !!triage[view.finding]?.decision
      const list = isLeaving ? shownNow.filter(f => f.id !== view.finding) : shownNow
      const to = isLeaving ? (step > 0 ? at : at - 1) : at + step
      const next = list[Math.min(list.length - 1, Math.max(0, to))]
      if (next) await setView($, { finding: next.id, pinned: null })
    },
    openComment: async id => {
      await flushComment($)
      const viewing = await read($, viewingAtom)
      const triage = viewing?.triage ?? (await read($, triageAtom))
      await setView($, { finding: id, pinned: id, commentFor: id, commentText: triage[id]?.text ?? '' })
    },
    setCommentText: commentText => void setView($, { commentText }),
    saveComment: async text => {
      const view = await read($, viewAtom)
      if (!view.commentFor) return
      const id = view.commentFor
      await setTriage($, id, t => ({ ...t, text: (text ?? view.commentText).trim() }))
      await setView($, { commentFor: null, commentText: '' })
    },
    cancelComment: () => void setView($, { commentFor: null, commentText: '' }),
    removeComment: id => void setTriage($, id, t => ({ ...t, text: '' })),
    clearQuote: id => void setTriage($, id, t => ({ ...t, quote: null })),
    setSeverityFilter: severityFilter => void refilter($, { severityFilter }),
    toggleUndecided: async () => refilter($, { undecidedOnly: !(await read($, viewAtom)).undecidedOnly }),
    showAllFindings: () => void refilter($, { severityFilter: 'all', undecidedOnly: false }),
    toggleFiltered: () => void update($, viewAtom, v => ({ ...v, showFiltered: !v.showFiltered })),
    acceptRecommended: async () => {
      const plan = await read($, planAtom)
      if (isLocked(plan, false, 'triage')) return
      await update($, triageAtom, all => {
        const next = { ...all }
        for (const f of plan.review?.findings ?? []) {
          if (f.recommendation === null || next[f.id]?.decision) continue
          next[f.id] = { ...(next[f.id] ?? EMPTY_TRIAGE), decision: 'fix', choice: recommendedOption(f) }
        }
        return next
      })
      persistSoon($)
    },
    deferMinor: async () => {
      const plan = await read($, planAtom)
      if (isLocked(plan, false, 'triage')) return
      await update($, triageAtom, all => {
        const next = { ...all }
        for (const f of plan.review?.findings ?? []) {
          if (f.severity === 'minor' && !next[f.id]?.decision) next[f.id] = { ...(next[f.id] ?? EMPTY_TRIAGE), decision: 'later', choice: null }
        }
        return next
      })
      persistSoon($)
    },
    promote: async id => {
      const plan = await read($, planAtom)
      const r = plan.review
      const x = r?.filtered.find(f => f.id === id)
      if (!r || !x || isLocked(plan, false, 'triage')) return
      const finding: Finding = {
        id: x.id,
        title: x.title,
        severity: x.severity,
        category: '',
        confidence: 'low',
        path: x.path,
        line: x.line,
        endLine: x.line,
        explanation: `Claude left this out: ${x.reason}`,
        scenario: null,
        options: [],
        recommendation: null,
        isQuickFix: false,
        reply: null,
        isPromoted: true,
        excerpt: [],
        isFileRead: false,
      }
      const promoted = await withExcerpts($, { ...r, findings: [finding] })
      await update($, planAtom, p =>
        p.review
          ? { ...p, review: { ...p.review, findings: [...p.review.findings, ...promoted.findings], filtered: p.review.filtered.filter(f => f.id !== id) } }
          : p,
      )
      await setView($, { finding: id, undecidedOnly: false, severityFilter: 'all' })
      persistSoon($)
    },
    sendDecisions: async () => {
      const plan = await read($, planAtom)
      const r = plan.review
      if (!r || isLocked(plan, false, 'triage')) return
      await flushComment($)
      const triage = await read($, triageAtom)
      const count = (d: string) => r.findings.filter(f => triage[f.id]?.decision === d).length
      const text = decisionsMessage(plan, triage)
      if (count('fix') === 0 && count('discuss') === 0) {
        // Nothing to fix or talk about: the review ends here, with no turn spent.
        const closed: Plan = { ...plan, phase: 'closed' }
        await save($, closed, `decisions-${r.n}.md`, text)
        await update($, planAtom, () => closed)
        await persistNow($)
        $.ui.toast('Review closed: nothing to fix. Your decisions are saved.')
        return
      }
      await save($, plan, `decisions-${r.n}.md`, text)
      await update($, planAtom, p => ({ ...p, isWaiting: true }))
      await persistNow($)
      $.ui.status('Storyboard: waiting for Claude…')
      sendToClaude($, text)
    },
  }
  if (!isReadOnly) return all
  // An earlier board is for reading: everything that would change it does nothing.
  return Object.fromEntries(Object.entries(all).map(([k, f]) => [k, VIEW_ONLY.has(k as keyof Actions) ? f : () => {}])) as Actions
}

/** A finding's decision region (views/choices.tsx): a decision, or a move to the next finding. */
async function onChoices($: EngineInterface, raw: unknown) {
  const data = raw as { id?: string; decision?: Triage['decision']; choice?: string | null; move?: number } | null
  if (!data) return {}
  if (typeof data.move === 'number') {
    await actions($).moveFinding(data.move)
    return {}
  }
  if (!data.id) return {}
  const decision = data.decision ?? null
  await setTriage($, data.id, t => ({ ...t, decision, choice: decision === 'fix' ? (data.choice ?? null) : null }))
  await setView($, { finding: data.id, pinned: data.id })
  return {}
}

/** A draft's or a finding's lines region (views/lines.tsx): the lines picked by click, drag or Shift-click. */
async function onLines($: EngineInterface, element: string, raw: unknown) {
  const data = raw as { sel?: { from: number; to: number } | null } | null
  if (!data || !('sel' in data)) return {}
  const sel = data.sel ?? null
  // A finding's code: the lines the user's comment points at.
  if (element.startsWith('lines:finding:')) {
    const id = element.slice('lines:finding:'.length)
    await setTriage($, id, t => ({ ...t, quote: sel }))
    return {}
  }
  if (!(await canNote($))) return {}
  await setView($, sel ? { selFrom: sel.from, selTo: sel.to, composeWhole: false } : { selFrom: null, selTo: null })
  return {}
}

const SCREENS = { clarify: ClarifyView, findings: FindingsView, node: DraftView, diagram: DiagramView, story: Story } as const

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'storyboard',
      description: 'Plan a change with Claude as a story of drafts you review line by line; `review` reviews the code first (no request: reopen the pane)',
      argumentHint: '<what to build, with references> | review [what to look for] | full',
    })
    // No terminal (the desktop app, a -p run): no tools for Claude to call, no pane to bring back.
    if (!(await hasTerminal($))) return next(e)
    await $.tool.register(CLARIFY_SPEC)
    await $.tool.register(PRESENT_SPEC)
    await $.tool.register(FINDINGS_SPEC)
    await $.tool.register(VERIFY_SPEC)
    // Storyboards belong to a session: one that is not the state's (a restart, --resume,
    // /clear) gets its own storyboards from its folder, and none of another session's.
    try {
      const plan = await read($, planAtom)
      if (plan.sessionId !== (await $.session.id())) {
        const saved = await restore($)
        if (saved && e.isInteractive && !isFinished(saved.plan.phase)) {
          $.ui.toast(`Storyboard: "${saved.plan.title}" is in progress in this session. Run /storyboard to reopen it.`)
        }
      }
    } catch (error) {
      $.ui.toast(`Storyboard could not load this session's storyboards: ${String(error)}`)
    }
    return next(e)
  })

  on('command.run', { command: 'storyboard' }, async ($, e) => {
    if (!(await hasTerminal($))) return { text: TERMINAL_ONLY }
    const args = e.args.trim()
    const plan = await read($, planAtom)
    const sessionId = await $.session.id()

    // `/storyboard full`: the pane over the whole window, past the dock's 45% cap.
    if (args === 'full') {
      await openPane($, plan.title, true)
      return { text: 'Storyboard pane opened over the whole window. Escape, or ⤡ Dock in the pane, puts it back beside the transcript.' }
    }

    // Bare `/storyboard` reopens the pane on the current storyboard; `resume` reloads
    // this session's storyboards from disk and tells Claude where the newest stands.
    if (args === '' || args === 'resume') {
      const loaded = args === 'resume' || plan.sessionId !== sessionId ? await restore($) : null
      const current = loaded?.plan ?? plan
      await openPane($, current.title)
      if (loaded && args === 'resume') {
        const boards = (await read($, boardsAtom)).filter(b => b.seq !== current.seq)
        return {
          text: `Reopened storyboard #${current.seq} "${current.title}" (${current.phase}, round ${lastRound(current)?.n ?? 0}).`,
          context: [await resumeContext($, current, boards)],
        }
      }
      if (args === 'resume') return { text: 'This session has no saved storyboard to resume.' }
      return {
        text:
          current.phase === 'idle' && !current.isWaiting
            ? 'Storyboard pane opened. Start a plan with /storyboard <what you want to build, with references>.'
            : 'Storyboard pane opened.',
      }
    }

    // A new storyboard, or a review (`/storyboard review [focus]`). The current one is
    // saved as it stands and stays in the list; Claude is told about every earlier one,
    // so a follow-up can build on them.
    const isReview = args === 'review' || args.startsWith('review ')
    const kind: BoardKind = isReview ? 'review' : 'plan'
    const request = isReview ? args.slice('review'.length).trim() : args
    if (plan.slug) await persistNow($)
    const earlier = (await read($, boardsAtom)).filter(b => b.phase !== 'idle')
    const seq = Math.max(plan.seq, ...earlier.map(b => b.seq), 0) + 1
    const title = isReview ? (request ? `Review: ${request}`.slice(0, 40) : 'Code review') : args.slice(0, 40)
    await loadBoard($, { ...EMPTY_SAVED, plan: { ...EMPTY_PLAN, sessionId, seq, request, isWaiting: true, title, kind } }, isReview ? 'findings' : 'story')
    await openPane($, isReview ? title : '')
    if (isReview) {
      $.ui.status('Storyboard: Claude is reviewing…')
      sendToClaude($, reviewProtocol(request, earlier, dismissedOf(await loadAll($).catch(() => []))))
    } else {
      $.ui.status('Storyboard: Claude is reading your references…')
      sendToClaude($, protocol(args, earlier))
    }
    const left = earlier.filter(b => !isFinished(b.phase))
    return {
      text: [
        isReview
          ? `Review #${seq} started${request ? ` (${request})` : ''}. Claude will review the uncommitted changes, or what you named, and come back with findings to decide on.`
          : `Storyboard #${seq} started. Claude will read your references and come back with points to clarify.`,
        earlier.length > 0 ? `It knows about the ${earlier.length} earlier storyboard(s) of this session.` : '',
        left.length > 0 ? `Not finished, still in the list: ${left.map(b => `#${b.seq} "${b.title}"`).join(', ')}.` : '',
      ]
        .filter(Boolean)
        .join(' '),
    }
  })

  on('tool.call', { tool: CLARIFY_TOOL }, async ($, e) => {
    const plan = await read($, planAtom)
    const n = plan.clarifyRounds + 1
    const { clarify, agreed } = toClarify(e as unknown as Record<string, unknown>, n)
    if (clarify.points.length === 0 && agreed.length === 0) {
      return { deny: 'clarify needs at least one point.' }
    }
    const decisions = [...plan.decisions.filter(d => !agreed.some(a => a.id === d.id)), ...agreed]
    const ids = await ensureIds($, plan)
    const next: Plan = {
      ...plan,
      ...ids,
      slug: plan.slug || boardSlug(ids.seq, clarify.title),
      title: clarify.title,
      phase: isApprovedPhase(plan.phase) ? plan.phase : 'clarify',
      isWaiting: false,
      clarify,
      clarifyRounds: n,
      decisions,
    }
    await update($, planAtom, () => next)
    await update($, answersAtom, () => ({}))
    await update($, viewingAtom, () => null)
    await setView($, { screen: 'clarify' })
    await save($, next, `clarify-${n}.json`, JSON.stringify(clarify, null, 2))
    await persistNow($)
    $.ui.status(undefined)
    return {
      result: await shown(
        $,
        next.title,
        `The Storyboard pane shows clarification round ${n} (${clarify.points.length} point(s)${decisions.length ? `, ${decisions.length} agreed decision(s)` : ''}) to the user.`,
        [],
        'their answers arrive as the next message.',
      ),
    }
  }).catch(() => ({ deny: 'Storyboard could not show these points. Check the input against the schema and try again.' }))

  // Matched by pattern: the tools' generated input types exist only once the mod has been saved with them.
  on('tool.call', { tool: new RegExp(`^${FINDINGS_TOOL}$`) }, async ($, e) => {
    const plan = await read($, planAtom)
    if (plan.rounds.length > 0 || isFinished(plan.phase)) {
      return { deny: 'The fixes are already drafted: revise them with present (mode "patch"), or start a new review with the user (/storyboard review).' }
    }
    const review = await withExcerpts($, toReview(e as unknown as Record<string, unknown>, plan.review))
    if (review.findings.length === 0 && review.filtered.length === 0) {
      return { deny: 'findings needs at least one finding (or filtered candidate). If the review found nothing, tell the user in your reply instead.' }
    }
    const warnings: string[] = []
    for (const f of review.findings) {
      if (!f.isFileRead) warnings.push(`${f.path || '(no path)'} (finding ${f.id}) could not be read: give paths relative to the project root`)
      else if (f.line > 0 && f.excerpt.length === 0) warnings.push(`finding ${f.id}: line ${f.line} is past the end of ${f.path}`)
    }
    const ids = await ensureIds($, plan)
    const next: Plan = {
      ...plan,
      ...ids,
      kind: 'review',
      slug: plan.slug || boardSlug(ids.seq, review.title),
      title: review.title,
      phase: 'triage',
      isWaiting: false,
      review,
    }
    await update($, planAtom, () => next)
    // A discussed finding is decided again, now with Claude's answer.
    await update($, triageAtom, all => {
      const out = { ...all }
      for (const f of review.findings) if (out[f.id]?.decision === 'discuss' && f.reply) out[f.id] = { ...out[f.id]!, decision: null }
      return out
    })
    await update($, agentsAtom, () => [])
    await update($, viewingAtom, () => null)
    const firstReply = review.findings.find(f => f.reply && (plan.review?.findings.find(o => o.id === f.id)?.reply ?? null) !== f.reply)
    await setView($, { screen: 'findings', finding: firstReply?.id ?? null })
    await save($, next, `findings-${review.n}.json`, JSON.stringify(review, null, 2))
    await persistNow($)
    $.ui.status(undefined)
    return {
      result: await shown(
        $,
        next.title,
        `The Storyboard pane shows ${review.findings.length} finding(s) and ${review.filtered.length} filtered candidate(s) to the user (round ${review.n}).`,
        warnings,
        'the user decides on each finding, and the decisions arrive as the next message.',
      ),
    }
  }).catch(() => ({ deny: 'Storyboard could not show these findings. Check the input against the schema and try again.' }))

  on('tool.call', { tool: new RegExp(`^${VERIFY_TOOL}$`) }, async ($, e) => {
    const plan = await read($, planAtom)
    if (!plan.review || !isApprovedPhase(plan.phase)) return { deny: 'verify is for a review whose fixes were approved and implemented.' }
    const input = e as unknown as { results?: unknown }
    const results: Verdict[] = (Array.isArray(input.results) ? input.results : [])
      .filter((x): x is Record<string, unknown> => typeof x === 'object' && x !== null)
      .map((x): Verdict => ({ id: String(x.id ?? ''), status: x.status === 'open' ? 'open' : 'resolved', note: typeof x.note === 'string' ? x.note : '' }))
      .filter(v => v.id !== '')
    if (results.length === 0) return { deny: 'verify needs a result per fixed finding.' }
    const verdicts = [...plan.verdicts.filter(v => !results.some(r => r.id === v.id)), ...results]
    await update($, planAtom, p => ({ ...p, verdicts }))
    await persistNow($)
    const open = results.filter(r => r.status === 'open')
    $.ui.toast(open.length ? `Review: ${open.length} finding(s) still open` : `Review: all ${results.length} checked finding(s) resolved`)
    return { result: `Recorded ${results.length} result(s) in the Storyboard pane${open.length ? `; ${open.length} still open: tell the user what is left` : ''}.` }
  }).catch(() => ({ deny: 'Storyboard could not record these results. Check the input against the schema and try again.' }))

  on('tool.call', { tool: PRESENT_TOOL }, async ($, e) => {
    const plan = await read($, planAtom)
    const merged = applyPresent(lastRound(plan), e as unknown as Record<string, unknown>)
    const round: Round = { ...merged, nodes: await Promise.all(merged.nodes.map(n => withFileLines($, n))) }
    if (round.nodes.length === 0 && round.diagrams.length === 0) {
      return { deny: 'present needs at least one node (file draft) or diagram.' }
    }

    const ids = new Set([...round.nodes.map(n => n.id), ...round.diagrams.map(d => d.id)])
    const warnings: string[] = []
    for (const edge of round.edges) {
      if (!ids.has(edge.from) || !ids.has(edge.to)) warnings.push(`edge ${edge.from} → ${edge.to} names an unknown node`)
    }
    for (const c of round.story) {
      for (const f of c.focus) if (!ids.has(f)) warnings.push(`chapter "${c.id}" focuses unknown id "${f}"`)
    }
    // The pane shows where each change goes in the file: say which drafts it could not place.
    for (const node of round.nodes) {
      if (node.change === 'add') continue
      if (node.isFileRead === false) {
        warnings.push(`${node.path} (node "${node.id}") could not be read: give paths relative to the project root, and mark new files change "add"`)
        continue
      }
      const unplaced = unplacedLines(node)
      if (unplaced > 0) {
        warnings.push(
          `${unplaced} existing or removed line(s) of node "${node.id}" were not found in ${node.path}, so the user cannot see where they go: copy existing lines verbatim from the file, and start each hunk with "@@ <line>" (where it starts in the current file)`,
        )
      }
    }
    if (plan.review) {
      const uncovered = uncoveredFindings(plan, round, await read($, triageAtom))
      if (uncovered.length > 0) {
        warnings.push(
          `the user chose to fix ${uncovered.map(f => f.id).join(', ')}, but no node lists it in \`fixes\` and no quick fix names it: cover it in a patch`,
        )
      }
    }

    const owner = await ensureIds($, plan)
    const next: Plan = {
      ...plan,
      ...owner,
      slug: plan.slug || boardSlug(owner.seq, round.title),
      title: round.title,
      phase: 'review',
      isWaiting: false,
      rounds: [...plan.rounds, round].slice(-ROUNDS_KEPT),
    }
    await update($, planAtom, () => next)
    await update($, visitedAtom, () => [])
    await update($, viewingAtom, () => null)
    await setView($, { ...EMPTY_VIEW, screen: 'story', chapter: 0 })
    await save($, next, `round-${round.n}.json`, JSON.stringify(round, null, 2))
    await persistNow($)
    $.ui.status(undefined)
    return {
      result: await shown(
        $,
        next.title,
        `Round ${round.n} is shown to the user in the Storyboard pane: ${round.nodes.length} draft(s), ${round.diagrams.length} diagram(s), ${round.story.length} chapter(s)${round.n > 1 ? `, ${round.changedIds.length} changed item(s)` : ''}.`,
        warnings,
        'the user reviews it, and their feedback or approval arrives as the next message.',
      ),
    }
  }).catch(() => ({ deny: 'Storyboard could not show this round. Check the input against the schema and try again.' }))

  // While a review runs, list the agents Claude starts, so the pane shows progress.
  // After approval, tick off each planned file as Claude edits it.
  on('tool.call', async ($, e, next) => {
    const tool = String(e.tool)
    if (tool === 'Agent' || tool === 'Task') {
      const plan = await read($, planAtom)
      if (plan.kind === 'review' && plan.isWaiting && !plan.review) {
        const args = e as unknown as Record<string, unknown>
        const label = String(args.description ?? args.subagent_type ?? 'agent').slice(0, 80)
        await update($, agentsAtom, list => [...list, label])
      }
      return next(e)
    }
    const result = await next(e)
    if (tool !== 'Edit' && tool !== 'Write' && tool !== 'MultiEdit' && tool !== 'NotebookEdit') return result
    if (result.deny !== undefined || result.isError) return result
    const args = e as unknown as Record<string, unknown>
    const path = String(args.file_path ?? args.notebook_path ?? '')
    if (!path) return result
    const plan = await read($, planAtom)
    if (!isApprovedPhase(plan.phase)) return result
    const node = lastRound(plan)?.nodes.find(n => path === n.path || path.endsWith(`/${n.path.replace(/^\.?\//, '')}`))
    if (node) {
      await update($, builtAtom, list => (list.includes(node.id) ? list : [...list, node.id]))
      persistSoon($)
    }
    return result
  }).catch(($, e, next) => next(e))

  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined && watchedTurn === undefined) {
      const plan = await read($, planAtom)
      if (plan.isWaiting || plan.phase === 'approved') watchedTurn = e.turnId
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    if (e.agentId !== undefined || e.turnId !== watchedTurn) return result
    watchedTurn = undefined
    const plan = await read($, planAtom)
    // Claude answered without a Storyboard tool (a clean review, a reply in the chat):
    // the pane stops waiting, so Send, Submit and Approve work again.
    if (plan.isWaiting) {
      await update($, planAtom, p => ({ ...p, isWaiting: false }))
      await persistNow($)
      $.ui.status(undefined)
      $.ui.toast('Storyboard: Claude answered in the transcript; the pane is unchanged.')
      return result
    }
    if (plan.phase !== 'approved') return result
    if (e.reason !== 'answer') {
      $.ui.status('Storyboard: implementation stopped; ask Claude to continue')
      return result
    }
    await update($, planAtom, (p): Plan => ({ ...p, phase: 'implemented' }))
    await persistNow($)
    $.ui.status(undefined)
    const round = lastRound(plan)
    $.ui.toast(`Storyboard: implementation done${round ? ` · ${builtSummary(round, await read($, builtAtom))}` : ''}`)
    return result
  }).catch(($, e, next) => next(e))

  // The pane's Client regions post to the hooks: decisions (views/choices.tsx), lines picked (views/lines.tsx).
  on('ui.message', async ($, e, next) => {
    if (e.requestId !== PANE) return next(e)
    if (e.module.endsWith('choices.tsx')) return onChoices($, e.data)
    if (e.module.endsWith('lines.tsx')) return onLines($, String(e.element), e.data)
    return next(e)
  }).catch(($, e, next) => next(e))

  on('ui.close', { id: PANE }, ($, e, next) => {
    forgetFields()
    return next(e)
  }).catch(($, e, next) => next(e))

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const ui = withListButton($.ui.resolve(e) as unknown as Ctx['ui'])
    const { Box, Text } = ui
    // A remote app showing this terminal session: the storyboard is in the terminal.
    if (e.surface !== 'terminal') return <Text dimColor>Storyboard is shown in the terminal this session runs in.</Text>
    const current = await read($, planAtom)
    const view = await read($, viewAtom)
    const viewing = await read($, viewingAtom)
    // An earlier storyboard opened from the list is drawn from its saved copy, read-only.
    const plan = viewing?.plan ?? current
    const saved = await read($, boardsAtom)
    const isStarted = current.phase !== 'idle' || current.isWaiting
    const boards: Board[] = [
      ...saved.filter(b => b.seq !== current.seq),
      ...(isStarted
        ? [{ seq: current.seq, title: current.title, phase: current.phase, rounds: lastRound(current)?.n ?? 0, dir: '', kind: current.kind }]
        : []),
    ].sort((a, b) => a.seq - b.seq)
    const ctx: Ctx = {
      ui,
      columns: Math.max(20, (e.props.bodyColumns ?? 80) - 1),
      plan,
      round: lastRound(plan),
      prevRound: plan.rounds[plan.rounds.length - 2],
      notes: viewing?.notes ?? (await read($, notesAtom)),
      answers: viewing?.answers ?? (await read($, answersAtom)),
      view,
      visited: viewing ? [] : await read($, visitedAtom),
      built: viewing?.built ?? (await read($, builtAtom)),
      act: actions($, viewing !== null),
      isReadOnly: viewing !== null,
      boards,
      currentSeq: isStarted ? current.seq : 0,
      root: (await sessionRoot($).catch(() => null)) ?? '',
      isFull: e.props.placement === 'full',
      triage: viewing?.triage ?? (await read($, triageAtom)),
      agents: viewing ? [] : await read($, agentsAtom),
    }

    // From here to the end nothing is awaited: the fields drawn are this drawing's.
    startDrawing()

    if (view.screen === 'list') return <Box flexDirection="column">{ListView(ctx)}</Box>

    // A started board before Claude's first answer in the pane: one line, and the agents a review started.
    if (plan.phase === 'idle' && plan.seq > 0) {
      return (
        <Box flexDirection="column">
          {Header(ctx)}
          <Box borderStyle="round" borderColor="inactive" paddingX={1} marginTop={1} flexDirection="column">
            <Text dimColor italic wrap="wrap">
              {!plan.isWaiting
                ? 'Claude answered in the transcript instead of here. Reply there; the pane updates when Claude shows its questions, findings or drafts.'
                : plan.kind === 'review'
                  ? `Claude is reviewing ${plan.request ? `for: ${plan.request}` : 'the uncommitted changes'}. The findings to decide on will show up here.`
                  : 'Claude is reading your request and its references. The questions to settle will show up here.'}
            </Text>
            {ctx.agents.map((a, i) => (
              <Text wrap="truncate-end">
                <Text color="claude">◆ </Text>
                <Text dimColor>agent {i + 1}: </Text>
                {a}
              </Text>
            ))}
          </Box>
        </Box>
      )
    }

    if (plan.phase === 'idle') {
      return (
        <Box flexDirection="column">
          <Text bold color="claude">
            Storyboard
          </Text>
          {Section(ctx, 'How it works')}
          <Text wrap="wrap">1. Describe what to build, citing references.</Text>
          <Text wrap="wrap">2. Settle Claude's questions.</Text>
          <Text wrap="wrap">3. Walk through the drafts as a story and comment on lines and diagrams.</Text>
          <Text wrap="wrap">4. Approve, and Claude implements.</Text>
          <Text dimColor wrap="wrap">
            Or start from a review: Claude reviews the code, you decide on each finding, then the fixes go through the same steps.
          </Text>
          {Section(ctx, 'Start')}
          <Text wrap="wrap">
            <Text color="claude">/storyboard &lt;what you want to build&gt;</Text>
            <Text dimColor> starts a plan; each new request starts another, and Claude is told about the earlier ones</Text>
          </Text>
          <Text wrap="wrap">
            <Text color="claude">/storyboard review [what to look for]</Text>
            <Text dimColor> reviews the uncommitted changes, or what you name</Text>
          </Text>
        </Box>
      )
    }

    // The screen in force: the one asked for if it has something to show, else the board's home.
    const has = (s: Screen) => (s === 'clarify' ? plan.clarify !== null : s === 'findings' ? plan.review !== null : ctx.round !== undefined)
    const screen = has(view.screen) ? view.screen : homeScreen(plan)
    ctx.view = { ...view, screen }
    const body = SCREENS[screen](ctx)

    return (
      <Box flexDirection="column">
        {Header(ctx)}
        {body}
      </Box>
    )
  })
}
