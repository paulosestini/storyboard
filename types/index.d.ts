/**
 * Claude Code's contract for the session state this plugin keeps. The values are `unknown` on
 * purpose: a contract may not import, and their types belong to the layers that own them
 * (core/types.ts, ui/view.ts). hosts/claude-code/state.ts joins the two.
 */
declare module 'claude-code' {
  interface PluginState {
    storyboard: {
      plan: Shaped<unknown>
      notes: Shaped<unknown>
      answers: Shaped<unknown>
      triage: Shaped<unknown>
      /** Agents Claude started while a review runs. */
      agents: Shaped<unknown>
      view: Shaped<unknown>
      visited: Shaped<unknown>
      built: Shaped<unknown>
      /** The session's storyboards, the current one included. */
      boards: Shaped<unknown>
      /** An earlier storyboard opened read-only from the list, or null. */
      viewing: Shaped<unknown>
    }
  }
}
