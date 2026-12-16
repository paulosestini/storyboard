/** What happens when the agent calls one of the tools: from its raw input to the reply it gets. */
import type { ToolName } from './agent'
import { ensureIds, lastRound, persistNow, withExcerpts, withFileLines } from './board'
import type { Host } from './host'
import { cleanInput, InputError } from './input'
import {
  applyPresent,
  boardSlug,
  rewrittenFindings,
  toClarify,
  toReview,
  uncoveredFindings,
  unplacedLines,
} from './plan'
import { save } from './storage'
import type { Plan, Round, Verdict } from './types'
import { isApprovedPhase, isFinished } from './util'

/** Rounds kept in session state; every round is also on disk. */
const ROUNDS_KEPT = 4

export type ToolInput = Record<string, unknown>
/** `deny`: the call is refused, and why. */
export type ToolReply = { result: string } | { deny: string }

/** A tool's result: what is shown to the user, its warnings, and the instruction to end the turn. */
async function shown(host: Host, title: string, what: string, warnings: string[], next: string): Promise<ToolReply> {
  const { isVisible } = await host.open(title)
  return {
    result: [
      what,
      warnings.length ? `Warnings: ${warnings.join('; ')}.` : '',
      isVisible ? '' : `The pane is waiting for room: tell the user to run ${host.agent.command} to open it.`,
      `End your turn now: ${next}`,
    ]
      .filter(Boolean)
      .join(' '),
  }
}

async function clarify(host: Host, input: ToolInput): Promise<ToolReply> {
  const { state } = host
  const plan = await state.plan.get()
  const n = plan.clarifyRounds + 1
  const { clarify, agreed } = toClarify(input, n)
  if (clarify.points.length === 0 && agreed.length === 0) return { deny: 'clarify needs at least one point.' }
  const decisions = [...plan.decisions.filter(d => !agreed.some(a => a.id === d.id)), ...agreed]
  const ids = await ensureIds(host, plan)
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
  await state.plan.update(() => next)
  await state.answers.update(() => ({}))
  await host.changed({ kind: 'questions' })
  await save(host, next, `clarify-${n}.json`, JSON.stringify(clarify, null, 2))
  await persistNow(host)
  host.status(null)
  return shown(
    host,
    next.title,
    `The Storyboard pane shows clarification round ${n} (${clarify.points.length} point(s)${decisions.length ? `, ${decisions.length} agreed decision(s)` : ''}) to the user.`,
    [],
    'their answers arrive as the next message.',
  )
}

async function findings(host: Host, input: ToolInput): Promise<ToolReply> {
  const { state, agent } = host
  const plan = await state.plan.get()
  if (plan.rounds.length > 0 || isFinished(plan.phase)) {
    return {
      deny: `The fixes are already drafted: revise them with present (mode "patch"), or start a new review with the user (${host.agent.command} review).`,
    }
  }
  const review = await withExcerpts(host, toReview(input, plan.review))
  if (review.findings.length === 0 && review.filtered.length === 0) {
    return {
      deny: 'findings needs at least one finding (or filtered candidate). If the review found nothing, tell the user in your reply instead.',
    }
  }
  const warnings: string[] = []
  for (const f of review.findings) {
    if (!f.isFileRead)
      warnings.push(
        `${f.path || '(no path)'} (finding ${f.id}) could not be read: give paths relative to the project root, of files you may read`,
      )
    else if (f.line > 0 && f.excerpt.length === 0)
      warnings.push(`finding ${f.id}: line ${f.line} is past the end of ${f.path}`)
  }
  const ids = await ensureIds(host, plan)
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
  await state.plan.update(() => next)
  const rewritten = rewrittenFindings(plan.review, review)
  const before = await state.triage.get()
  const undone = review.findings.filter(f => {
    const decision = before[f.id]?.decision
    return rewritten.has(f.id) && decision && decision !== 'discuss'
  })
  await state.triage.update(all => {
    const out = { ...all }
    for (const f of review.findings) {
      const t = out[f.id]
      if (!t) continue
      const isRewritten = rewritten.has(f.id)
      // A discussed finding is decided again, now with the agent's answer.
      if (t.decision === 'discuss' && f.reply) {
        out[f.id] = { ...t, decision: null, quote: isRewritten ? null : t.quote }
      }
      // What the user decided and said was about the finding as it was.
      else if (isRewritten) delete out[f.id]
    }
    return out
  })
  if (undone.length > 0) {
    host.notify(`${agent.name} changed ${undone.map(f => f.id).join(', ')}: your decision there was cleared.`)
  }
  await state.agents.update(() => [])
  const firstReply = review.findings.find(
    f => f.reply && (plan.review?.findings.find(o => o.id === f.id)?.reply ?? null) !== f.reply,
  )
  await host.changed({ kind: 'findings', open: firstReply?.id ?? null })
  await save(host, next, `findings-${review.n}.json`, JSON.stringify(review, null, 2))
  await persistNow(host)
  host.status(null)
  return shown(
    host,
    next.title,
    `The Storyboard pane shows ${review.findings.length} finding(s) and ${review.filtered.length} filtered candidate(s) to the user (round ${review.n}).`,
    warnings,
    'the user decides on each finding, and the decisions arrive as the next message.',
  )
}

async function verify(host: Host, input: ToolInput): Promise<ToolReply> {
  const { state } = host
  const plan = await state.plan.get()
  if (!plan.review || !isApprovedPhase(plan.phase))
    return { deny: 'verify is for a review whose fixes were approved and implemented.' }
  const results: Verdict[] = (Array.isArray(input.results) ? input.results : [])
    .filter((x): x is Record<string, unknown> => typeof x === 'object' && x !== null)
    .map((x): Verdict => ({
      id: String(x.id ?? ''),
      status: x.status === 'open' ? 'open' : 'resolved',
      note: typeof x.note === 'string' ? x.note : '',
    }))
    .filter(v => v.id !== '')
  if (results.length === 0) return { deny: 'verify needs a result per fixed finding.' }
  const verdicts = [...plan.verdicts.filter(v => !results.some(r => r.id === v.id)), ...results]
  await state.plan.update(p => ({ ...p, verdicts }))
  await persistNow(host)
  const open = results.filter(r => r.status === 'open')
  host.notify(
    open.length
      ? `Review: ${open.length} finding(s) still open`
      : `Review: all ${results.length} checked finding(s) resolved`,
  )
  return {
    result: `Recorded ${results.length} result(s) in the Storyboard pane${open.length ? `; ${open.length} still open: tell the user what is left` : ''}.`,
  }
}

/** What in a round the user could not see or follow, for the agent to correct in a patch. */
async function roundWarnings(host: Host, plan: Plan, round: Round): Promise<string[]> {
  const ids = new Set([...round.nodes.map(n => n.id), ...round.diagrams.map(d => d.id)])
  const warnings: string[] = []
  for (const edge of round.edges) {
    if (!ids.has(edge.from) || !ids.has(edge.to)) warnings.push(`edge ${edge.from} → ${edge.to} names an unknown node`)
  }
  for (const c of round.story) {
    for (const f of c.focus) if (!ids.has(f)) warnings.push(`chapter "${c.id}" focuses unknown id "${f}"`)
  }
  // The user sees where each change goes in the file: say which drafts could not be placed.
  for (const node of round.nodes) {
    if (node.change === 'add') continue
    if (node.isFileRead === false) {
      warnings.push(
        `${node.path} (node "${node.id}") could not be read: give paths relative to the project root, of files you may read, and mark new files change "add"`,
      )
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
    const uncovered = uncoveredFindings(plan, round, await host.state.triage.get())
    if (uncovered.length > 0) {
      warnings.push(
        `the user chose to fix ${uncovered.map(f => f.id).join(', ')}, but no node lists it in \`fixes\` and no quick fix names it: cover it in a patch`,
      )
    }
  }
  return warnings
}

async function present(host: Host, input: ToolInput): Promise<ToolReply> {
  const { state } = host
  const plan = await state.plan.get()
  const merged = applyPresent(lastRound(plan), input)
  const round: Round = { ...merged, nodes: await Promise.all(merged.nodes.map(n => withFileLines(host, n))) }
  if (round.nodes.length === 0 && round.diagrams.length === 0) {
    return { deny: 'present needs at least one node (file draft) or diagram.' }
  }
  const warnings = await roundWarnings(host, plan, round)
  const ids = await ensureIds(host, plan)
  const next: Plan = {
    ...plan,
    ...ids,
    slug: plan.slug || boardSlug(ids.seq, round.title),
    title: round.title,
    phase: 'review',
    isWaiting: false,
    rounds: [...plan.rounds, round].slice(-ROUNDS_KEPT),
  }
  await state.plan.update(() => next)
  await state.visited.update(() => [])
  await host.changed({ kind: 'drafts' })
  await save(host, next, `round-${round.n}.json`, JSON.stringify(round, null, 2))
  await persistNow(host)
  host.status(null)
  return shown(
    host,
    next.title,
    `Round ${round.n} is shown to the user in the Storyboard pane: ${round.nodes.length} draft(s), ${round.diagrams.length} diagram(s), ${round.story.length} chapter(s)${round.n > 1 ? `, ${round.changedIds.length} changed item(s)` : ''}.`,
    warnings,
    'the user reviews it, and their feedback or approval arrives as the next message.',
  )
}

const HANDLERS: Record<ToolName, (host: Host, input: ToolInput) => Promise<ToolReply>> = {
  clarify,
  present,
  findings,
  verify,
}

/** What a call that failed could not do. */
const FAILED: Record<ToolName, string> = {
  clarify: 'show these points',
  present: 'show this round',
  findings: 'show these findings',
  verify: 'record these results',
}

export const failedCall = (name: ToolName): ToolReply => ({
  deny: `Storyboard could not ${FAILED[name]}. Check the input against the schema and try again.`,
})

export async function callTool(host: Host, name: ToolName, input: ToolInput): Promise<ToolReply> {
  try {
    return await HANDLERS[name](host, cleanInput(input))
  } catch (error) {
    return error instanceof InputError ? { deny: error.message } : failedCall(name)
  }
}
