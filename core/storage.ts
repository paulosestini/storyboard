/**
 * Storyboards on disk: one folder each (`02-deactivate-users/`) under the host's storage
 * root, which belongs to the session and is never inside the project.
 */
import type { Host } from './host'
import { EMPTY_PLAN } from './plan'
import type { Board, Plan, Saved } from './types'

/** The plan's folder, absolute; null where the session keeps no files. */
export async function planDir(host: Host, plan: Plan): Promise<string | null> {
  const root = await host.storageRoot()
  return root && `${root}/${plan.slug || `${String(plan.seq).padStart(2, '0')}-plan`}`
}

/** Writes one file of the plan's folder; a failure is shown, never thrown into the host. */
export async function save(host: Host, plan: Plan, name: string, text: string): Promise<string> {
  const dir = await planDir(host, plan)
  if (!dir) return name
  const path = `${dir}/${name}`
  try {
    await host.files.write(path, text)
  } catch (error) {
    host.notify(`Storyboard could not write ${path}: ${String(error)}`)
  }
  return path
}

export function saveState(host: Host, saved: Saved): Promise<string> {
  return save(host, saved.plan, 'plan.json', JSON.stringify(saved, null, 2))
}

/** Every storyboard saved in this session, oldest first. */
export async function loadAll(host: Host): Promise<Saved[]> {
  const root = await host.storageRoot()
  if (!root || !(await host.files.exists(root))) return []
  const all: Saved[] = []
  for (const folder of await host.files.folders(root)) {
    const path = `${root}/${folder}/plan.json`
    try {
      if (!(await host.files.exists(path))) continue
      const parsed = JSON.parse((await host.files.read(path)) ?? '') as Partial<Saved>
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

export async function boardOf(host: Host, plan: Plan): Promise<Board> {
  return {
    seq: plan.seq,
    title: plan.title || plan.request.slice(0, 40),
    phase: plan.phase,
    rounds: plan.rounds[plan.rounds.length - 1]?.n ?? 0,
    dir: (await planDir(host, plan)) ?? '',
    kind: plan.kind ?? 'plan',
  }
}
