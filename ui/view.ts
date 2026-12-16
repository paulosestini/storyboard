/** The screen's own state, apart from the plan: what is open, picked and being typed. */
import type { Slot } from '../core/host'
import { SEVERITY_RANK } from '../core/plan'
import type { Finding, NoteKind, Plan, Review, Saved, Severity, Triage } from '../core/types'

export type Screen = 'clarify' | 'findings' | 'story' | 'node' | 'diagram' | 'list'

/** How the story lists the files: by what drives what, or by folder. */
export type FilesAs = 'map' | 'tree'

/** What is on screen and half typed: never part of the plan. */
export type View = {
  screen: Screen
  chapter: number
  /** Kept for the whole storyboard: a new round does not reset it. */
  filesAs: FilesAs
  /** The node or diagram open in the detail screens. */
  target: string | null
  selFrom: number | null
  selTo: number | null
  /** A diagram element picked for a note. */
  element: string | null
  noteKind: NoteKind
  noteText: string
  generalText: string
  showDiff: boolean
  confirmApprove: boolean
  /** The note composer is open on the whole file (no line picked). */
  composeWhole: boolean
  /** The note-on-the-plan composer is open. */
  composeGeneral: boolean
  /** The finding open on the findings screen. */
  finding: string | null
  /**
   * The finding you are on: shown under "undecided only" even once decided, so it does
   * not vanish under the pointer. Moving on or changing a filter lets it go.
   */
  pinned: string | null
  /** The finding whose comment is being written or edited, and the text typed so far. */
  commentFor: string | null
  commentText: string
  severityFilter: Severity | 'all'
  undecidedOnly: boolean
  showFiltered: boolean
}

export type UiState = {
  view: Slot<View>
  /** An earlier storyboard opened read-only from the list, or null. */
  viewing: Slot<Saved | null>
}

export const EMPTY_VIEW: View = {
  screen: 'story',
  chapter: 0,
  filesAs: 'map',
  target: null,
  selFrom: null,
  selTo: null,
  element: null,
  noteKind: 'comment',
  noteText: '',
  generalText: '',
  showDiff: false,
  confirmApprove: false,
  composeWhole: false,
  composeGeneral: false,
  finding: null,
  pinned: null,
  commentFor: null,
  commentText: '',
  severityFilter: 'all',
  undecidedOnly: false,
  showFiltered: false,
}

/** Where a board opens: its drafts, else its findings, else its questions. */
export function homeScreen(plan: Plan): Exclude<Screen, 'list'> {
  if (plan.rounds.length > 0) return 'story'
  if (plan.review) return 'findings'
  return 'clarify'
}

/** The findings shown under the current filters, most severe first. */
export function shownFindings(r: Review, view: View, triage: { [id: string]: Triage }): Finding[] {
  const { severityFilter, undecidedOnly } = view
  return r.findings
    .map((f, i) => ({ f, i }))
    .filter(({ f }) => severityFilter === 'all' || f.severity === severityFilter)
    .filter(({ f }) => !undecidedOnly || !triage[f.id]?.decision || f.id === view.pinned)
    .sort((a, b) => SEVERITY_RANK[a.f.severity] - SEVERITY_RANK[b.f.severity] || a.i - b.i)
    .map(({ f }) => f)
}
