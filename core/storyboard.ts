/**
 * The core's front door: what a host calls when something happens in its application. A host
 * makes one per event from its `Host`, and one `Runtime` for as long as it runs.
 */
import type { ToolName } from './agent'
import {
  dismissedOf,
  EMPTY_SAVED,
  lastRound,
  loadBoard,
  nextSeq,
  persistNow,
  type Runtime,
  restore,
  resumeContext,
} from './board'
import { callTool, type ToolInput } from './calls'
import { decisions } from './decide'
import type { Host } from './host'
import { oneLine } from './input'
import { builtSummary, EMPTY_PLAN, isPartlyDone } from './plan'
import { checkFiles } from './progress'
import { protocol, reviewProtocol } from './protocol'
import { loadAll } from './storage'
import type { BoardKind, Plan } from './types'
import { isFinished } from './util'

/** The command's answer: `text` for the user, `context` for the agent. */
export type CommandReply = { text: string; context?: string[] }

export type Storyboard = ReturnType<typeof storyboard>

export function storyboard(host: Host, rt: Runtime) {
  const { state, agent } = host

  /** No request: shows the current board; `resume` reloads the session's from disk and tells the agent where the newest stands. */
  async function reopen(isResume: boolean): Promise<CommandReply> {
    const plan = await state.plan.get()
    const loaded = isResume || plan.sessionId !== (await host.sessionId()) ? await restore(host, rt) : null
    const current = loaded?.plan ?? plan
    await host.open(current.title)
    if (loaded && isResume) {
      const boards = (await state.boards.get()).filter(b => b.seq !== current.seq)
      return {
        text: `Reopened storyboard #${current.seq} "${current.title}" (${current.phase}, round ${lastRound(current)?.n ?? 0}).`,
        context: [await resumeContext(host, current, boards)],
      }
    }
    if (isResume) return { text: 'This session has no saved storyboard to resume.' }
    return {
      text:
        current.phase === 'idle' && !current.isWaiting
          ? `Storyboard pane opened. Start a plan with ${agent.command} <what you want to build, with references>.`
          : 'Storyboard pane opened.',
    }
  }

  /**
   * A new storyboard, or a review. The current one is saved as it stands and stays in the
   * list; the agent is told about every earlier one, so a follow-up can build on them.
   */
  async function start(kind: BoardKind, request: string): Promise<CommandReply> {
    const isReview = kind === 'review'
    const plan = await state.plan.get()
    if (plan.slug) await persistNow(host)
    const earlier = (await state.boards.get()).filter(b => b.phase !== 'idle')
    const seq = await nextSeq(host)
    const title = isReview ? (request ? `Review: ${request}`.slice(0, 40) : 'Code review') : request.slice(0, 40)
    const started: Plan = {
      ...EMPTY_PLAN,
      sessionId: await host.sessionId(),
      seq,
      request,
      isWaiting: true,
      title,
      kind,
    }
    await loadBoard(host, rt, { ...EMPTY_SAVED, plan: started }, { kind: 'started', board: kind })
    await host.open(isReview ? title : '')
    if (isReview) {
      host.status(`Storyboard: ${agent.name} is reviewing…`)
      host.send(reviewProtocol(agent, request, earlier, dismissedOf(await loadAll(host).catch(() => []))))
    } else {
      host.status(`Storyboard: ${agent.name} is reading your references…`)
      host.send(protocol(agent, request, earlier))
    }
    const left = earlier.filter(b => !isFinished(b.phase))
    return {
      text: [
        isReview
          ? `Review #${seq} started${request ? ` (${request})` : ''}. ${agent.name} will review the uncommitted changes, or what you named, and come back with findings to decide on.`
          : `Storyboard #${seq} started. ${agent.name} will read your references and come back with points to clarify.`,
        earlier.length > 0 ? `It knows about the ${earlier.length} earlier storyboard(s) of this session.` : '',
        left.length > 0
          ? `Not finished, still in the list: ${left.map(b => `#${b.seq} "${b.title}"`).join(', ')}.`
          : '',
      ]
        .filter(Boolean)
        .join(' '),
    }
  }

  return {
    decide: decisions(host, rt),
    callTool: (name: ToolName, input: ToolInput) => callTool(host, name, input),

    /** The command the user typed: nothing, `resume`, `review [what to look for]`, or a request. */
    command: async (typed: string): Promise<CommandReply> => {
      const args = typed.trim()
      if (args === '' || args === 'resume') return reopen(args === 'resume')
      const isReview = args === 'review' || args.startsWith('review ')
      return start(isReview ? 'review' : 'plan', isReview ? args.slice('review'.length).trim() : args)
    },

    /**
     * A session starts. Storyboards belong to a session: one that is not the state's (a
     * restart, a resumed or cleared session) gets its own from its folder, and none of
     * another's. `isWatched`: someone is there to be told about an unfinished one.
     */
    sessionStarted: async (isWatched: boolean) => {
      try {
        if ((await state.plan.get()).sessionId === (await host.sessionId())) return
        const saved = await restore(host, rt)
        if (saved && isWatched && !isFinished(saved.plan.phase)) {
          host.notify(
            `Storyboard: "${saved.plan.title}" is in progress in this session. Run ${agent.command} to reopen it.`,
          )
        }
      } catch (error) {
        host.notify(`Storyboard could not load this session's storyboards: ${String(error)}`)
      }
    },

    /** A main turn of the agent starts (not a subagent's). */
    turnStarted: async (turnId: string) => {
      if (rt.watchedTurn !== undefined) return
      const plan = await state.plan.get()
      if (plan.isWaiting || plan.phase === 'approved') rt.watchedTurn = turnId
    },

    /** A main turn ends; `isAnswer` is false when it was stopped or failed. */
    turnEnded: async (turnId: string | undefined, isAnswer: boolean) => {
      // Before anything is awaited: the next turn may start while the files are read.
      const isWatched = turnId === rt.watchedTurn
      if (isWatched) rt.watchedTurn = undefined
      // The agent answered without a Storyboard tool (a clean review, a reply in the chat):
      // the board stops waiting, so Send, Submit and Approve work again.
      if (isWatched && (await state.plan.get()).isWaiting) {
        await state.plan.update(p => ({ ...p, isWaiting: false }))
        await persistNow(host)
        host.status(null)
        host.notify(`Storyboard: ${agent.name} answered in the transcript; the pane is unchanged.`)
        return
      }
      // A check that fails costs ticks, which the next one puts right, not the end of the turn.
      await checkFiles(host, rt).catch(() => {})
      if (!isWatched) return
      const plan = await state.plan.get()
      if (plan.phase !== 'approved') return
      if (!isAnswer) return host.status(`Storyboard: implementation stopped; ask ${agent.name} to continue`)
      const implemented: Plan = { ...plan, phase: 'implemented' }
      await state.plan.update((p): Plan => ({ ...p, phase: 'implemented' }))
      await persistNow(host)
      host.status(null)
      const round = lastRound(plan)
      const built = await state.built.get()
      const outcome = isPartlyDone(implemented, built) ? 'partly implemented' : 'implementation done'
      host.notify(`Storyboard: ${outcome}${round ? ` · ${builtSummary(round, built)}` : ''}`)
    },

    /** The agent started a subagent: listed while a review runs, so the user sees progress. */
    agentStarted: async (label: string) => {
      const plan = await state.plan.get()
      if (plan.kind === 'review' && plan.isWaiting && !plan.review)
        await state.agents.update(list => [...list, oneLine(label)])
    },

    /** The agent ran something that can write files: after approval, the planned ones that changed are ticked off. */
    filesMayHaveChanged: () => checkFiles(host, rt),
  }
}
