/** How much of an approved plan is on disk: its files now, against what they were when it was approved. */
import { lastRound, persistSoon, type Runtime } from './board'
import type { Host } from './host'
import { undoneNodes } from './plan'
import type { Baseline, Change, DraftNode, Plan, Round } from './types'
import { contentHash, isApprovedPhase } from './util'

/** A file's fingerprint; null: not there, undefined: could not be told. */
type Print = string | null | undefined

/** How long a check waits for the one before it, in ms: one that got stuck must not hold up the agent's every command. */
const LONGEST_WAIT = 3000

/** Each planned file's fingerprint under `root`, by node id. */
async function fingerprints(host: Host, round: Round, root: string): Promise<Map<string, Print>> {
  return new Map(
    await Promise.all(round.nodes.map(async n => [n.id, await host.files.fingerprint(n.path, root)] as const)),
  )
}

function isDone(change: Change, before: Print, now: Print, wasDone: boolean): boolean {
  if (now === undefined) return wasDone
  if (change === 'delete') return now === null
  return before === undefined ? wasDone : now !== null && now !== before
}

const draftHash = (n: DraftNode) => contentHash([n.change, n.path, n.draft].join('\n'))

/**
 * What an approval of `round` measures from, and the files already done. A file done under an
 * earlier approval, its draft the same since, stays done and keeps what it was measured from.
 */
export async function startingPoint(host: Host, plan: Plan, round: Round) {
  const approvedRoot = await host.projectRoot()
  const now = await fingerprints(host, round, approvedRoot)
  const wasBuilt = await host.state.built.get()
  const baseline: Baseline = {}
  const approvedDrafts: Plan['approvedDrafts'] = {}
  const built: string[] = []
  for (const n of round.nodes) {
    const hash = draftHash(n)
    const isKept = plan.approvedRoot === approvedRoot && wasBuilt.includes(n.id) && plan.approvedDrafts[n.id] === hash
    const print = isKept ? plan.baseline?.[n.id] : now.get(n.id)
    if (print !== undefined) baseline[n.id] = print
    if (isKept) built.push(n.id)
    approvedDrafts[n.id] = hash
  }
  return { baseline, approvedRoot, approvedDrafts, built }
}

/** Resolves once `check` is over, done or failed, or has taken too long. */
const settled = (host: Host, check: Promise<void>) =>
  new Promise<void>(resolve => {
    const timer = host.after(LONGEST_WAIT, resolve)
    const end = () => {
      timer.cancel()
      resolve()
    }
    check.then(end, end)
  })

/**
 * Ticks off the planned files that changed since approval. One check runs and one waits: the
 * waiting one will see everything written before it starts, so whoever asks meanwhile shares it.
 */
export function checkFiles(host: Host, rt: Runtime): Promise<void> {
  rt.nextCheck ??= (async () => {
    await settled(host, rt.check)
    rt.nextCheck = null
    rt.check = checkNow(host, rt)
    await rt.check
  })()
  return rt.nextCheck
}

/** Does nothing for a board with nothing left to track. */
async function checkNow(host: Host, rt: Runtime) {
  const { state } = host
  const turn = ++rt.checkCount
  const plan = await state.plan.get()
  const round = lastRound(plan)
  const { baseline } = plan
  if (!round || !baseline || !isApprovedPhase(plan.phase)) return
  const built = await state.built.get()
  // All done and the turn over: settled, whatever happens to the files later.
  if (plan.phase === 'implemented' && undoneNodes(plan, built).length === 0) return

  const now = await fingerprints(host, round, plan.approvedRoot || (await host.projectRoot()))
  const done = round.nodes
    .filter(n => isDone(n.change, baseline[n.id], now.get(n.id), built.includes(n.id)))
    .map(n => n.id)
  if (done.join('\n') === built.join('\n')) return
  // Not if another storyboard, approval or check began while the files were read.
  await state.built.update(list => (rt.checkCount === turn ? done : list))
  persistSoon(host, rt)
}
