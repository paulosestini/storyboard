/**
 * What the user's presses and picks do. Moving around changes the screen's own state here;
 * a decision goes to the core, with the text still being typed where it matters.
 */
import type { BoardEvent, Host } from '../core/host'
import { loadAll } from '../core/storage'
import type { Storyboard } from '../core/storyboard'
import type { TriageDecision } from '../core/types'
import type { Actions } from './context'
import type { LineRange } from './elements'
import { EMPTY_VIEW, homeScreen, shownFindings, type UiState, type View } from './view'

/** What lasts between events but is not session state: a host makes one, and passes it each time. */
export type UiRuntime = {
  /** The current board's view, kept while an earlier board is open from the list. */
  parkedView: View | null
  /** Done once every key typed so far is in the state. Wait for it before reading typed text. */
  typing: Promise<unknown>
}

export const createUiRuntime = (): UiRuntime => ({ parkedView: null, typing: Promise.resolve() })

const CLEAR_NOTE: Partial<View> = {
  selFrom: null,
  selTo: null,
  element: null,
  noteText: '',
  confirmApprove: false,
  composeWhole: false,
}

/** Actions that only move around: the ones an earlier board, opened read-only, keeps. */
const VIEW_ONLY = new Set<keyof Actions>([
  'go',
  'setChapter',
  'showFilesAs',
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

/** Puts the pane on the screen that shows what just happened to the current board. */
export async function onBoardEvent(ui: UiState, rt: UiRuntime, event: BoardEvent) {
  const setView = (patch: Partial<View>) => ui.view.update(v => ({ ...v, ...patch }))
  // What the user just did on the board in front of them: what is open stays as it is.
  if (event.kind === 'feedback') return void (await setView({ ...CLEAR_NOTE, generalText: '', composeGeneral: false }))
  if (event.kind === 'approved') return void (await setView({ ...CLEAR_NOTE, screen: 'story' }))
  await ui.viewing.update(() => null)
  // With an earlier board open, the current one's view is the parked one.
  const parked = rt.parkedView
  rt.parkedView = null
  switch (event.kind) {
    case 'started':
      await setView({ ...EMPTY_VIEW, screen: event.board === 'review' ? 'findings' : 'story' })
      return
    case 'loaded':
      await setView({ ...EMPTY_VIEW, screen: homeScreen(event.plan) })
      return
    case 'questions':
      await setView({ ...parked, screen: 'clarify' })
      return
    case 'findings':
      await setView({ ...parked, screen: 'findings', finding: event.open })
      return
    case 'drafts':
      // A new round starts over, but lists the files as the user last chose.
      await ui.view.update(v => ({ ...EMPTY_VIEW, filesAs: (parked ?? v).filesAs }))
  }
}

export function controller(
  sb: Storyboard,
  host: Host,
  ui: UiState,
  rt: UiRuntime,
  setFull: (title: string, full: boolean) => Promise<unknown>,
) {
  const { state } = host
  const { decide } = sb
  const setView = (patch: Partial<View>) => ui.view.update(v => ({ ...v, ...patch }))
  /** Changes what is being written. A press may come before the change lands: `typedView` waits for it. */
  const type = (patch: Partial<View>) => {
    rt.typing = Promise.allSettled([rt.typing, setView(patch)])
  }
  /** The view with everything typed so far in it. */
  const typedView = async () => {
    await rt.typing
    return ui.view.get()
  }
  const isEarlierShown = async () => (await ui.viewing.get()) !== null
  /** The plan and decisions on screen: an earlier board's while one is open. */
  const shown = async () => {
    const viewing = await ui.viewing.get()
    return { plan: viewing?.plan ?? (await state.plan.get()), triage: viewing?.triage ?? (await state.triage.get()) }
  }
  /** A note on the plan typed in its open composer but not added. */
  const typedNote = async () => {
    const view = await typedView()
    return view.composeGeneral ? view.generalText.trim() : ''
  }

  /** Changes a finding of the current board; an earlier one on screen is left alone. */
  const setTriage: typeof decide.setTriage = async (id, fn) => {
    if (!(await isEarlierShown())) await decide.setTriage(id, fn)
  }

  /**
   * A comment typed but not saved is kept when you leave its finding or send: saved if it
   * has text, else the composer just closes (the comment it was editing stays).
   */
  async function flushComment() {
    const view = await typedView()
    if (!view.commentFor) return
    const text = view.commentText.trim()
    if (text) await setTriage(view.commentFor, t => ({ ...t, text }))
    await setView({ commentFor: null, commentText: '' })
  }

  /**
   * New filters on the findings: the finding you were on is no longer kept, and the open
   * one is the first shown, unless the one open is still there.
   */
  async function refilter(change: Partial<View>) {
    await flushComment()
    const { plan, triage } = await shown()
    const view = { ...(await ui.view.get()), ...change, pinned: null }
    const list = plan.review ? shownFindings(plan.review, view, triage) : []
    const finding = list.some(f => f.id === view.finding) ? view.finding : (list[0]?.id ?? null)
    await setView({ ...change, pinned: null, finding })
  }

  async function open(screen: 'node' | 'diagram', id: string) {
    await setView({ screen, target: id, ...(screen === 'node' ? { showDiff: false } : {}), ...CLEAR_NOTE })
    if (!(await isEarlierShown())) await decide.markVisited(id)
  }

  const all: Actions = {
    go: screen => void setView({ screen, ...CLEAR_NOTE }),
    setChapter: chapter => void setView({ chapter }),
    showFilesAs: filesAs => void setView({ filesAs }),
    openNode: id => void open('node', id),
    openDiagram: id => void open('diagram', id),
    openBoard: async seq => {
      const plan = await state.plan.get()
      if (seq === plan.seq) return void all.closeBoard()
      const saved = (await loadAll(host)).find(s => s.plan.seq === seq)
      if (!saved) return host.notify(`Storyboard #${seq} could not be read from disk.`)
      // The current board's place (chapter, file, typed plan note) waits for the way back.
      if (!(await isEarlierShown())) rt.parkedView = await typedView()
      await ui.viewing.update(() => saved)
      await setView({ ...EMPTY_VIEW, screen: homeScreen(saved.plan) })
    },
    closeBoard: async () => {
      // Taken before anything is awaited: what the agent sends meanwhile cannot clear it.
      const parked = rt.parkedView
      rt.parkedView = null
      const plan = await state.plan.get()
      const wasEarlier = await isEarlierShown()
      await ui.viewing.update(() => null)
      // Back where the current board was; from the list, on its home screen, chapter and typed note kept.
      // With no earlier board open, the view on screen is the current one's already.
      await ui.view.update(v => {
        const back = parked ?? (wasEarlier ? { ...EMPTY_VIEW, screen: 'list' as const } : v)
        return { ...back, screen: back.screen === 'list' ? homeScreen(plan) : back.screen }
      })
    },
    setFull: async full => {
      await setFull((await state.plan.get()).title, full)
    },

    // Notes on the drafts.
    pickElement: element => void setView({ element }),
    setNoteKind: noteKind => type({ noteKind }),
    setNoteText: noteText => type({ noteText }),
    addNote: async (target, text) => {
      if (await isEarlierShown()) return
      // A note on the plan has no kind picker: it is a comment.
      const kind = target.kind === 'general' ? 'comment' : (await typedView()).noteKind
      if (!(await decide.addNote(target, kind, text))) return
      await setView(
        target.kind === 'general' ? { generalText: '', composeGeneral: false, confirmApprove: false } : CLEAR_NOTE,
      )
    },
    commitNote: async target => {
      const view = await typedView()
      const text = view.noteText.trim()
      if (!text && view.noteKind !== 'elaborate') return host.notify('Type the note first.')
      await all.addNote(target, text)
    },
    cancelNote: () => void setView(CLEAR_NOTE),
    openWholeNote: () => void setView({ ...CLEAR_NOTE, composeWhole: true }),
    // Closing the plan note's composer drops what was typed in it.
    toggleGeneralNote: () =>
      void ui.view.update(v =>
        v.composeGeneral ? { ...v, composeGeneral: false, generalText: '' } : { ...v, composeGeneral: true },
      ),
    setGeneralText: generalText => type({ generalText }),
    commitGeneral: async () => {
      const text = (await typedView()).generalText.trim()
      if (!text) return host.notify('Type the note first.')
      await all.addNote({ kind: 'general' }, text)
    },
    deleteNote: id => decide.deleteNote(id),
    toggleElaborate: async nodeId => {
      if (!(await isEarlierShown())) await decide.toggleElaborate(nodeId)
    },
    toggleDiff: () => void ui.view.update(v => ({ ...v, ...CLEAR_NOTE, showDiff: !v.showDiff })),

    // Questions.
    setAnswerChoice: (pointId, choice) => decide.setAnswerChoice(pointId, choice),
    setAnswerText: (pointId, text) => decide.setAnswerText(pointId, text),
    sendAnswers: () => decide.sendAnswers(),

    // The round: feedback or approval.
    submitFeedback: () => decide.submitFeedback(typedNote),
    approve: () => void setView({ confirmApprove: true }),
    approveConfirmed: (round, withNotes = false) => decide.approve(round, withNotes, typedNote),
    cancelApprove: () => void setView({ confirmApprove: false }),

    // Findings.
    openFinding: async id => {
      await flushComment()
      await setView({ screen: 'findings', finding: id, pinned: id })
    },
    moveFinding: async step => {
      await flushComment()
      const { plan, triage } = await shown()
      if (!plan.review) return
      const view = await ui.view.get()
      const shownNow = shownFindings(plan.review, view, triage)
      const at = Math.max(
        0,
        shownNow.findIndex(f => f.id === view.finding),
      )
      // Leaving a decided finding kept only because you were on it: it drops out, and
      // the move lands on its neighbour in what is left.
      const isLeaving =
        view.undecidedOnly && view.finding !== null && view.finding === view.pinned && !!triage[view.finding]?.decision
      const list = isLeaving ? shownNow.filter(f => f.id !== view.finding) : shownNow
      const to = isLeaving ? (step > 0 ? at : at - 1) : at + step
      const next = list[Math.min(list.length - 1, Math.max(0, to))]
      if (next) await setView({ finding: next.id, pinned: null })
    },
    openComment: async id => {
      await flushComment()
      const { triage } = await shown()
      await setView({ finding: id, pinned: id, commentFor: id, commentText: triage[id]?.text ?? '' })
    },
    setCommentText: commentText => type({ commentText }),
    saveComment: async text => {
      const view = await typedView()
      if (!view.commentFor) return
      await setTriage(view.commentFor, t => ({ ...t, text: (text ?? view.commentText).trim() }))
      await setView({ commentFor: null, commentText: '' })
    },
    cancelComment: () => void setView({ commentFor: null, commentText: '' }),
    removeComment: id => setTriage(id, t => ({ ...t, text: '' })),
    clearQuote: id => setTriage(id, t => ({ ...t, quote: null })),
    setSeverityFilter: severityFilter => refilter({ severityFilter }),
    toggleUndecided: async () => refilter({ undecidedOnly: !(await ui.view.get()).undecidedOnly }),
    showAllFindings: () => refilter({ severityFilter: 'all', undecidedOnly: false }),
    toggleFiltered: () => void ui.view.update(v => ({ ...v, showFiltered: !v.showFiltered })),
    acceptRecommended: () => decide.acceptRecommended(),
    deferMinor: () => decide.deferMinor(),
    promote: async id => {
      if (await decide.promote(id)) await setView({ finding: id, undecidedOnly: false, severityFilter: 'all' })
    },
    sendDecisions: () => decide.sendDecisions(flushComment),
  }

  return {
    /** What the views call. On an earlier board, everything that would change it does nothing. */
    actions: (isReadOnly: boolean): Actions =>
      isReadOnly
        ? (Object.fromEntries(
            Object.entries(all).map(([k, f]) => [k, VIEW_ONLY.has(k as keyof Actions) ? f : () => {}]),
          ) as Actions)
        : all,

    /** Lines picked in the line picker drawn with `key`: a finding's code, or a draft. */
    pickLines: async (key: string, sel: LineRange | null) => {
      const ofFinding = 'lines:finding:'
      // A finding's code: the lines the user's comment points at.
      if (key.startsWith(ofFinding)) return setTriage(key.slice(ofFinding.length), t => ({ ...t, quote: sel }))
      if ((await isEarlierShown()) || !(await decide.canNote())) return
      await setView(sel ? { selFrom: sel.from, selTo: sel.to, composeWhole: false } : { selFrom: null, selTo: null })
    },

    /** A decision made in the decision picker of finding `id`. */
    pickDecision: async (id: string, decision: TriageDecision | null, choice: string | null) => {
      await setTriage(id, t => ({ ...t, decision, choice: decision === 'fix' ? choice : null }))
      await setView({ finding: id, pinned: id })
    },
  }
}
