/**
 * The agent a storyboard is planned with: the names and phrases that prompts and screens
 * need. Each host fills one in, so the protocol itself is written once.
 */
export type ToolName = 'clarify' | 'present' | 'findings' | 'verify'

export type AgentProfile = {
  /** How the agent is called in notices and on screen: "Claude". */
  name: string
  /** What the user types to start a storyboard: "/storyboard". */
  command: string
  /** The name the agent calls a tool by. */
  tool(name: ToolName): string
  /** How to load tools whose schemas are not in the agent's context; null if they always are. */
  loadTools: ((tools: string[]) => string) | null
  /** The same for one tool, as a short clause; null if it is never needed. */
  loadTool: ((tool: string) => string) | null
  /** What starts subagents ("the Agent tool"); null if the agent has none. */
  subagents: string | null
  /** A skill to name as an example ("code-review"); null if the agent has no skills. */
  skillExample: string | null
}
