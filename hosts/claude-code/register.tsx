/**
 * Storyboard in Claude Code: registers the command, the tools and the pane, and turns each
 * of Claude Code's events into a call on the core (core/storyboard.ts) or the UI
 * (ui/controller.ts). What a storyboard does is decided there, not here.
 */
import type { EngineInterface, Register } from 'claude-code'

import type { ToolName } from '../../core/agent'
import { createRuntime } from '../../core/board'
import { failedCall, type ToolInput } from '../../core/calls'
import { storyboard } from '../../core/storyboard'
import { toolDefinitions } from '../../core/tools'
import type { TriageDecision } from '../../core/types'
import { App, readContext } from '../../ui/app'
import { controller, createUiRuntime } from '../../ui/controller'
import type { LineRange } from '../../ui/elements'
import { forgetFields } from '../../ui/fields'
import { elementsOf } from './elements'
import { hostOf, openPane, PANE } from './host'
import { CLAUDE, THEME } from './profile'
import { stateOf } from './state'

const runtime = createRuntime()
const uiRuntime = createUiRuntime()

/** The core and the UI, connected to this hook's `$`. */
function connect($: EngineInterface) {
  const host = hostOf($, uiRuntime)
  const { ui } = stateOf($)
  const sb = storyboard(host, runtime)
  return { host, ui, sb, pane: controller(sb, host, ui, uiRuntime, (title, full) => openPane($, title, full)) }
}

/**
 * Storyboard draws in the terminal only. A session started elsewhere (the desktop app)
 * gets the command, which says so, and no tools; a terminal session that a remote app
 * also shows works in the terminal, and the pane says so on the other surface.
 */
const hasTerminal = async ($: EngineInterface) => (await $.session.surfaces()).includes('terminal')
const TERMINAL_ONLY =
  'Storyboard works only in the Claude Code terminal (fullscreen layout). Run `claude` in a terminal and use /storyboard there.'

/** Matched by pattern: the tools' generated input types exist only once the mod has been saved with them. */
const toolNamed = (name: ToolName) => ({ tool: new RegExp(`^${CLAUDE.tool(name)}$`) })
const inputOf = (e: unknown) => e as ToolInput

/** Claude Code's tools that start an agent or can write a file: the only ones of its own the plugin watches. */
const WATCHED = /^(Agent|Task|Bash|PowerShell|Edit|Write|MultiEdit|NotebookEdit)$/

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'storyboard',
      description:
        'Plan a change with Claude as a story of drafts you review line by line; `review` reviews the code first (no request: reopen the pane)',
      argumentHint: '<what to build, with references> | review [what to look for] | full',
    })
    // No terminal (the desktop app, a -p run): no tools for Claude to call, no pane to bring back.
    if (!(await hasTerminal($))) return next(e)
    // Deferred: they cost nothing until a Storyboard run loads them.
    for (const tool of toolDefinitions(CLAUDE)) await $.tool.register({ ...tool, isDeferred: true })
    await connect($).sb.sessionStarted(e.isInteractive)
    return next(e)
  })

  on('command.run', { command: 'storyboard' }, async ($, e) => {
    if (!(await hasTerminal($))) return { text: TERMINAL_ONLY }
    const { host, sb } = connect($)
    // `/storyboard full`: the pane over the whole window, past the dock's 45% cap.
    if (e.args.trim() === 'full') {
      await openPane($, (await host.state.plan.get()).title, true)
      return {
        text: 'Storyboard pane opened over the whole window. Escape, or ⤡ Dock in the pane, puts it back beside the transcript.',
      }
    }
    return sb.command(e.args)
  })

  on('tool.call', toolNamed('clarify'), ($, e) => connect($).sb.callTool('clarify', inputOf(e))).catch(() =>
    failedCall('clarify'),
  )
  on('tool.call', toolNamed('present'), ($, e) => connect($).sb.callTool('present', inputOf(e))).catch(() =>
    failedCall('present'),
  )
  on('tool.call', toolNamed('findings'), ($, e) => connect($).sb.callTool('findings', inputOf(e))).catch(() =>
    failedCall('findings'),
  )
  on('tool.call', toolNamed('verify'), ($, e) => connect($).sb.callTool('verify', inputOf(e))).catch(() =>
    failedCall('verify'),
  )

  // Claude's other tools, for progress: the agents it starts, the files it writes.
  on('tool.call', { tool: WATCHED }, async ($, e, next) => {
    const tool = String(e.tool)
    const args = inputOf(e)
    if (tool === 'Agent' || tool === 'Task') {
      await connect($).sb.agentStarted(String(args.description ?? args.subagent_type ?? 'agent').slice(0, 80))
      return next(e)
    }
    const result = await next(e)
    // A command that failed may have written files before it did.
    if (result.deny !== undefined) return result
    await connect($).sb.filesMayHaveChanged()
    return result
    // A failed check leaves the call as it was: once the tool has run, `next(e)` here only repeats its result.
  }).catch(($, e, next) => next(e))

  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) await connect($).sb.turnStarted(e.turnId)
    return next(e)
  }).catch(($, e, next) => next(e))

  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    if (e.agentId === undefined) await connect($).sb.turnEnded(e.turnId, e.reason === 'answer')
    return result
  }).catch(($, e, next) => next(e))

  // What the pickers post (regions/choices.tsx, regions/lines.tsx).
  on('ui.message', async ($, e, next) => {
    if (e.requestId !== PANE) return next(e)
    const { pane } = connect($)
    if (e.module.endsWith('choices.tsx')) {
      const data = e.data as {
        id?: string
        decision?: TriageDecision | null
        choice?: string | null
        move?: number
      } | null
      if (typeof data?.move === 'number') await pane.actions(false).moveFinding(data.move)
      else if (data?.id) await pane.pickDecision(data.id, data.decision ?? null, data.choice ?? null)
      return {}
    }
    if (e.module.endsWith('lines.tsx')) {
      const data = e.data as { sel?: LineRange | null } | null
      if (data && 'sel' in data) await pane.pickLines(String(e.element), data.sel ?? null)
      return {}
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  on('ui.close', { id: PANE }, ($, e, next) => {
    forgetFields()
    return next(e)
  }).catch(($, e, next) => next(e))

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const elements = elementsOf($.ui.resolve(e))
    const { Text } = elements
    // A remote app showing this terminal session: the storyboard is in the terminal.
    if (e.surface !== 'terminal') return <Text dimColor>Storyboard is shown in the terminal this session runs in.</Text>
    const { host, ui, pane } = connect($)
    const surface = {
      elements,
      theme: THEME,
      columns: Math.max(20, (e.props.bodyColumns ?? 80) - 1),
      isFull: e.props.placement === 'full',
    }
    return App(await readContext(host, ui, surface, pane.actions))
  })
}
