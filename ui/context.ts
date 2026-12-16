/** What every view receives, and the wording they share. */
import type { AgentProfile } from '../core/agent'
import type { Answer, Board, Note, NoteKind, NoteTarget, Phase, Plan, Round, Severity, Triage } from '../core/types'
import type { Elements, Theme, Tone } from './elements'
import type { FilesAs, Screen, View } from './view'

export type Actions = {
  go: (screen: Screen) => void
  setChapter: (index: number) => void
  /** Lists the story's files as the change map or as a file tree. */
  showFilesAs: (filesAs: FilesAs) => void
  openNode: (id: string) => void
  openDiagram: (id: string) => void
  pickElement: (id: string | null) => void
  setNoteKind: (kind: NoteKind) => void
  setNoteText: (text: string) => void
  addNote: (target: NoteTarget, text: string) => void
  /** Adds the composer's typed note (read from state, not from the drawing) to `target`. */
  commitNote: (target: NoteTarget) => void
  cancelNote: () => void
  openWholeNote: () => void
  toggleGeneralNote: () => void
  commitGeneral: () => void
  deleteNote: (id: string) => void
  toggleElaborate: (nodeId: string) => void
  toggleDiff: () => void
  setAnswerChoice: (pointId: string, choice: string) => void
  setAnswerText: (pointId: string, text: string) => void
  sendAnswers: () => void
  setGeneralText: (text: string) => void
  submitFeedback: () => void
  /** Asks for confirmation; `approveConfirmed` does it. */
  approve: () => void
  /** `withNotes`: the round's unsent notes go with the approval instead of being dropped. */
  approveConfirmed: (round: number, withNotes?: boolean) => void
  cancelApprove: () => void
  /** Opens a storyboard of the session's list: the current one, or an earlier one read-only. */
  openBoard: (seq: number) => void
  /** Leaves an earlier storyboard for the current one. */
  closeBoard: () => void
  /** Puts the pane over the whole window, or back in the dock beside the transcript. */
  setFull: (full: boolean) => void
  // Reviews: the findings screen.
  openFinding: (id: string | null) => void
  /** The next (1) or previous (-1) finding of those shown. */
  moveFinding: (step: number) => void | Promise<void>
  /** Opens the comment composer on a finding, with its comment to edit. */
  openComment: (id: string) => void
  setCommentText: (text: string) => void
  /** Saves the composer's text (or `text`) as the finding's comment; empty removes it. */
  saveComment: (text?: string) => void
  cancelComment: () => void
  removeComment: (id: string) => void
  clearQuote: (id: string) => void
  setSeverityFilter: (filter: Severity | 'all') => void
  toggleUndecided: () => void
  /** Both filters off: every finding shown. */
  showAllFindings: () => void
  toggleFiltered: () => void
  /** Every undecided finding the agent recommends a fix for: fix that way. */
  acceptRecommended: () => void
  /** Every undecided minor finding: later. */
  deferMinor: () => void
  /** Moves a filtered candidate into the findings, undecided. */
  promote: (id: string) => void
  sendDecisions: () => void
}

export type Ctx = {
  ui: Elements
  theme: Theme
  agent: AgentProfile
  columns: number
  plan: Plan
  round: Round | undefined
  prevRound: Round | undefined
  notes: Note[]
  answers: { [pointId: string]: Answer }
  view: View
  visited: string[]
  built: string[]
  act: Actions
  /** An earlier storyboard is shown: nothing in it can be changed. */
  isReadOnly: boolean
  /** The session's storyboards, oldest first, the current one included. */
  boards: Board[]
  /** The current storyboard's number (0 before any). */
  currentSeq: number
  /** Where the session's storyboards are saved. */
  root: string
  /** The pane fills the window (the `full` seat), not the dock. */
  isFull: boolean
  /** A review's decisions, by finding id. */
  triage: { [findingId: string]: Triage }
  /** Subagents started for the review in progress. */
  agents: string[]
}

/** How a storyboard's phase reads in the list. */
const PHASE_LABEL: Record<Phase, string> = {
  idle: 'starting',
  clarify: 'questions',
  triage: 'findings',
  closed: 'closed, nothing to fix',
  review: 'in review',
  approved: 'implementing',
  implemented: 'implemented',
}

export const phaseLabel = (phase: Phase, isPartial = false) => (isPartial ? 'partly implemented' : PHASE_LABEL[phase])

export const KINDS: NoteKind[] = ['comment', 'question', 'change', 'elaborate']

/** What each kind asks of the agent, in the user's words: shown under the kind chips. */
export const kindHint = ({ name }: AgentProfile, kind: NoteKind): string =>
  ({
    comment: `A thought or context. ${name} takes it into account; it need not change anything.`,
    question: `You want an explanation. ${name} answers it, and changes the draft only if needed.`,
    change: `You want it done differently. ${name} changes the draft, or explains why not.`,
    elaborate: `Too sketchy. ${name} replaces placeholders with concrete code here.`,
  })[kind]

export const KIND_GLYPH: Record<NoteKind, string> = { comment: '●', question: '?', change: '✎', elaborate: '⤢' }

/** Notes of the round under review that are not yet sent. */
export function pendingNotes(ctx: Ctx): Note[] {
  const n = ctx.round?.n ?? 0
  return ctx.notes.filter(x => x.round === n && !x.isSent)
}

export function notesOnNode(ctx: Ctx, nodeId: string): Note[] {
  return pendingNotes(ctx).filter(
    x => (x.target.kind === 'lines' || x.target.kind === 'node') && x.target.node === nodeId,
  )
}

const SEVERITY_TONE: Record<Severity, Tone> = { critical: 'error', important: 'warning', minor: 'info' }
export const severityColor = (ctx: Ctx, severity: Severity) => ctx.theme[SEVERITY_TONE[severity]]
export const SEVERITY_LABEL: Record<Severity, string> = { critical: 'CRIT', important: 'IMPT', minor: 'MINR' }
