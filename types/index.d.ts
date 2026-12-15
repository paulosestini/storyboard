export type Change = 'add' | 'modify' | 'delete'

/** One file change, drafted: a sketch with placeholders, not the final code. */
export type DraftNode = {
  id: string
  path: string
  change: Change
  title: string
  summary: string
  keyDecisions: string[]
  risks: string[]
  language: string | null
  /** Lines prefixed `+ ` new, `- ` removed, `  ` existing, `… ` elided; `@@ <line>` starts a hunk. */
  draft: string
  /**
   * Where each draft line sits in the file: the current file's line for existing and
   * removed lines of a changed file, the new file's for an added file; null for added
   * lines, elisions and hunk headers. `exact` is false when the line was not found in
   * the file and the number only follows from Claude's `@@` header or the line before.
   * Worked out by the mod when the round arrives.
   */
  fileLines?: (FileLine | null)[]
  /** False when the file could not be read (a wrong path, or a new file marked `modify`). */
  isFileRead?: boolean
  /** Review boards: the finding ids this change fixes. */
  fixes: string[]
}

export type FileLine = { n: number; exact: boolean }

/** A change in `from` drives the change in `to` (domain → datasource). */
export type Edge = { from: string; to: string; label: string | null }

export type DiagramNode = { id: string; label: string; group: string | null }

export type Diagram = {
  id: string
  title: string
  caption: string | null
  nodes: DiagramNode[]
  edges: Edge[]
}

export type Chapter = {
  id: string
  title: string
  narrative: string
  focus: string[]
}

export type NoteStatus = 'addressed' | 'declined' | 'needs-discussion'

export type NoteResponse = { noteId: string; status: NoteStatus; reply: string }

export type Round = {
  n: number
  title: string
  summary: string
  changes: string | null
  nodes: DraftNode[]
  edges: Edge[]
  diagrams: Diagram[]
  story: Chapter[]
  responses: NoteResponse[]
  /** Node and diagram ids added or changed since the previous round. */
  changedIds: string[]
  /** Review boards: one-line fixes made without a draft. */
  quickFixes: QuickFix[]
}

export type QuickFix = { finding: string; path: string; description: string }

export type PointOption = { label: string; implication: string | null }

export type Point = {
  id: string
  topic: string
  question: string
  why: string | null
  options: PointOption[]
  recommendation: string | null
}

export type Clarify = {
  n: number
  title: string
  context: string
  points: Point[]
}

export type Decision = { id: string; decision: string }

/**
 * `triage`: a review's findings are shown and the user decides on each. `review`: drafts are
 * shown. `closed`: a review ended with nothing to fix.
 */
export type Phase = 'idle' | 'clarify' | 'triage' | 'review' | 'approved' | 'implemented' | 'closed'

/** A storyboard plans a change; a review starts from findings in the code. */
export type BoardKind = 'plan' | 'review'

export type Severity = 'critical' | 'important' | 'minor'
export type Confidence = 'high' | 'medium' | 'low'

/** One line of a finding's code, as the file has it now. */
export type ExcerptLine = { n: number; text: string }

export type Finding = {
  id: string
  title: string
  severity: Severity
  category: string
  confidence: Confidence
  path: string
  /** The lines the finding is about, in the current file (0 when it is about the whole file). */
  line: number
  endLine: number
  explanation: string
  scenario: string | null
  options: PointOption[]
  recommendation: string | null
  /** Small and mechanical: fixed without a draft once approved. */
  isQuickFix: boolean
  /** Claude's answer when the user asked to discuss it. */
  reply: string | null
  /** The user moved it up from the filtered list. */
  isPromoted: boolean
  /** Worked out by the mod: the code around the lines, read from the file. */
  excerpt: ExcerptLine[]
  isFileRead: boolean
}

/** A candidate Claude left out of the list, with why. */
export type Filtered = { id: string; title: string; severity: Severity; path: string; line: number; reason: string }

export type Review = {
  n: number
  title: string
  /** What was reviewed: "uncommitted changes", "branch feature-x vs main", paths. */
  scope: string
  focus: string | null
  summary: string
  /** "Claude", or the agents that took part. */
  reviewedBy: string | null
  findings: Finding[]
  filtered: Filtered[]
}

export type TriageDecision = 'fix' | 'dismiss' | 'later' | 'discuss'

/** The user's call on one finding; `quote` is a range of file lines picked in its code. */
export type Triage = {
  decision: TriageDecision | null
  choice: string | null
  text: string
  quote: { from: number; to: number } | null
}

export type Verdict = { id: string; status: 'resolved' | 'open'; note: string }

export type Plan = {
  /** The session the plan belongs to: its storyboards live in that session's folder. */
  sessionId: string
  /** 1, 2, 3… in the order the session's storyboards were started. */
  seq: number
  /** The plan's folder name: `<seq>-<title slug>`, set once Claude names the plan. */
  slug: string
  title: string
  request: string
  phase: Phase
  isWaiting: boolean
  clarify: Clarify | null
  clarifyRounds: number
  decisions: Decision[]
  rounds: Round[]
  kind: BoardKind
  review: Review | null
  /** After a review's fixes are implemented: Claude's check of each finding. */
  verdicts: Verdict[]
}

export type NoteKind = 'comment' | 'question' | 'change' | 'elaborate'

export type NoteTarget =
  | { kind: 'lines'; node: string; from: number; to: number; quote: string }
  | { kind: 'node'; node: string }
  | { kind: 'diagram'; diagram: string; element: string; label: string }
  | { kind: 'general' }

export type Note = {
  id: string
  round: number
  target: NoteTarget
  kind: NoteKind
  text: string
  isSent: boolean
}

export type Answer = { choice: string | null; text: string }

export type Screen = 'clarify' | 'findings' | 'story' | 'node' | 'diagram' | 'list'

export type View = {
  screen: Screen
  chapter: number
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

/** One storyboard as saved in its plan.json. */
export type Saved = {
  plan: Plan
  notes: Note[]
  answers: { [pointId: string]: Answer }
  built: string[]
  triage: { [findingId: string]: Triage }
}

/** One line of the session's storyboard list. */
export type Board = { seq: number; title: string; phase: Phase; rounds: number; dir: string; kind: BoardKind }

declare module 'claude-code' {
  interface PluginState {
    storyboard: {
      plan: Shaped<Plan>
      notes: Shaped<Note[]>
      answers: Shaped<{ [pointId: string]: Answer }>
      triage: Shaped<{ [findingId: string]: Triage }>
      /** Agents Claude started while a review runs. */
      agents: Shaped<string[]>
      view: Shaped<View>
      visited: Shaped<string[]>
      built: Shaped<string[]>
      /** The session's storyboards, the current one included. */
      boards: Shaped<Board[]>
      /** An earlier storyboard opened read-only from the list, or null. */
      viewing: Shaped<Saved | null>
    }
  }
}
