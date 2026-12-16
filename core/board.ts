/** The current board: loading, saving and restoring it, and reading the project files it is about. */
import type { BoardEvent, Host, Timer } from './host'
import { approvedPlanMarkdown } from './messages'
import { oneLine, reveal } from './input'
import { EMPTY_PLAN, excerptOf, locateLines } from './plan'
import { type Dismissed, protocol, reviewProtocol } from './protocol'
import { boardOf, foldersOnDisk, loadAll, planDir, save, saveState } from './storage'
import type { Board, DraftNode, Finding, Plan, Review, Round, Saved } from './types'
import { findingWhere, isApprovedPhase } from './util'

/** What lasts between events but is not session state: a host makes one, and passes it each time. */
export type Runtime = {
  /**
   * The main turn answering the board (after Send, Submit or Approve), set at its start so a
   * turn already running is not mistaken for it. When it ends with the board still waiting,
   * the agent answered in the conversation; when it ends after approval, the implementation is done.
   */
  watchedTurn: string | undefined
  saveTimer: Timer | null
  /** Something is being sent to the agent: a second press, before the first is done, sends nothing. */
  isSending: boolean
  /** The check of the planned files that started last, and the one waiting for it to end. */
  check: Promise<void>
  nextCheck: Promise<void> | null
  /** Goes up with each check, approval and board loaded: a check that is no longer the latest writes nothing. */
  checkCount: number
}

export const createRuntime = (): Runtime => ({
  watchedTurn: undefined,
  saveTimer: null,
  isSending: false,
  check: Promise.resolve(),
  nextCheck: null,
  checkCount: 0,
})

export const EMPTY_SAVED: Saved = { plan: EMPTY_PLAN, notes: [], answers: {}, built: [], triage: {} }

export const lastRound = (plan: Plan): Round | undefined => plan.rounds[plan.rounds.length - 1]

/** Writes plan.json from the session's state: the plan, every note (sent or not), the answers and decisions. */
export async function persistNow(host: Host) {
  const { state } = host
  const plan = await state.plan.get()
  if (!plan.slug) return
  await saveState(host, {
    plan,
    notes: await state.notes.get(),
    answers: await state.answers.get(),
    built: await state.built.get(),
    triage: await state.triage.get(),
  })
  const board = await boardOf(host, plan, await state.built.get())
  await state.boards.update(list => [...list.filter(b => b.seq !== board.seq), board].sort((a, b) => a.seq - b.seq))
}

/** Saves a moment after the last edit, so typing does not write on every key. */
export function persistSoon(host: Host, rt: Runtime) {
  rt.saveTimer?.cancel()
  rt.saveTimer = host.after(800, () => {
    rt.saveTimer = null
    void persistNow(host)
  })
}

/** Makes `saved` the current board, from a clean slate: no visits or agents. */
export async function loadBoard(host: Host, rt: Runtime, saved: Saved, event: BoardEvent) {
  const { state } = host
  rt.saveTimer?.cancel()
  rt.saveTimer = null
  rt.watchedTurn = undefined
  rt.checkCount++
  await state.plan.update(() => saved.plan)
  await state.notes.update(() => saved.notes)
  await state.answers.update(() => saved.answers)
  await state.built.update(() => saved.built)
  await state.triage.update(() => saved.triage)
  await state.visited.update(() => [])
  await state.agents.update(() => [])
  await host.changed(event)
}

/** Loads this session's storyboards from disk: the list, and the newest one as the current board. */
export async function restore(host: Host, rt: Runtime): Promise<Saved | null> {
  const damaged: string[] = []
  const all = await loadAll(host, folder => damaged.push(folder))
  if (damaged.length > 0) {
    host.notify(`Storyboard could not read ${damaged.join(', ')}: left out of the list, its files are untouched.`)
  }
  const boards: Board[] = []
  for (const saved of all) boards.push(await boardOf(host, saved.plan, saved.built))
  await host.state.boards.update(() => boards)
  const loaded = all[all.length - 1]
  if (!loaded) {
    await loadBoard(host, rt, EMPTY_SAVED, { kind: 'loaded', plan: EMPTY_PLAN })
    return null
  }
  loaded.plan = { ...loaded.plan, sessionId: await host.sessionId() }
  await loadBoard(host, rt, loaded, { kind: 'loaded', plan: loaded.plan })
  return loaded
}

/**
 * What the agent needs to carry on with a board reloaded from disk: the protocol, and the one
 * file to read if the conversation no longer shows the board (never plan.json, the board's
 * own state). A plan under review is written out merged, as current-plan.md.
 */
export async function resumeContext(host: Host, plan: Plan, earlier: Board[]): Promise<string> {
  const { agent } = host
  const rules =
    plan.kind === 'review'
      ? reviewProtocol(agent, plan.request, earlier)
      : protocol(agent, plan.request || plan.title, earlier)
  const dir = await planDir(host, plan)
  const round = lastRound(plan)
  let file: string | null = null
  if (isApprovedPhase(plan.phase)) file = 'approved-plan.md'
  else if (round) {
    file = 'current-plan.md'
    await save(host, plan, file, approvedPlanMarkdown(plan, round, await host.state.triage.get(), false))
  } else if (plan.review) file = `findings-${plan.review.n}.json`
  else if (plan.clarify) file = `clarify-${plan.clarify.n}.json`
  const next = file
    ? ` If this conversation no longer shows it, read \`${file}\` when the user's next Storyboard message arrives (it is complete: patches are merged), then carry on with the protocol. Do not read plan.json: it holds the pane's own state.`
    : ' Carry on with the protocol.'
  return `${rules}

## Resumed
The user reopened Storyboard #${plan.seq} "${plan.title}" (phase: ${plan.phase}, round ${round?.n ?? 0}). Its files are in \`${dir ?? '(not saved)'}/\`.${next}`
}

/** The plan's session and number, filled in when the agent calls a tool without the command first. */
export async function ensureIds(host: Host, plan: Plan): Promise<Pick<Plan, 'sessionId' | 'seq'>> {
  const sessionId = plan.sessionId || (await host.sessionId())
  return { sessionId, seq: plan.seq > 0 ? plan.seq : await nextSeq(host) }
}

/** The next board's number: past every folder on disk too, so a board that could not be read is not written over. */
export async function nextSeq(host: Host): Promise<number> {
  const boards = await host.state.boards.get()
  const folders = (await foldersOnDisk(host)).map(name => Number(/^\d{1,6}(?=-)/.exec(name)?.[0] ?? 0))
  return Math.max(0, (await host.state.plan.get()).seq, ...boards.map(b => b.seq), ...folders) + 1
}

/** A project file the agent named, hidden characters written out; null when it cannot be read, or the agent may not. */
async function projectFile(host: Host, path: string): Promise<string | null> {
  const text = path ? await host.files.readForAgent(path) : null
  return text === null ? null : reveal(text.replace(/^\ufeff/, ''))
}

/** Reads a changed file as it is now and works out where each draft line goes in it. */
export async function withFileLines(host: Host, node: DraftNode): Promise<DraftNode> {
  if (node.change === 'add') return { ...node, fileLines: locateLines(node, null), isFileRead: undefined }
  const text = await projectFile(host, node.path)
  return { ...node, fileLines: locateLines(node, text), isFileRead: text !== null }
}

/** Reads each finding's file as it is now and keeps the code around its lines. */
export async function withExcerpts(host: Host, review: Review): Promise<Review> {
  const texts = new Map<string, string | null>()
  const findings: Finding[] = []
  for (const f of review.findings) {
    if (!texts.has(f.path)) texts.set(f.path, await projectFile(host, f.path))
    const text = texts.get(f.path) ?? null
    findings.push({
      ...f,
      isFileRead: text !== null,
      excerpt: text !== null && f.line > 0 ? excerptOf(text, f.line, f.endLine) : [],
    })
  }
  return { ...review, findings }
}

/** Findings marked not a bug in this session's reviews, so a new review does not raise them again. */
export function dismissedOf(all: Saved[]): Dismissed[] {
  const out: Dismissed[] = []
  for (const saved of all) {
    for (const f of saved.plan.review?.findings ?? []) {
      const t = saved.triage[f.id]
      if (t?.decision === 'dismiss')
        out.push({ seq: saved.plan.seq, where: findingWhere(f, '-'), title: oneLine(f.title), reason: t.text.trim() })
    }
  }
  return out
}
