/** What goes to the agent as its next message, and the approved plan as a file. */
import type { AgentProfile } from './agent'
import { fileSpan, labelOf, mapRows, recommendedOption } from './plan'
import { KIND_RULES } from './protocol'
import type { Answer, Finding, Note, Plan, Round, Triage, TriageDecision } from './types'
import { findingWhere, nodeLabel } from './util'

/** The agent's prose as a quote, so nothing in it passes for a section of the file it goes in. */
const prose = (text: string): string[] => (text ? text.split('\n').map(l => `> ${l}`.trimEnd()) : [''])

/** Code in a fence longer than any run of backticks in it, so it cannot close the block. */
function fenced(language: string | null, code: string): string[] {
  const longest = Math.max(0, ...(code.match(/`+/g) ?? []).map(run => run.length))
  const fence = '`'.repeat(Math.max(3, longest + 1))
  return [fence + (language && /^[\w+#.-]+$/.test(language) ? language : ''), code, fence]
}

const quoteOf = (f: Finding, q: { from: number; to: number }) =>
  f.excerpt.filter(l => l.n >= q.from && l.n <= q.to).map(l => `    > ${l.n}: ${l.text}`)

export function decisionsMessage(agent: AgentProfile, plan: Plan, triage: { [id: string]: Triage }): string {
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
      lines.push(
        `- **${f.id}** ${f.title} (${where})${f.isPromoted ? ' _(promoted from filtered by the user)_' : ''}${extra(f, t)}`,
      )
      if (t?.quote) lines.push(`  about lines ${t.quote.from}-${t.quote.to}:`, ...quoteOf(f, t.quote))
      if (t?.text.trim()) lines.push(`  the user says: ${t.text.trim()}`)
    }
    lines.push('')
  }
  section('Fix', by('fix'), (f, t) => {
    const choice = t?.choice ?? recommendedOption(f)
    if (choice) return `: fix with **${choice}**${t?.choice ? '' : ' (your recommendation)'}`
    return f.recommendation
      ? `: fix as you recommended (${f.recommendation})`
      : ': fix (no option chosen: pick the best fix)'
  })
  section('Discuss first', by('discuss'), () => ': the user wants to talk about it before deciding')
  section('Not a bug', by('dismiss'), () => ': dismissed')
  section('Later', [...by('later'), ...by(null)], (_f, t) =>
    t?.decision ? ': not now' : ': left undecided, treat as later',
  )
  const fix = by('fix').length
  if (by('discuss').length > 0) {
    lines.push(
      `Answer the findings to discuss: call \`${agent.tool('findings')}\` again with your answers in \`replies\` and, in \`findings\`, only those you changed (usually \`[]\`). Do not draft fixes yet.`,
    )
  } else if (fix > 0) {
    lines.push(
      `Draft the fixes now: call \`${agent.tool('present')}\` (mode "full") with a node per file to change, each listing the finding ids it \`fixes\`, and \`quickFixes\` for one-line fixes. Cover every finding marked Fix, and nothing else. Do not change code yet.`,
    )
  }
  return lines.join('\n')
}

export function answersMessage(agent: AgentProfile, plan: Plan, answers: { [id: string]: Answer }): string {
  const c = plan.clarify
  if (!c) return ''
  const lines = [`## Storyboard: answers to clarification round ${c.n} ("${c.title}")`, '']
  for (const p of c.points) {
    const a = answers[p.id]
    const parts: string[] = []
    if (a?.choice) parts.push(`chose **${a.choice}**`)
    if (a?.text.trim()) parts.push(`says: ${a.text.trim()}`)
    lines.push(
      `- **${p.id} ${p.topic}**: ${parts.length > 0 ? parts.join('; ') : '_no answer: go with your recommendation, or ask again if it matters_'}`,
    )
  }
  const next =
    plan.kind === 'review' && !plan.review
      ? `Review what the answers settle (follow the review protocol), then call \`${agent.tool('findings')}\` with the findings.`
      : `If anything important is still open, call \`${agent.tool('clarify')}\` again with the settled points in \`agreed\`. Otherwise call \`${agent.tool('present')}\` (mode "full") with the drafts.`
  lines.push('', next)
  return lines.join('\n')
}

export function feedbackMessage(agent: AgentProfile, round: Round, notes: Note[], visited: string[]): string {
  const lines = [`## Storyboard feedback on round ${round.n} ("${round.title}")`, '', ...notesMarkdown(round, notes)]
  if (notes.length === 0) lines.push('_No notes this round._', '')
  const unseen = round.nodes.filter(n => !visited.includes(n.id)).map(n => n.path)
  if (unseen.length > 0) lines.push(`The user has not opened: ${unseen.join(', ')}.`, '')
  const kinds = [...new Set(notes.map(n => n.kind))]
  if (kinds.length > 0) {
    lines.push('What each kind of note expects:', ...kinds.map(k => `- ${k}: ${KIND_RULES[k]}`), '')
  }
  lines.push(
    `Reply with \`${agent.tool('present')}\` (mode "patch", with a \`noteResponses\` entry per note id and a \`changes\` summary), or call \`${agent.tool('clarify')}\` first if something needs discussing. Do not implement yet.`,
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
        lines.push(
          `- [${note.id}] ${note.kind} on ${where}:`,
          ...t.quote.split('\n').map(q => `    > ${q}`),
          `  ${note.text || '(no text)'}`,
        )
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
 * Notes that go with an approval: no new round, the agent applies them while implementing.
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

/** The plan as one file: what the agent implements once approved, or (`isApproved` false) picks up on resume. */
export function approvedPlanMarkdown(
  plan: Plan,
  round: Round,
  triage?: { [id: string]: Triage },
  isApproved = true,
): string {
  const head = isApproved
    ? [`# Approved plan: ${round.title}`, '', `Approved after ${round.n} round(s).`]
    : [
        `# Plan under review: ${round.title}`,
        '',
        `Round ${round.n}, not approved yet: notes the user sent are in feedback-N.md.`,
      ]
  const lines = [...head, '', '## Summary', '', ...prose(round.summary), '']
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
      lines.push(
        `- **${f.id}** [${f.severity}] ${f.title} (${findingWhere(f, '-')})${choice ? `: ${choice}` : ''}${t.text.trim() ? `. The user: ${t.text.trim()}` : ''}`,
      )
    }
    lines.push('')
    if ((round.quickFixes ?? []).length > 0) {
      lines.push(
        '## Quick fixes',
        '',
        ...round.quickFixes.map(q => `- **${q.finding}** ${q.path}: ${q.description}`),
        '',
      )
    }
  }
  lines.push('## Story', '')
  for (const c of round.story) lines.push(`### ${c.title}`, '', ...prose(c.narrative), '')
  lines.push('## File changes', '')
  for (const row of mapRows(round)) {
    if (row.seeAbove) continue
    const n = row.node
    lines.push(`### ${n.path} (${n.change})`, '', n.title, '')
    if ((n.fixes ?? []).length > 0) lines.push(`Fixes: ${n.fixes.join(', ')}`, '')
    if (n.summary) lines.push(...prose(n.summary), '')
    const because = round.edges
      .filter(e => e.to === n.id)
      .map(e => `${labelOf(round, e.from)}${e.label ? `: ${e.label}` : ''}`)
    if (because.length > 0) lines.push(`Changes because of: ${because.join('; ')}`, '')
    if (n.keyDecisions.length > 0) lines.push('Key decisions:', ...n.keyDecisions.map(k => `- ${k}`), '')
    if (n.risks.length > 0) lines.push('Risks:', ...n.risks.map(k => `- ${k}`), '')
    lines.push(...fenced(n.language, n.draft), '')
  }
  for (const d of round.diagrams) {
    lines.push(`## Diagram: ${d.title}`, '')
    if (d.caption) lines.push(d.caption, '')
    lines.push(
      ...d.edges.map(e => `- ${nodeLabel(d, e.from)} → ${nodeLabel(d, e.to)}${e.label ? ` (${e.label})` : ''}`),
      '',
    )
  }
  return lines.join('\n')
}

/** What the agent is told once a review's fixes are approved. */
export function verifyInstruction(agent: AgentProfile, plan: Plan, triage: { [id: string]: Triage }): string {
  const ids = (plan.review?.findings ?? []).filter(f => triage[f.id]?.decision === 'fix').map(f => f.id)
  if (ids.length === 0) return ''
  const verify = agent.tool('verify')
  const load = agent.loadTool ? ` (${agent.loadTool(verify)})` : ''
  return ` When the code is written, check each fixed finding (${ids.join(', ')}) against it and call \`${verify}\` with a result per finding${load}.`
}

/** The go-ahead. `path`: where the merged plan was saved; `notes`: the last notes, as `approvalNotes` wrote them. */
export function approvalMessage(
  agent: AgentProfile,
  plan: Plan,
  round: Round,
  triage: { [id: string]: Triage },
  path: string,
  notes: string,
): string {
  // The drafts are in the conversation already: the file is for when they are not.
  return `## Storyboard: plan approved\n\nThe user approved round ${round.n} of "${round.title}": your drafts as last sent in this conversation, with your patches applied. Implement them now: fill in every TODO(draft) placeholder as agreed, and keep to the decisions. Tell the user if something in the plan turns out not to work. The merged plan is also in \`${path}\`; read it only if the rounds are no longer in your context.${verifyInstruction(agent, plan, triage)}${notes ? `\n${notes}` : ''}`
}
