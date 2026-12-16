# Storyboard

A [Claude Code](https://code.claude.com) plugin for planning a change together with Claude before any code is written.

You describe what you want. Claude clarifies it with you in a side pane, then presents the solution as a story: chapters you step through, a map of which file changes drive which, per-file drafts (sketches with placeholders, at their real line numbers) and diagrams. You attach notes to lines and to diagram boxes and arrows; Claude revises and replies to each note. When the plan is right, you approve it and Claude implements it.

It can also start from a code review: Claude shows its findings, you decide on each one, and the fixes are planned the same way.

Storyboard runs in the Claude Code terminal. In the desktop app, `/storyboard` says so and does nothing else.

## Install

Storyboard is a single plugin, not a marketplace. Clone it into your personal skills directory, and Claude Code loads it at the start of every session, with no install step and no flag:

```sh
git clone https://github.com/paulosestini/storyboard ~/.claude/skills/storyboard
```

On Windows, clone it to `%USERPROFILE%\.claude\skills\storyboard`.

Start a new Claude Code session, then run `/storyboard <what you want to build>`. A folder under `~/.claude/skills/` that holds a `.claude-plugin/plugin.json` is loaded as a plugin named `storyboard@skills-dir`.

- **Update**: `git -C ~/.claude/skills/storyboard pull`, then start a new session.
- **Uninstall**: `rm -rf ~/.claude/skills/storyboard`.

### Other ways

**For one session only**, from a clone anywhere:

```sh
claude --plugin-dir /path/to/storyboard
```

**From a marketplace.** To list Storyboard in a marketplace you maintain, add an entry with a GitHub source to its `.claude-plugin/marketplace.json`:

```json
{
  "name": "storyboard",
  "source": { "source": "github", "repo": "paulosestini/storyboard" }
}
```

Users of that marketplace then run `claude plugin install storyboard@<marketplace>`, and `claude plugin update storyboard@<marketplace>` to update it.

## Usage

### Plans

1. `/storyboard <what you want to build, citing references>`: Claude reads the references and shows the points to clarify in the Storyboard pane. You pick options, write answers and press **Send answers**.
2. Claude presents the solution as a story: chapters you step through, a map of which file changes drive which, per-file drafts and diagrams. **File tree** lists the same files by folder, to see where each one goes; **Change map** goes back.
3. Click draft lines (drag or Shift-click for several) or diagram boxes and arrows to attach notes: a comment, a question, a change request, or a request to elaborate. Then **Submit**. Claude revises, replies to each note, and the next round opens on "What changed".
4. **Approve** writes the approved plan, and Claude implements it. Notes not yet sent can go with the approval (**Approve with N notes**): Claude applies them as it implements, with no new round. Each planned file is marked **✓ done** once it differs from what it was when you approved, however it was written (your own edits count too). If Claude stops with some unchanged, the board says **Partly implemented** and lists them.

### Reviews

`/storyboard review [what to look for]` starts from a code review instead of a request.

1. Claude reviews the **uncommitted changes** (staged, unstaged and new files), or what you name ("review src/auth for injection", "review the last commit"). With no uncommitted changes, it asks what to review. It works alone unless you ask for agents ("…with parallel agents"), and uses a skill only if you name one. Agents it starts are listed in the pane while it works.
2. Claude checks each candidate against the code, drops what it cannot confirm, and shows the **findings**: severity, the code at its file line numbers, why it matters, what goes wrong, and fix options with its recommendation. What it left out is listed under **Filtered out**, and **Promote** brings one back.
3. Decide on each finding: **Fix** (pick an option, or take the recommended one), **Not a bug**, **Later** or **Discuss**. `j`/`k` go to the next or previous finding. **+ Comment** adds a comment to a finding (context, a different fix, what to discuss): it stays on the finding, where you can edit or remove it, and goes to Claude with your decision. Drag over a finding's code to point your comment at those lines. **Accept all recommendations** and **Undecided minor → Later** decide many at once.
4. **Send**: findings to discuss come back with Claude's answer, to decide again. Otherwise Claude drafts the fixes as a storyboard (each draft names the findings it fixes; one-line fixes are listed as quick fixes), and the rest works as for a plan: notes, rounds, approve.
5. After implementing, Claude checks each fixed finding against the new code, and the pane marks it resolved or still open.

Findings you mark **Not a bug** are passed to the next review of the session, so they are not raised again. If nothing is to be fixed or discussed, Send closes the review without a turn.

### Commands

| Command                      | What it does                                                             |
| :--------------------------- | :----------------------------------------------------------------------- |
| `/storyboard <request>`      | Start a plan                                                             |
| `/storyboard review [focus]` | Start a review                                                           |
| `/storyboard`                | Reopen the pane                                                          |
| `/storyboard resume`         | Reload the newest storyboard from disk and remind Claude where it stands |
| `/storyboard full`           | Open the pane in the whole window                                        |

### Several storyboards, follow-ups

Each `/storyboard <request>` starts a new storyboard in the session (#1, #2, …). Claude is told about the earlier ones and where their approved plans are, so a follow-up builds on what was already planned and built. **☰ Storyboards** in the pane header lists them; an earlier one opens read-only, with its drafts, notes and replies.

### The pane

The dock beside the transcript is at most 45% of the terminal wide (a Claude Code limit). For more room, press **⤢ Full window** in the pane header (or `f`), or run `/storyboard full`. Escape or **⤡ Dock** puts it back.

The footer of each screen lists its keys: `p`/`n` for chapters and files, `t` to switch between the change map and the file tree, `b` back to the story, `s` drafts, `c` questions, `l` storyboards.

## Where it is saved

With the session, not in your project: `~/.claude/projects/<project>/<session id>/storyboard/<NN>-<plan>/`. That holds plan.json, the clarify, findings and round files, your decisions and feedback, and approved-plan.md. Nothing is written into the repository you work in.

Each session of a project has its own storyboards. Resuming a session (`claude --resume`, or after a restart) brings them back. They are cleaned up with the session's other files when Claude Code removes old sessions.

## Development

The code is in three layers, and each imports only from the ones before it:

- `core/`: the workflow, the prompts, the tools the agent calls (`clarify`, `present`, `findings`, `verify`) and what is saved. It reaches the outside only through the `Host` interface in `core/host.ts`; `core/storyboard.ts` is what a host calls.
- `ui/`: the views, the screen's state and what each press does, drawn with the elements and the theme a host supplies (`ui/elements.ts`).
- `hosts/claude-code/`: the Claude Code mod. `register.tsx` turns Claude Code's events into calls on the two layers above.

`hooks/hooks.json` and `types/index.d.ts` stay where Claude Code looks for them: the first names the module to load, the second declares the state it keeps.

### Connecting another application

Add a folder under `hosts/` with:

1. A `Host` (`core/host.ts`): where state and files are kept, how to send the agent a message, how to show a notice. `core/testing/memory-host.ts` is a complete one in memory.
2. An `AgentProfile` (`core/agent.ts`): the agent's name, what it calls the tools, and the features its prompts may mention.
3. Its own entry point, which registers the tools of `core/tools.ts` and calls `storyboard(host, runtime)` when something happens.
4. To reuse the views, the `Elements` and `Theme` of `ui/elements.ts`, and the global `h` that JSX compiles to. `ui/app.tsx` draws the pane; `ui/controller.ts` handles presses and picks.

### Tools

The plugin has no dependencies, and installing it installs nothing else. The development tools are two packages, [Prettier](https://prettier.io) for formatting and [TypeScript](https://www.typescriptlang.org) for types and linting. They live in `dev/`, and you install them yourself, once per clone:

```sh
cd dev
npm ci
```

Then, from `dev/`:

```sh
npm run check    # everything below, changing nothing
npm run format   # format the code (format:check only reports)
npm run lint     # types, unused code, the borders between the layers, the plugin's manifest
npm test
```

To type-check `hosts/` too, load the plugin once (`claude --plugin-dir .`), which generates the API types into `.claude-plugin/types/` (ignored by git), then run `dev/node_modules/.bin/tsc -p . --noEmit` from the root.

### Dependencies

- **Keep them few.** Neither tool has dependencies of its own. ESLint with TypeScript support would add over 90 packages, so the compiler does the linting.
- **Pinned.** `dev/package.json` names exact versions, and the lockfile holds a checksum of each package. Use `npm ci`, which installs exactly that; `npm install` is for changing a version.
- **No install scripts.** `dev/.npmrc` stops packages from running code while they are installed.
- **Update on purpose.** Choose a version that has been out for a few weeks, then run `npm audit signatures` and read the lockfile's diff.
- **Never in the root.** When a plugin has a lockfile there, Claude Code installs its packages on the user's machine, development ones included. `.gitignore` blocks `package.json` and lockfiles there.
