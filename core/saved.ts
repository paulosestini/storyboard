/** Whether what a plan.json holds is a board: a damaged or edited file is left out, not trusted. */
import { isReservedId } from './input'
import type { Saved } from './types'

type Check = (v: unknown) => boolean

const text: Check = v => typeof v === 'string'
const num: Check = v => typeof v === 'number' && Number.isFinite(v)
const bool: Check = v => typeof v === 'boolean'
const id: Check = v => typeof v === 'string' && !isReservedId(v)
const oneOf =
  (...values: string[]): Check =>
  v =>
    typeof v === 'string' && values.includes(v)
const orNull =
  (check: Check): Check =>
  v =>
    v === null || check(v)
/** A field that boards saved by an earlier version may not have. */
const maybe =
  (check: Check): Check =>
  v =>
    v === undefined || check(v)
const list =
  (check: Check): Check =>
  v =>
    Array.isArray(v) && v.every(check)
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const dict =
  (check: Check): Check =>
  v =>
    isObject(v) && Object.values(v).every(check)
const shape =
  (fields: Record<string, Check>): Check =>
  v =>
    isObject(v) && Object.entries(fields).every(([k, check]) => check(v[k]))

const severity = oneOf('critical', 'important', 'minor')
const range = shape({ from: num, to: num })
const edge = shape({ from: text, to: text, label: orNull(text) })
const option = shape({ label: text, implication: orNull(text) })

const node = shape({
  id: text,
  path: text,
  change: oneOf('add', 'modify', 'delete'),
  title: text,
  summary: text,
  keyDecisions: list(text),
  risks: list(text),
  language: orNull(text),
  draft: text,
  fileLines: maybe(list(orNull(shape({ n: num, exact: bool })))),
  isFileRead: maybe(bool),
  fixes: maybe(list(text)),
})

const diagram = shape({
  id: text,
  title: text,
  caption: orNull(text),
  nodes: list(shape({ id: text, label: text, group: orNull(text) })),
  edges: list(edge),
})

const round = shape({
  n: num,
  title: text,
  summary: text,
  changes: orNull(text),
  nodes: list(node),
  edges: list(edge),
  diagrams: list(diagram),
  story: list(shape({ id: text, title: text, narrative: text, focus: list(text) })),
  responses: list(shape({ noteId: text, status: oneOf('addressed', 'declined', 'needs-discussion'), reply: text })),
  changedIds: list(text),
  quickFixes: maybe(list(shape({ finding: text, path: text, description: text }))),
})

const finding = shape({
  id,
  title: text,
  severity,
  category: text,
  confidence: oneOf('high', 'medium', 'low'),
  path: text,
  line: num,
  endLine: num,
  explanation: text,
  scenario: orNull(text),
  options: list(option),
  recommendation: orNull(text),
  isQuickFix: bool,
  reply: orNull(text),
  isPromoted: bool,
  excerpt: list(shape({ n: num, text })),
  isFileRead: bool,
})

const review = shape({
  n: num,
  title: text,
  scope: text,
  focus: orNull(text),
  summary: text,
  reviewedBy: orNull(text),
  findings: list(finding),
  filtered: list(shape({ id, title: text, severity, path: text, line: num, reason: text })),
})

const clarify = shape({
  n: num,
  title: text,
  context: text,
  points: list(
    shape({ id, topic: text, question: text, why: orNull(text), options: list(option), recommendation: orNull(text) }),
  ),
})

const target: Check = v =>
  shape({ kind: oneOf('general') })(v) ||
  shape({ kind: oneOf('node'), node: text })(v) ||
  shape({ kind: oneOf('lines'), node: text, from: num, to: num, quote: text })(v) ||
  shape({ kind: oneOf('diagram'), diagram: text, element: text, label: text })(v)

const saved = shape({
  plan: shape({
    sessionId: text,
    seq: num,
    slug: text,
    title: text,
    request: text,
    phase: oneOf('idle', 'clarify', 'triage', 'review', 'approved', 'implemented', 'closed'),
    isWaiting: bool,
    clarify: orNull(clarify),
    clarifyRounds: num,
    decisions: list(shape({ id: text, decision: text })),
    rounds: list(round),
    kind: oneOf('plan', 'review'),
    review: orNull(review),
    verdicts: list(shape({ id: text, status: oneOf('resolved', 'open'), note: text })),
    baseline: maybe(orNull(dict(orNull(text)))),
    approvedRoot: maybe(text),
    approvedDrafts: maybe(dict(text)),
  }),
  notes: list(
    shape({
      id: text,
      round: num,
      target,
      kind: oneOf('comment', 'question', 'change', 'elaborate'),
      text,
      isSent: bool,
    }),
  ),
  answers: dict(shape({ choice: orNull(text), text })),
  built: list(text),
  triage: dict(
    shape({
      decision: orNull(oneOf('fix', 'dismiss', 'later', 'discuss')),
      choice: orNull(text),
      text,
      quote: orNull(range),
    }),
  ),
})

export const isSaved = (v: unknown): v is Saved => saved(v)
