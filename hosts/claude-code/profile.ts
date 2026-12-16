/** Claude Code's side of the wording and the colours: its tool names, its commands, its theme keys. */
import type { AgentProfile } from '../../core/agent'
import type { Theme } from '../../ui/elements'

export const CLAUDE: AgentProfile = {
  name: 'Claude',
  command: '/storyboard',
  tool: name => `mcp__storyboard__${name}`,
  // The tools are deferred (no cost outside Storyboard runs), so Claude has to load them.
  loadTools: tools =>
    `If their schemas are not in your context, load the tools in the same message as your first reads: ToolSearch \`select:${tools.join(',')}\`.`,
  loadTool: tool => `load it with ToolSearch \`select:${tool}\` if needed`,
  subagents: 'the Agent tool',
  skillExample: 'code-review',
}

export const THEME: Theme = {
  accent: 'claude',
  info: 'suggestion',
  success: 'success',
  warning: 'warning',
  error: 'error',
  muted: 'inactive',
  discuss: 'permission',
}
