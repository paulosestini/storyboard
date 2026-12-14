import type { EngineInterface } from 'claude-code'

import type { Board, Plan, Saved } from '../types'
import { EMPTY_PLAN } from './plan'

/**
 * Storyboards live with the session, not in the project: in the folder Claude Code
 * keeps beside the session's transcript (`~/.claude/projects/<project>/<session id>/`,
 * where `tool-results/` and `subagents/` also go), under `storyboard/`. Nothing is
 * written into the project, so there is nothing to add to its .gitignore.
 */
let rootCache: { sessionId: string; root: string | null } | null = null

export async function sessionRoot($: EngineInterface): Promise<string | null> {
  const sessionId = await $.session.id()
  if (rootCache?.sessionId === sessionId) return rootCache.root
  const { transcriptPath, scratchpadDir } = await $.session.info()
  const root = transcriptPath
    ? `${transcriptPath.replace(/\.jsonl$/, '')}/storyboard`
    : scratchpadDir
      ? `${scratchpadDir}/storyboard`
      : null
  rootCache = { sessionId, root }
  return root
}

/** The plan's folder, absolute; null where the session keeps no files. */
export async function planDir($: EngineInterface, plan: Plan): Promise<string | null> {
  const root = await sessionRoot($)
  return root && `${root}/${plan.slug || `${String(plan.seq).padStart(2, '0')}-plan`}`
}

/** Writes one file of the plan's folder; a failure is shown, never thrown into a hook. */
export async function save($: EngineInterface, plan: Plan, name: string, text: string): Promise<string> {
  const dir = await planDir($, plan)
  if (!dir) return name
  const path = `${dir}/${name}`
  try {
    await $.fs.write(path, text)
  } catch (error) {
    $.ui.toast(`Storyboard could not write ${path}: ${String(error)}`)
  }
  return path
}

export function saveState($: EngineInterface, saved: Saved): Promise<string> {
  return save($, saved.plan, 'plan.json', JSON.stringify(saved, null, 2))
}

/** Every storyboard saved in this session, oldest first. */
export async function loadAll($: EngineInterface): Promise<Saved[]> {
  const root = await sessionRoot($)
  if (!root || !(await $.fs.exists(root))) return []
  const all: Saved[] = []
  for (const entry of await $.fs.list(root)) {
    if (entry.kind !== 'dir') continue
    const path = `${root}/${entry.name}/plan.json`
    try {
      if (!(await $.fs.exists(path))) continue
      const text = await $.fs.read(path)
      const parsed = JSON.parse(typeof text === 'string' ? text : '') as Partial<Saved>
      if (!parsed.plan) continue
      // Boards saved before a field existed get its default.
      all.push({
        plan: { ...EMPTY_PLAN, ...parsed.plan, isWaiting: false },
        notes: parsed.notes ?? [],
        answers: parsed.answers ?? {},
        built: parsed.built ?? [],
        triage: parsed.triage ?? {},
      })
    } catch {
      // A plan.json that cannot be read is left out of the list.
    }
  }
  return all.sort((a, b) => a.plan.seq - b.plan.seq)
}

export async function boardOf($: EngineInterface, plan: Plan): Promise<Board> {
  return {
    seq: plan.seq,
    title: plan.title || plan.request.slice(0, 40),
    phase: plan.phase,
    rounds: plan.rounds[plan.rounds.length - 1]?.n ?? 0,
    dir: (await planDir($, plan)) ?? '',
    kind: plan.kind ?? 'plan',
  }
}
