import type {
  Answer,
  Change,
  Confidence,
  ExcerptLine,
  Filtered,
  Finding,
  Chapter,
  Clarify,
  Decision,
  Diagram,
  DraftNode,
  Edge,
  FileLine,
  Note,
  NoteResponse,
  NoteStatus,
  Plan,
  Point,
  QuickFix,
  Review,
  Round,
  Screen,
  Severity,
  Triage,
  TriageDecision,
  View,
} from '../types'
import { FINDINGS_TOOL, KIND_RULES, PRESENT_TOOL, VERIFY_TOOL } from './protocol'
import { findingWhere, nodeLabel } from './util'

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
}

export const EMPTY_VIEW: View = {
  screen: 'story',
  chapter: 0,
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
  const agreed = arr(input.agreed).map(d => ({ id: str(d.id), decision: str(d.decision) }))
  return {
    clarify: { n, title: str(input.title, 'Plan'), context: str(input.context), points },
    agreed,
  }
}

function byId<T extends { id: string }>(list: T[]): Map<string, T> {
  return new Map(list.map(x => [x.id, x]))
}

/** Merges a `present` call into the plan's rounds: a full round or a patch over the last. */
export function applyPresent(prev: Round | undefined, input: Loose): Round {
  const isPatch = str(input.mode) === 'patch' && prev !== undefined
  const nodes = arr(input.nodes).map(toNode)
  const diagrams = arr(input.diagrams).map(toDiagram)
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
    return {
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
    }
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

  return {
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
  }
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

const claudes = (node: DraftNode | undefined) => {
  if (!node) return ''
  const { fileLines: _lines, isFileRead: _read, ...rest } = node
  return JSON.stringify(rest)
}

function changedBetween(prev: Round, nodes: DraftNode[], diagrams: Diagram[]): string[] {
  const oldNodes = byId(prev.nodes)
  const oldDiagrams = byId(prev.diagrams)
  return [
    // What the mod worked out (file line numbers) is not part of what Claude changed.
    ...nodes.filter(x => claudes(oldNodes.get(x.id)) !== claudes(x)).map(x => x.id),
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

/** The code of a finding, with two lines around it; at most 24 lines. */
export function excerptOf(fileText: string, line: number, endLine: number): ExcerptLine[] {
  const all = fileText.replace(/\r\n?/g, '\n').split('\n')
  if (line < 1 || line > all.length) return []
  const from = Math.max(1, line - 2)
  const to = Math.min(all.length, Math.max(line, endLine) + 2, from + 23)
  const out: ExcerptLine[] = []
  for (let n = from; n <= to; n++) out.push({ n, text: (all[n - 1] ?? '').replace(/\t/g, '    ') })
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

/** Where a board opens: its drafts, else its findings, else its questions. */
export function homeScreen(plan: Plan): Exclude<Screen, 'list'> {
  if (plan.rounds.length > 0) return 'story'
  if (plan.review) return 'findings'
  return 'clarify'
}

const quoteOf = (f: Finding, q: { from: number; to: number }) =>
  f.excerpt.filter(l => l.n >= q.from && l.n <= q.to).map(l => `    > ${l.n}: ${l.text}`)

export function decisionsMessage(plan: Plan, triage: { [id: string]: Triage }): string {
  const r = plan.review
  if (!r) return ''
  const lines = [`## Storyboard review: decisions on "${r.title}" (round ${r.n})`, '']
  const by = (d: TriageDecision | null) => r.findings.filter(f => (triage[f.id]?.decision ?? null) === d)
  const section = (title: string, list: Finding[], extra: (f: Finding, t: Triage | undefined) => string) => {
    if (list.length === 0) return
    lines.push(`### ${title}`)
    for (const f of list) {
      const t = triage[f.id]
      const where = findingWhere(f, '-')
      lines.push(`- **${f.id}** ${f.title} (${where})${f.isPromoted ? ' _(promoted from filtered by the user)_' : ''}${extra(f, t)}`)
      if (t?.quote) lines.push(`  about lines ${t.quote.from}-${t.quote.to}:`, ...quoteOf(f, t.quote))
      if (t?.text.trim()) lines.push(`  the user says: ${t.text.trim()}`)
    }
    lines.push('')
  }
  section('Fix', by('fix'), (f, t) => {
    const choice = t?.choice ?? recommendedOption(f)
    if (choice) return `: fix with **${choice}**${t?.choice ? '' : ' (your recommendation)'}`
    return f.recommendation ? `: fix as you recommended (${f.recommendation})` : ': fix (no option chosen: pick the best fix)'
  })
  section('Discuss first', by('discuss'), () => ': the user wants to talk about it before deciding')
  section('Not a bug', by('dismiss'), () => ': dismissed')
  section('Later', [...by('later'), ...by(null)], (_f, t) => (t?.decision ? ': not now' : ': left undecided, treat as later'))
  const fix = by('fix').length
  if (by('discuss').length > 0) {
    lines.push(
      `Answer the findings to discuss: call \`${FINDINGS_TOOL}\` again with your answers in \`replies\` and, in \`findings\`, only those you changed (usually \`[]\`). Do not draft fixes yet.`,
    )
  } else if (fix > 0) {
    lines.push(
      `Draft the fixes now: call \`${PRESENT_TOOL}\` (mode "full") with a node per file to change, each listing the finding ids it \`fixes\`, and \`quickFixes\` for one-line fixes. Cover every finding marked Fix, and nothing else. Do not change code yet.`,
    )
  }
  return lines.join('\n')
}

// ---------- the story ----------

/** The chapters shown: a synthetic opener (what changed, or what was agreed), then Claude's. */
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
    opener.push({ id: '_changes', title: `What changed in round ${round.n}`, narrative: lines.join('\n'), focus: round.changedIds })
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

const ELISION = /^\s*(\/\/|#|--|\/\*)?\s*(\.\.\.|…)\s*(\*\/)?\s*$/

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
  const same = (i: number, text: string) => file !== null && i >= 1 && i <= file.length && file[i - 1]!.trim() === text.trim()
  const find = (text: string, from: number) => {
    if (file === null || isCommon(text)) return null
    for (let i = Math.max(1, from); i <= file.length; i++) if (same(i, text)) return i
    for (let i = 1; i < from && i <= file.length; i++) if (same(i, text)) return i
    return null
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

// ---------- diagrams ----------

/**
 * Longest-path layering: each node one layer below the deepest node pointing at it.
 * Loops are broken first: a depth-first search from the sources (then in the given
 * order) treats an edge back to a node still on its path as pointing the other way,
 * so a cycle lays out top to bottom and its closing arrow is drawn pointing up.
 */
export function layers(d: Diagram): string[][] {
  const ids = d.nodes.map(n => n.id)
  const known = new Set(ids)
  const edges = d.edges.filter(e => known.has(e.from) && known.has(e.to) && e.from !== e.to)
  const out = new Map<string, string[]>(ids.map(id => [id, []]))
  const indegree = new Map<string, number>(ids.map(id => [id, 0]))
  for (const e of edges) {
    out.get(e.from)!.push(e.to)
    indegree.set(e.to, indegree.get(e.to)! + 1)
  }
  const state = new Map<string, 'open' | 'done'>()
  const forward: [string, string][] = []
  const visit = (id: string) => {
    state.set(id, 'open')
    for (const to of out.get(id)!) {
      const s = state.get(to)
      if (s === 'open') forward.push([to, id])
      else {
        forward.push([id, to])
        if (s === undefined) visit(to)
      }
    }
    state.set(id, 'done')
  }
  for (const id of [...ids.filter(id => indegree.get(id) === 0), ...ids]) if (!state.has(id)) visit(id)
  // Longest path over the now acyclic edges, in topological order.
  const preds = new Map<string, string[]>(ids.map(id => [id, []]))
  for (const [a, b] of forward) preds.get(b)!.push(a)
  const depth = new Map<string, number>()
  const depthOf = (id: string): number => {
    const known = depth.get(id)
    if (known !== undefined) return known
    depth.set(id, 0)
    const k = Math.max(0, ...preds.get(id)!.map(p => depthOf(p) + 1))
    depth.set(id, k)
    return k
  }
  const rows: string[][] = []
  for (const id of ids) (rows[depthOf(id)] ??= []).push(id)
  return rows.filter(l => l && l.length > 0)
}

// ---------- what goes back to Claude ----------

export function answersMessage(plan: Plan, answers: { [id: string]: Answer }): string {
  const c = plan.clarify
  if (!c) return ''
  const lines = [`## Storyboard: answers to clarification round ${c.n} ("${c.title}")`, '']
  for (const p of c.points) {
    const a = answers[p.id]
    const parts: string[] = []
    if (a?.choice) parts.push(`chose **${a.choice}**`)
    if (a?.text.trim()) parts.push(`says: ${a.text.trim()}`)
    lines.push(`- **${p.id} ${p.topic}**: ${parts.length > 0 ? parts.join('; ') : '_no answer: go with your recommendation, or ask again if it matters_'}`)
  }
  const next =
    plan.kind === 'review' && !plan.review
      ? `Review what the answers settle (follow the review protocol), then call \`${FINDINGS_TOOL}\` with the findings.`
      : `If anything important is still open, call \`mcp__storyboard__clarify\` again with the settled points in \`agreed\`. Otherwise call \`mcp__storyboard__present\` (mode "full") with the drafts.`
  lines.push('', next)
  return lines.join('\n')
}

export function feedbackMessage(plan: Plan, round: Round, notes: Note[], visited: string[]): string {
  const lines = [`## Storyboard feedback on round ${round.n} ("${round.title}")`, '', ...notesMarkdown(round, notes)]
  if (notes.length === 0) lines.push('_No notes this round._', '')
  const unseen = round.nodes.filter(n => !visited.includes(n.id)).map(n => n.path)
  if (unseen.length > 0) lines.push(`The user has not opened: ${unseen.join(', ')}.`, '')
  const kinds = [...new Set(notes.map(n => n.kind))]
  if (kinds.length > 0) {
    lines.push('What each kind of note expects:', ...kinds.map(k => `- ${k}: ${KIND_RULES[k]}`), '')
  }
  lines.push(
    'Reply with `mcp__storyboard__present` (mode "patch", with a `noteResponses` entry per note id and a `changes` summary), or call `mcp__storyboard__clarify` first if something needs discussing. Do not implement yet.',
  )
  return lines.join('\n')
}

/** The notes, grouped per file, per diagram, then on the whole plan: each section ends with a blank line. */
export function notesMarkdown(round: Round, notes: Note[]): string[] {
  const lines: string[] = []
  const fileNotes = new Map<string, Note[]>()
  const diagramNotes = new Map<string, Note[]>()
  const general: Note[] = []
  for (const note of notes) {
    const t = note.target
    if (t.kind === 'lines' || t.kind === 'node') fileNotes.set(t.node, [...(fileNotes.get(t.node) ?? []), note])
    else if (t.kind === 'diagram') diagramNotes.set(t.diagram, [...(diagramNotes.get(t.diagram) ?? []), note])
    else general.push(note)
  }
  for (const [nodeId, list] of fileNotes) {
    const node = round.nodes.find(n => n.id === nodeId)
    lines.push(`### ${node?.path ?? nodeId} (node \`${nodeId}\`)`)
    for (const note of list) {
      const t = note.target
      if (t.kind === 'lines') {
        const span = node ? fileSpan(node, t.from, t.to) : null
        const where = `${t.from === t.to ? `L${t.from}` : `L${t.from}-${t.to}`}${span ? ` (${span} of the file)` : ''}`
        lines.push(`- [${note.id}] ${note.kind} on ${where}:`, ...t.quote.split('\n').map(q => `    > ${q}`), `  ${note.text || '(no text)'}`)
      } else {
        lines.push(`- [${note.id}] ${note.kind} on the whole file: ${note.text || '(no text)'}`)
      }
    }
    lines.push('')
  }
  for (const [diagramId, list] of diagramNotes) {
    const d = round.diagrams.find(x => x.id === diagramId)
    lines.push(`### Diagram "${d?.title ?? diagramId}" (\`${diagramId}\`)`)
    for (const note of list) {
      const t = note.target
      if (t.kind === 'diagram') lines.push(`- [${note.id}] ${note.kind} on ${t.label}: ${note.text || '(no text)'}`)
    }
    lines.push('')
  }
  if (general.length > 0) {
    lines.push('### The plan as a whole')
    for (const note of general) lines.push(`- [${note.id}] ${note.kind}: ${note.text}`)
    lines.push('')
  }
  return lines
}

/**
 * Notes that go with an approval: no new round, Claude applies them while implementing.
 * Also appended to approved-plan.md, so the file alone is the whole plan.
 */
export function approvalNotes(round: Round, notes: Note[]): string {
  if (notes.length === 0) return ''
  return [
    '',
    '## Last notes from the user',
    '',
    'Approved with these notes: apply them as you implement, with no new round. Make each change asked for (or say why not), answer each question in your reply, take comments into account, and write out in full what elaborate notes point at.',
    '',
    ...notesMarkdown(round, notes),
  ]
    .join('\n')
    .trimEnd()
}

/** The plan as one file: what Claude implements once approved, or (`isApproved` false) picks up on resume. */
export function approvedPlanMarkdown(plan: Plan, round: Round, triage?: { [id: string]: Triage }, isApproved = true): string {
  const head = isApproved
    ? [`# Approved plan: ${round.title}`, '', `Approved after ${round.n} round(s).`]
    : [`# Plan under review: ${round.title}`, '', `Round ${round.n}, not approved yet: notes the user sent are in feedback-N.md.`]
  const lines = [...head, '', '## Summary', '', round.summary, '']
  if (plan.decisions.length > 0) {
    lines.push('## Decisions', '', ...plan.decisions.map(d => `- **${d.id}** ${d.decision}`), '')
  }
  if (plan.review) {
    const r = plan.review
    lines.push('## Findings to fix', '', `Review of ${r.scope || 'the code'}.`, '')
    for (const f of r.findings) {
      const t = triage?.[f.id]
      if (t?.decision !== 'fix') continue
      const choice = t.choice ?? recommendedOption(f)
      lines.push(`- **${f.id}** [${f.severity}] ${f.title} (${findingWhere(f, '-')})${choice ? `: ${choice}` : ''}${t.text.trim() ? `. The user: ${t.text.trim()}` : ''}`)
    }
    lines.push('')
    if ((round.quickFixes ?? []).length > 0) {
      lines.push('## Quick fixes', '', ...round.quickFixes.map(q => `- **${q.finding}** ${q.path}: ${q.description}`), '')
    }
  }
  lines.push('## Story', '')
  for (const c of round.story) lines.push(`### ${c.title}`, '', c.narrative, '')
  lines.push('## File changes', '')
  for (const row of mapRows(round)) {
    if (row.seeAbove) continue
    const n = row.node
    lines.push(`### ${n.path} (${n.change})`, '', n.title, '')
    if ((n.fixes ?? []).length > 0) lines.push(`Fixes: ${n.fixes.join(', ')}`, '')
    if (n.summary) lines.push(n.summary, '')
    const because = round.edges.filter(e => e.to === n.id).map(e => `${labelOf(round, e.from)}${e.label ? `: ${e.label}` : ''}`)
    if (because.length > 0) lines.push(`Changes because of: ${because.join('; ')}`, '')
    if (n.keyDecisions.length > 0) lines.push('Key decisions:', ...n.keyDecisions.map(k => `- ${k}`), '')
    if (n.risks.length > 0) lines.push('Risks:', ...n.risks.map(k => `- ${k}`), '')
    lines.push('```' + (n.language ?? ''), n.draft, '```', '')
  }
  for (const d of round.diagrams) {
    lines.push(`## Diagram: ${d.title}`, '')
    if (d.caption) lines.push(d.caption, '')
    lines.push(...d.edges.map(e => `- ${nodeLabel(d, e.from)} → ${nodeLabel(d, e.to)}${e.label ? ` (${e.label})` : ''}`), '')
  }
  return lines.join('\n')
}

export function nextNoteId(notes: Note[]): string {
  const max = notes.reduce((m, n) => Math.max(m, Number(n.id.slice(1)) || 0), 0)
  return `n${max + 1}`
}

/** What Claude is told once a review's fixes are approved. */
export function verifyInstruction(plan: Plan, triage: { [id: string]: Triage }): string {
  const ids = (plan.review?.findings ?? []).filter(f => triage[f.id]?.decision === 'fix').map(f => f.id)
  if (ids.length === 0) return ''
  return ` When the code is written, check each fixed finding (${ids.join(', ')}) against it and call \`${VERIFY_TOOL}\` with a result per finding (load it with ToolSearch \`select:${VERIFY_TOOL}\` if needed).`
}

/** `3 of 4 planned files written`: how much of the approved round Claude has edited. */
export function builtSummary(round: Round, built: string[]): string {
  return `${round.nodes.filter(n => built.includes(n.id)).length} of ${round.nodes.length} planned files written`
}
