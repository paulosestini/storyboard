/** The plan's logic: reading what the agent sends, merging rounds, placing draft lines in files. */
import { atMost, checkIds, InputError, LIMITS } from './input'
import type {
  Change,
  Chapter,
  Clarify,
  Confidence,
  Decision,
  Diagram,
  DraftNode,
  Edge,
  ExcerptLine,
  FileLine,
  Filtered,
  Finding,
  Note,
  NoteResponse,
  NoteStatus,
  Plan,
  Point,
  QuickFix,
  Review,
  Round,
  Severity,
  Triage,
  TriageDecision,
} from './types'

// ---------- defaults ----------

export const EMPTY_PLAN: Plan = {
  sessionId: '',
  seq: 0,
  slug: '',
  title: '',
  request: '',
  phase: 'idle',
  isWaiting: false,
  clarify: null,
  clarifyRounds: 0,
  decisions: [],
  rounds: [],
  kind: 'plan',
  review: null,
  verdicts: [],
  baseline: null,
  approvedRoot: '',
  approvedDrafts: {},
}

// ---------- reading the model's input loosely ----------

type Loose = Record<string, unknown>

const str = (v: unknown, fallback = ''): string => (typeof v === 'string' ? v : fallback)
const strOrNull = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v : null)
const arr = (v: unknown): Loose[] =>
  Array.isArray(v) ? v.filter((x): x is Loose => typeof x === 'object' && x !== null) : []
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])

/** The folder name of a session's storyboard: `02-deactivate-users`. */
export function boardSlug(seq: number, title: string): string {
  return `${String(seq).padStart(2, '0')}-${slugify(title)}`
}

export function slugify(text: string): string {
  return (
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'plan'
  )
}

function toEdge(e: Loose): Edge {
  return { from: str(e.from), to: str(e.to), label: strOrNull(e.label) }
}

function toNode(n: Loose): DraftNode {
  const change = str(n.change, 'modify')
  return {
    id: str(n.id) || str(n.path),
    path: str(n.path),
    change: (['add', 'modify', 'delete'].includes(change) ? change : 'modify') as Change,
    title: str(n.title),
    summary: str(n.summary),
    keyDecisions: strs(n.keyDecisions),
    risks: strs(n.risks),
    language: strOrNull(n.language),
    draft: str(n.draft).replace(/\r\n?/g, '\n').replace(/\t/g, '    '),
    fixes: strs(n.fixes),
  }
}

function toQuickFix(q: Loose): QuickFix {
  return { finding: str(q.finding), path: str(q.path), description: str(q.description) }
}

function toDiagram(d: Loose): Diagram {
  return {
    id: str(d.id),
    title: str(d.title, str(d.id)),
    caption: strOrNull(d.caption),
    nodes: arr(d.nodes).map(n => ({ id: str(n.id), label: str(n.label, str(n.id)), group: strOrNull(n.group) })),
    edges: arr(d.edges).map(toEdge),
  }
}

function toChapter(c: Loose): Chapter {
  return { id: str(c.id), title: str(c.title), narrative: str(c.narrative), focus: strs(c.focus) }
}

export function toClarify(input: Loose, n: number): { clarify: Clarify; agreed: Decision[] } {
  const points: Point[] = arr(input.points).map((p, i) => ({
    id: str(p.id) || `P${i + 1}`,
    topic: str(p.topic),
    question: str(p.question),
    why: strOrNull(p.why),
    options: arr(p.options).map(o => ({ label: str(o.label), implication: strOrNull(o.implication) })),
    recommendation: strOrNull(p.recommendation),
  }))
  atMost(LIMITS.points, 'points', points)
  checkIds('point', points)
  const agreed = arr(input.agreed).map(d => ({ id: str(d.id), decision: str(d.decision) }))
  return {
    clarify: { n, title: str(input.title, 'Plan'), context: str(input.context), points },
    agreed,
  }
}

function byId<T extends { id: string }>(list: T[]): Map<string, T> {
  return new Map(list.map(x => [x.id, x]))
}

/** Refuses a round too large to draw, or with a line too long to read. */
function checkSize(round: Round): Round {
  atMost(LIMITS.nodes, 'nodes', round.nodes)
  atMost(LIMITS.edges, 'edges', round.edges)
  atMost(LIMITS.diagrams, 'diagrams', round.diagrams)
  for (const d of round.diagrams) {
    atMost(LIMITS.diagramNodes, `nodes in diagram "${d.id}"`, d.nodes)
    atMost(LIMITS.diagramEdges, `edges in diagram "${d.id}"`, d.edges)
  }
  for (const n of round.nodes) {
    const lines = draftLines(n)
    atMost(LIMITS.draftLines, `lines in the draft of node "${n.id}"`, lines)
    const long = lines.findIndex(l => l.length > LIMITS.lineLength)
    if (long >= 0) {
      throw new InputError(
        `Line ${long + 1} of the draft of node "${n.id}" is longer than ${LIMITS.lineLength} characters: shorten it or break it up.`,
      )
    }
  }
  return round
}

/** Merges a `present` call into the plan's rounds: a full round or a patch over the last. */
export function applyPresent(prev: Round | undefined, input: Loose): Round {
  const isPatch = str(input.mode) === 'patch' && prev !== undefined
  const nodes = arr(input.nodes).map(toNode)
  const diagrams = arr(input.diagrams).map(toDiagram)
  checkIds('node', nodes)
  checkIds('diagram', diagrams)
  for (const d of diagrams) checkIds('diagram node', d.nodes)
  const story = arr(input.story).map(toChapter)
  const removed = new Set(strs(input.removed))
  const responses: NoteResponse[] = arr(input.noteResponses).map(r => {
    const status = str(r.status, 'addressed')
    return {
      noteId: str(r.noteId),
      status: (['addressed', 'declined', 'needs-discussion'].includes(status) ? status : 'addressed') as NoteStatus,
      reply: str(r.reply),
    }
  })
  const n = prev ? prev.n + 1 : 1

  if (!isPatch) {
    const changedIds = prev ? changedBetween(prev, nodes, diagrams) : []
    return checkSize({
      n,
      title: str(input.title, prev?.title ?? 'Plan'),
      summary: str(input.summary),
      changes: strOrNull(input.changes),
      nodes,
      edges: arr(input.edges).map(toEdge),
      diagrams,
      story,
      responses,
      changedIds,
      quickFixes: arr(input.quickFixes).map(toQuickFix),
    })
  }

  const merge = <T extends { id: string }>(old: T[], next: T[]): T[] => {
    const incoming = byId(next)
    const kept = old.filter(x => !removed.has(x.id)).map(x => incoming.get(x.id) ?? x)
    const added = next.filter(x => !old.some(o => o.id === x.id))
    return [...kept, ...added]
  }
  const mergedNodes = merge(prev.nodes, nodes)
  const mergedDiagrams = merge(prev.diagrams, diagrams)
  const edges = Array.isArray(input.edges) ? arr(input.edges).map(toEdge) : prev.edges

  return checkSize({
    n,
    title: str(input.title, prev.title),
    summary: str(input.summary) || prev.summary,
    changes: strOrNull(input.changes),
    nodes: mergedNodes,
    edges: edges.filter(e => !removed.has(e.from) && !removed.has(e.to)),
    diagrams: mergedDiagrams,
    story: mergeStory(prev.story, story, removed),
    responses,
    changedIds: changedBetween(prev, mergedNodes, mergedDiagrams),
    quickFixes: Array.isArray(input.quickFixes)
      ? arr(input.quickFixes).map(toQuickFix)
      : (prev.quickFixes ?? []).filter(q => !removed.has(q.finding)),
  })
}

/**
 * A patch's chapters: a full story (every kept chapter sent) replaces the old one, so it
 * can reorder; otherwise the chapters sent update theirs in place and new ones are added.
 */
function mergeStory(prev: Chapter[], next: Chapter[], removed: Set<string>): Chapter[] {
  const kept = prev.filter(c => !removed.has(c.id))
  if (next.length === 0) return kept
  if (kept.every(c => next.some(x => x.id === c.id))) return next
  const incoming = byId(next)
  return [...kept.map(c => incoming.get(c.id) ?? c), ...next.filter(x => !kept.some(c => c.id === x.id))]
}

const sentBy = (node: DraftNode | undefined) => {
  if (!node) return ''
  const { fileLines: _lines, isFileRead: _read, ...rest } = node
  return JSON.stringify(rest)
}

function changedBetween(prev: Round, nodes: DraftNode[], diagrams: Diagram[]): string[] {
  const oldNodes = byId(prev.nodes)
  const oldDiagrams = byId(prev.diagrams)
  return [
    // What the core worked out (file line numbers) is not part of what the agent changed.
    ...nodes.filter(x => sentBy(oldNodes.get(x.id)) !== sentBy(x)).map(x => x.id),
    ...diagrams.filter(x => JSON.stringify(oldDiagrams.get(x.id)) !== JSON.stringify(x)).map(x => x.id),
  ]
}

// ---------- reviews ----------

const SEVERITIES: Severity[] = ['critical', 'important', 'minor']
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.floor(v)) : 0)
const severity = (v: unknown): Severity => (SEVERITIES.includes(v as Severity) ? (v as Severity) : 'important')

export const SEVERITY_RANK: Record<Severity, number> = { critical: 0, important: 1, minor: 2 }

/**
 * Merges a `findings` call into the review: a first list, or a later one that answers
 * the findings the user wanted to discuss (`replies`) and may update or add some.
 */
export function toReview(input: Loose, prev: Review | null): Review {
  const replies = new Map(arr(input.replies).map(r => [str(r.id), str(r.reply)]))
  const old = new Map((prev?.findings ?? []).map(f => [f.id, f]))
  const incoming: Finding[] = arr(input.findings).map((f, i) => {
    const id = str(f.id) || `F${i + 1}`
    const line = num(f.line)
    const conf = str(f.confidence, 'high')
    return {
      id,
      title: str(f.title),
      severity: severity(f.severity),
      category: str(f.category),
      confidence: (['high', 'medium', 'low'].includes(conf) ? conf : 'high') as Confidence,
      path: str(f.path),
      line,
      endLine: Math.max(line, num(f.endLine)),
      explanation: str(f.explanation),
      scenario: strOrNull(f.scenario),
      options: arr(f.options).map(o => ({ label: str(o.label), implication: strOrNull(o.implication) })),
      recommendation: strOrNull(f.recommendation),
      isQuickFix: f.isQuickFix === true,
      reply: replies.get(id) ?? null,
      isPromoted: old.get(id)?.isPromoted ?? false,
      excerpt: [],
      isFileRead: false,
    }
  })
  checkIds('finding', incoming)
  // A reply-only call keeps the findings it does not repeat.
  const byNew = new Map(incoming.map(f => [f.id, f]))
  const kept = (prev?.findings ?? []).map(f => byNew.get(f.id) ?? { ...f, reply: replies.get(f.id) ?? f.reply })
  const findings = prev ? [...kept, ...incoming.filter(f => !old.has(f.id))] : incoming
  const filtered: Filtered[] = Array.isArray(input.filtered)
    ? arr(input.filtered).map((f, i) => ({
        id: str(f.id) || `X${i + 1}`,
        title: str(f.title),
        severity: severity(f.severity ?? 'minor'),
        path: str(f.path),
        line: num(f.line),
        reason: str(f.reason),
      }))
    : (prev?.filtered ?? [])
  checkIds('filtered candidate', filtered)
  atMost(LIMITS.findings, 'findings', [...findings, ...filtered])
  return {
    n: (prev?.n ?? 0) + 1,
    title: str(input.title, prev?.title ?? 'Review'),
    scope: str(input.scope, prev?.scope ?? ''),
    focus: strOrNull(input.focus) ?? prev?.focus ?? null,
    summary: str(input.summary, prev?.summary ?? ''),
    reviewedBy: strOrNull(input.reviewedBy) ?? prev?.reviewedBy ?? null,
    findings: findings.filter(f => !filtered.some(x => x.id === f.id && !f.isPromoted)),
    filtered: filtered.filter(x => !findings.some(f => f.id === x.id && f.isPromoted)),
  }
}

/** What a decision on a finding is about. Not `reply`, which answers the user, nor what the core read from the file. */
const substanceOf = (f: Finding) =>
  JSON.stringify([
    f.title,
    f.severity,
    f.path,
    f.line,
    f.endLine,
    f.explanation,
    f.scenario,
    f.options,
    f.recommendation,
  ])

/** The findings of `next` that say something else than they did: a decision on one was on another finding. */
export function rewrittenFindings(prev: Review | null, next: Review): Set<string> {
  const old = new Map((prev?.findings ?? []).map(f => [f.id, substanceOf(f)]))
  return new Set(next.findings.filter(f => old.has(f.id) && old.get(f.id) !== substanceOf(f)).map(f => f.id))
}

/** Characters of a line of code shown: the rest of a minified file's is counted, not drawn. */
const EXCERPT_WIDTH = 500
const excerptLine = (text: string) =>
  text.length <= EXCERPT_WIDTH
    ? text
    : `${text.slice(0, EXCERPT_WIDTH)}… (${text.length - EXCERPT_WIDTH} more characters)`

/** The code of a finding, with two lines around it; at most 24 lines. */
export function excerptOf(fileText: string, line: number, endLine: number): ExcerptLine[] {
  const all = fileText.replace(/\r\n?/g, '\n').split('\n')
  if (line < 1 || line > all.length) return []
  const from = Math.max(1, line - 2)
  const to = Math.min(all.length, Math.max(line, endLine) + 2, from + 23)
  const out: ExcerptLine[] = []
  for (let n = from; n <= to; n++) out.push({ n, text: excerptLine((all[n - 1] ?? '').replace(/\t/g, '    ')) })
  return out
}

/** The option a finding recommends, if the recommendation names one. */
export function recommendedOption(f: Finding): string | null {
  if (!f.recommendation) return null
  return f.options.find(o => f.recommendation!.startsWith(o.label))?.label ?? null
}

export const DECISION_LABEL: Record<TriageDecision, string> = {
  fix: 'Fix',
  dismiss: 'Not a bug',
  later: 'Later',
  discuss: 'Discuss',
}

/** The findings the user chose to fix that no draft and no quick fix covers. */
export function uncoveredFindings(plan: Plan, round: Round, triage: { [id: string]: Triage }): Finding[] {
  const covered = new Set([...round.nodes.flatMap(n => n.fixes ?? []), ...(round.quickFixes ?? []).map(q => q.finding)])
  return (plan.review?.findings ?? []).filter(f => triage[f.id]?.decision === 'fix' && !covered.has(f.id))
}

// ---------- the story ----------

/** The chapters shown: a synthetic opener (what changed, or what was agreed), then the agent's. */
export function chaptersOf(plan: Plan, round: Round): Chapter[] {
  const opener: Chapter[] = []
  if (round.n > 1) {
    const lines = [round.changes ?? '_No summary of changes was given._']
    if (round.changedIds.length > 0) {
      lines.push('', `**Changed:** ${round.changedIds.map(id => `\`${labelOf(round, id)}\``).join(', ')}`)
    }
    if (round.responses.length > 0) {
      const counts = countBy(round.responses.map(r => r.status))
      lines.push(
        '',
        `**Replies to your notes:** ${Object.entries(counts)
          .map(([k, v]) => `${v} ${k}`)
          .join(', ')}. Open a file to see each reply next to its note.`,
      )
    }
    opener.push({
      id: '_changes',
      title: `What changed in round ${round.n}`,
      narrative: lines.join('\n'),
      focus: round.changedIds,
    })
  } else if (plan.review) {
    const findings = plan.review.findings
    const fixedBy = (id: string) => round.nodes.filter(n => (n.fixes ?? []).includes(id)).map(n => `\`${n.path}\``)
    const quick = new Map((round.quickFixes ?? []).map(q => [q.finding, q]))
    const listed = findings.filter(f => fixedBy(f.id).length > 0 || quick.has(f.id))
    const lines = listed.map(f => {
      const q = quick.get(f.id)
      return `- **${f.id}** ${f.title} → ${q ? `quick fix in \`${q.path}\`: ${q.description}` : fixedBy(f.id).join(', ')}`
    })
    opener.push({
      id: '_fixes',
      title: 'The findings and their fixes',
      narrative: lines.length > 0 ? lines.join('\n') : '_No draft names the findings it fixes._',
      focus: round.nodes.filter(n => (n.fixes ?? []).length > 0).map(n => n.id),
    })
  } else if (plan.decisions.length > 0) {
    opener.push({
      id: '_decisions',
      title: 'What we agreed',
      narrative: plan.decisions.map(d => `- **${d.id}** ${d.decision}`).join('\n'),
      focus: [],
    })
  }
  const overview: Chapter = {
    id: '_overview',
    title: round.title,
    narrative: round.summary || '_No summary._',
    focus: [],
  }
  return [...opener, overview, ...round.story]
}

export function labelOf(round: Round, id: string): string {
  return round.nodes.find(n => n.id === id)?.path ?? round.diagrams.find(d => d.id === id)?.title ?? id
}

function countBy(list: string[]): Record<string, number> {
  const out: Record<string, number> = {}
  for (const x of list) out[x] = (out[x] ?? 0) + 1
  return out
}

/** The change map as rows of an indented tree, roots first, each node drawn once. */
export type MapRow = { node: DraftNode; prefix: string; edgeLabel: string | null; seeAbove: boolean }

export function mapRows(round: Round): MapRow[] {
  const ids = new Set(round.nodes.map(n => n.id))
  const edges = round.edges.filter(e => ids.has(e.from) && ids.has(e.to) && e.from !== e.to)
  const children = new Map<string, Edge[]>()
  for (const e of edges) children.set(e.from, [...(children.get(e.from) ?? []), e])
  const hasParent = new Set(edges.map(e => e.to))
  const nodeById = byId(round.nodes)
  const rows: MapRow[] = []
  const drawn = new Set<string>()

  const walk = (id: string, prefix: string, childPrefix: string, label: string | null) => {
    const node = nodeById.get(id)
    if (!node) return
    if (drawn.has(id)) {
      rows.push({ node, prefix, edgeLabel: label, seeAbove: true })
      return
    }
    drawn.add(id)
    rows.push({ node, prefix, edgeLabel: label, seeAbove: false })
    const kids = children.get(id) ?? []
    kids.forEach((e, i) => {
      const isLast = i === kids.length - 1
      walk(e.to, childPrefix + (isLast ? '└─▶ ' : '├─▶ '), childPrefix + (isLast ? '    ' : '│   '), e.label)
    })
  }

  for (const n of round.nodes) if (!hasParent.has(n.id)) walk(n.id, '', '', null)
  // Cycles leave nodes with parents but no root above them.
  for (const n of round.nodes) if (!drawn.has(n.id)) walk(n.id, '', '', null)
  return rows
}

// ---------- drafts ----------

export type LineKind = 'add' | 'remove' | 'context' | 'elided' | 'plain' | 'hunk'

/** `@@ 300`, `@@ 300 @@ label`, `@@ line 300` or `@@ -300,4 +300,6 @@`: a hunk starting at line 300 of the file. */
const HUNK = /^@@\s*(?:line\s*|L|-)?(\d+)(?:,\d+)?(?:\s*\+\d+(?:,\d+)?)?(?:\s*@@)?\s*(.*)$/i

const ELISION = /^\s*(?:(?:\/\/|#|--|\/\*)\s*)?(?:\.\.\.|…)\s*(?:\*\/\s*)?$/

export function parseLine(raw: string): { kind: LineKind; text: string; at?: number } {
  const hunk = HUNK.exec(raw)
  if (hunk) return { kind: 'hunk', text: hunk[2] ?? '', at: Number(hunk[1]) }
  if (raw.startsWith('+ ') || raw === '+') return { kind: 'add', text: raw.slice(2) }
  if (raw.startsWith('- ') || raw === '-') return { kind: 'remove', text: raw.slice(2) }
  if (raw.startsWith('… ') || raw === '…' || raw.startsWith('... ') || raw === '...') {
    return { kind: 'elided', text: raw.replace(/^(…|\.\.\.) ?/, '') }
  }
  // An elision written as code (`  ...`, `  // ...`, `  # …`): not a line of the file.
  if (raw.startsWith('  ') && ELISION.test(raw)) return { kind: 'elided', text: '' }
  if (raw.startsWith('  ')) return { kind: 'context', text: raw.slice(2) }
  return { kind: 'plain', text: raw }
}

export function draftLines(node: DraftNode): string[] {
  return node.draft.split('\n')
}

/** A line too common to place by its text alone (`}`, `return`, a blank line). */
const isCommon = (text: string) => text.trim().length < 4 || /^[\s{}()[\];,.:]*$/.test(text)

/**
 * Where each draft line goes in the file. Existing and removed lines of a changed file
 * are looked up in `fileText` (the file as it is now): at the position the `@@` header
 * or the line before implies first, else further down. An added file is numbered as
 * the new file. See `DraftNode.fileLines`.
 */
export function locateLines(node: DraftNode, fileText: string | null): (FileLine | null)[] {
  const parsed = draftLines(node).map(parseLine)
  if (node.change === 'add') {
    let n = 1
    let exact = true
    return parsed.map(({ kind }) => {
      if (kind === 'elided') exact = false
      if (kind === 'add' || kind === 'context' || kind === 'plain') return { n: n++, exact }
      return null
    })
  }
  const file = fileText === null ? null : fileText.replace(/\r\n?/g, '\n').split('\n')
  /** Where each line of the file appears, in order. */
  const places = new Map<string, number[]>()
  file?.forEach((line, i) => {
    const at = places.get(line.trim())
    if (at) at.push(i + 1)
    else places.set(line.trim(), [i + 1])
  })
  const same = (i: number, text: string) =>
    file !== null && i >= 1 && i <= file.length && file[i - 1]!.trim() === text.trim()
  const find = (text: string, from: number) => {
    if (isCommon(text)) return null
    const at = places.get(text.trim())
    if (!at) return null
    // The first at `from` or below, by halves; else the first of all.
    let lo = 0
    let hi = at.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (at[mid]! < from) lo = mid + 1
      else hi = mid
    }
    return at[lo] ?? at[0]!
  }
  let pos: number | null = null
  let searchFrom = 1
  return parsed.map(({ kind, text, at }) => {
    if (kind === 'hunk') {
      pos = at ?? null
      if (at) searchFrom = Math.max(1, at - 30)
      return null
    }
    if (kind === 'elided') {
      pos = null
      return null
    }
    if (kind === 'add') return null
    let loc: FileLine | null = null
    if (pos !== null && same(pos, text)) loc = { n: pos, exact: true }
    else {
      const found = find(text, pos ?? searchFrom)
      if (found !== null) loc = { n: found, exact: true }
      else if (pos !== null) loc = { n: pos, exact: false }
    }
    if (loc) {
      pos = loc.n + 1
      searchFrom = loc.n + 1
    }
    return loc
  })
}

/** "lines 300–302" of the file for draft lines `from`–`to`, when they are placed. */
export function fileSpan(node: DraftNode, from: number, to: number): string | null {
  const nums = (node.fileLines ?? []).slice(from - 1, to).flatMap(l => (l?.exact ? [l.n] : []))
  if (nums.length === 0) return null
  const lo = Math.min(...nums)
  const hi = Math.max(...nums)
  return lo === hi ? `line ${lo}` : `lines ${lo}–${hi}`
}

/** Existing or removed lines of a changed file that could not be found in it. */
export function unplacedLines(node: DraftNode): number {
  if (node.change === 'add' || !node.isFileRead) return 0
  const locs = node.fileLines ?? []
  return draftLines(node).filter((raw, i) => {
    const { kind, text } = parseLine(raw)
    return (kind === 'context' || kind === 'remove') && !isCommon(text) && !locs[i]?.exact
  }).length
}

/** A unified diff of two drafts as one hunk with full context, for `Code format="diff"`. */
export function unifiedDiff(before: string, after: string): string | null {
  const a = before.split('\n')
  const b = after.split('\n')
  if (before === after) return null
  const n = a.length
  const m = b.length
  if (n * m > 250_000) return null
  const lcs: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0))
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i]![j] = a[i] === b[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!)
    }
  }
  const out: string[] = []
  let i = 0
  let j = 0
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      out.push(' ' + a[i])
      i++
      j++
    } else if (lcs[i + 1]![j]! >= lcs[i]![j + 1]!) {
      out.push('-' + a[i++])
    } else {
      out.push('+' + b[j++])
    }
  }
  while (i < n) out.push('-' + a[i++])
  while (j < m) out.push('+' + b[j++])
  return `@@ -1,${n} +1,${m} @@\n${out.join('\n')}`
}

/** Where an earlier note's quoted line sits in the current draft, if it is still there. */
export function reanchor(note: Note, node: DraftNode): number | null {
  if (note.target.kind !== 'lines') return null
  const quote = note.target.quote.split('\n')[0]?.trim()
  if (!quote) return null
  const lines = draftLines(node)
  const exact = lines[note.target.from - 1]
  if (exact !== undefined && exact.trim() === quote) return note.target.from
  const found = lines.findIndex(l => l.trim() === quote)
  return found === -1 ? null : found + 1
}

export function nextNoteId(notes: Note[]): string {
  const max = notes.reduce((m, n) => Math.max(m, Number(n.id.slice(1)) || 0), 0)
  return `n${max + 1}`
}

/** `3 of 4 planned files done`: how much of the approved round is on disk. */
export function builtSummary(round: Round, built: string[]): string {
  return `${round.nodes.filter(n => built.includes(n.id)).length} of ${round.nodes.length} planned files done`
}

/** Planned files not done yet. Boards with no baseline never tracked deletions: those are left out. */
export function undoneNodes(plan: Plan, built: string[]): DraftNode[] {
  const nodes = plan.rounds[plan.rounds.length - 1]?.nodes ?? []
  return nodes.filter(n => !built.includes(n.id) && (plan.baseline !== null || n.change !== 'delete'))
}

/** The agent finished its turn with planned files still as they were. Unknown, so false, without a baseline. */
export const isPartlyDone = (plan: Plan, built: string[]) =>
  plan.phase === 'implemented' && plan.baseline !== null && undoneNodes(plan, built).length > 0
