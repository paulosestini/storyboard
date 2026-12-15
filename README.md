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
2. Claude presents the solution as a story: chapters you step through, a map of which file changes drive which, per-file drafts and diagrams.
3. Click draft lines (drag or Shift-click for several) or diagram boxes and arrows to attach notes: a comment, a question, a change request, or a request to elaborate. Then **Submit**. Claude revises, replies to each note, and the next round opens on "What changed".
4. **Approve** writes the approved plan, and Claude implements it. Notes not yet sent can go with the approval (**Approve with N notes**): Claude applies them as it implements, with no new round. Files are ticked off on the map as they are edited, and the pane shows when the implementation is done.

### Reviews

`/storyboard review [what to look for]` starts from a code review instead of a request.

1. Claude reviews the **uncommitted changes** (staged, unstaged and new files), or what you name ("review src/auth for injection", "review the last commit"). With no uncommitted changes, it asks what to review. It works alone unless you ask for agents ("…with parallel agents"), and uses a skill only if you name one. Agents it starts are listed in the pane while it works.
2. Claude checks each candidate against the code, drops what it cannot confirm, and shows the **findings**: severity, the code at its file line numbers, why it matters, what goes wrong, and fix options with its recommendation. What it left out is listed under **Filtered out**, and **Promote** brings one back.
3. Decide on each finding: **Fix** (pick an option, or take the recommended one), **Not a bug**, **Later** or **Discuss**. `j`/`k` go to the next or previous finding. **+ Comment** adds a comment to a finding (context, a different fix, what to discuss): it stays on the finding, where you can edit or remove it, and goes to Claude with your decision. Drag over a finding's code to point your comment at those lines. **Accept all recommendations** and **Undecided minor → Later** decide many at once.
4. **Send**: findings to discuss come back with Claude's answer, to decide again. Otherwise Claude drafts the fixes as a storyboard (each draft names the findings it fixes; one-line fixes are listed as quick fixes), and the rest works as for a plan: notes, rounds, approve.
5. After implementing, Claude checks each fixed finding against the new code, and the pane marks it resolved or still open.

Findings you mark **Not a bug** are passed to the next review of the session, so they are not raised again. If nothing is to be fixed or discussed, Send closes the review without a turn.

### Commands

| Command | What it does |
| :- | :- |
| `/storyboard <request>` | Start a plan |
| `/storyboard review [focus]` | Start a review |
| `/storyboard` | Reopen the pane |
| `/storyboard resume` | Reload the newest storyboard from disk and remind Claude where it stands |
| `/storyboard full` | Open the pane in the whole window |

### Several storyboards, follow-ups

Each `/storyboard <request>` starts a new storyboard in the session (#1, #2, …). Claude is told about the earlier ones and where their approved plans are, so a follow-up builds on what was already planned and built. **☰ Storyboards** in the pane header lists them; an earlier one opens read-only, with its drafts, notes and replies.

### The pane

The dock beside the transcript is at most 45% of the terminal wide (a Claude Code limit). For more room, press **⤢ Full window** in the pane header (or `f`), or run `/storyboard full`. Escape or **⤡ Dock** puts it back.

The footer of each screen lists its keys: `p`/`n` for chapters and files, `b` back to the story, `s` drafts, `c` questions, `l` storyboards.

## Where it is saved

With the session, not in your project: `~/.claude/projects/<project>/<session id>/storyboard/<NN>-<plan>/`. That holds plan.json, the clarify, findings and round files, your decisions and feedback, and approved-plan.md. Nothing is written into the repository you work in.

Each session of a project has its own storyboards. Resuming a session (`claude --resume`, or after a restart) brings them back. They are cleaned up with the session's other files when Claude Code removes old sessions.

## Development

The plugin is a Claude Code mod: `hooks/register.tsx` registers the command, the tools Claude calls (`clarify`, `present`, `findings`, `verify`) and the pane. The views are in `hooks/views/`, and the state types in `types/index.d.ts`.

Run Claude Code with your clone loaded (`claude --plugin-dir .`, or clone it into `~/.claude/skills/` as above). Then:

```sh
claude plugin test .       # the test suite, hooks/storyboard.test.tsx
claude plugin validate .   # the manifest
```

The API types are generated into `.claude-plugin/types/` (ignored by git) when Claude Code first loads the plugin. After that, `npx -p typescript tsc -p . --noEmit` type-checks it.
