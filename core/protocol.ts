import type { AgentProfile, ToolName } from './agent'
import type { Board, BoardKind } from './types'
import { isApprovedPhase } from './util'

/** How the agent treats each kind of note: the same words go in the protocol and in each feedback message. */
export const KIND_RULES = {
  comment: 'take it into account; changing the draft is optional; status "addressed".',
  question: 'answer it in the reply; change the draft only if it exposes a real problem.',
  change: 'change the draft ("addressed"), or keep it and explain why ("declined"); never ignore it.',
  elaborate: 'replace placeholders and simplified code with concrete code there (or in the whole file).',
} as const

const TOOLS: Record<BoardKind, ToolName[]> = {
  plan: ['clarify', 'present'],
  review: ['clarify', 'findings', 'present', 'verify'],
}

/**
 * Step 0, for an agent that gets the tools without their schemas: it loads them with its
 * first reads, in one message, instead of a round trip of their own.
 */
const loadStep = (agent: AgentProfile, kind: BoardKind) =>
  agent.loadTools ? `0. **Load the tools.** ${agent.loadTools(TOOLS[kind].map(t => agent.tool(t)))}\n` : ''

/** The session's earlier storyboards, so a follow-up builds on what was already planned and built. */
export function earlierBoards(boards: Board[]): string {
  if (boards.length === 0) return ''
  const lines = boards.map(b => {
    const where = b.dir
      ? isApprovedPhase(b.phase)
        ? `approved plan: \`${b.dir}/approved-plan.md\``
        : `files: \`${b.dir}/\``
      : ''
    return `- #${b.seq} ${b.kind === 'review' ? 'review ' : ''}"${b.title}": ${b.isPartial ? 'partly implemented' : b.phase}${b.rounds ? `, ${b.rounds} round(s)` : ''}${where ? `; ${where}` : ''}`
  })
  return `

## Earlier storyboards in this session
${lines.join('\n')}
If this request follows up on one of them, build on its approved plan (read it unless it is still in this conversation): it may already be implemented, so draft against the code as it is now, and keep its decisions unless the user asks to change them.`
}

const noteKinds = () =>
  Object.entries(KIND_RULES)
    .map(([kind, rule]) => `   - **${kind}**: ${rule}`)
    .join('\n')

/** The draft rules both protocols share: the format itself is in the `draft` field's description. */
const DRAFTS = `\`draft\` is a SKETCH (5-40 lines), not the implementation; follow the format in the tool's \`draft\` description. The pane places each hunk in the file by its \`@@ <line>\` and checks the verbatim lines against it.`

const revise = (
  agent: AgentProfile,
) => `call \`${agent.tool('present')}\` with \`mode: "patch"\`: only the nodes, diagrams and chapters that changed (same ids; dropped ids in \`removed\`; \`edges\`, when sent, is the full list), a \`changes\` summary, and one \`noteResponses\` entry per note. What each note kind expects:
${noteKinds()}
   Use "needs-discussion" when a note can't be settled without the user; say what you need in the reply.`

export function protocol(agent: AgentProfile, request: string, earlier: Board[] = []): string {
  return `# Storyboard session

Plan the change below with the user in the Storyboard pane before any code is written. Follow this protocol strictly.

## The request
${request}${earlierBoards(earlier)}

## Protocol
${loadStep(agent, 'plan')}1. **Understand.** Read every reference the request mentions and the code it touches. Do not edit any file.
2. **Clarify.** Call \`${agent.tool('clarify')}\` with the points to settle: ambiguities, design choices with real trade-offs, risks, assumptions. Ask only what changes the solution; give each point \`why\`, concrete \`options\` with implications, and your \`recommendation\`. END YOUR TURN: the answers arrive as the next message. Repeat (settled points in \`agreed\`) until there is consensus.
3. **Present drafts.** Call \`${agent.tool('present')}\` with \`mode: "full"\`:
   - \`nodes\`: one per file to add, modify or delete. ${DRAFTS} Put the important choices in \`keyDecisions\` and what could go wrong in \`risks\`.
   - \`edges\`: \`{from, to, label}\`: the change in \`from\` is why \`to\` changes. The pane draws them as a cause→effect tree.
   - \`diagrams\` (optional): architecture or flows, under about 12 nodes.
   - \`story\`: 3-8 ordered chapters, from the why to the details, each focused on node/diagram ids.
   END YOUR TURN.
4. **Revise.** Feedback lists notes by id (\`[n3]\`), each on draft lines, a diagram element, a file or the plan. If something needs discussion, call \`${agent.tool('clarify')}\` again. Otherwise ${revise(agent)}
5. **Implement only after approval.** The approval message names the approved round; then implement it, following the drafts.

Keep ids stable across rounds (short slugs such as \`domain-user\`).`
}

/** A finding the user marked "not a bug" in an earlier review of the session, so it is not raised again. */
export type Dismissed = { seq: number; where: string; title: string; reason: string }

function dismissedSection(dismissed: Dismissed[]): string {
  if (dismissed.length === 0) return ''
  return `

## Dismissed in earlier reviews of this session
The user marked these as not a bug. Do not report them again unless the code around them changed in a way that makes them real; then say why.
${dismissed.map(d => `- #${d.seq} ${d.where} "${d.title}"${d.reason ? `: ${d.reason}` : ''}`).join('\n')}`
}

export function reviewProtocol(
  agent: AgentProfile,
  request: string,
  earlier: Board[] = [],
  dismissed: Dismissed[] = [],
): string {
  const rules = [
    agent.subagents &&
      `   - Review it yourself. Spawn subagents (${agent.subagents}) ONLY if the request asks for agents or a parallel/multi-agent review.`,
    agent.skillExample && `   - Do not use skills (such as ${agent.skillExample}) unless the request names one.`,
  ].filter(Boolean)
  return `# Storyboard review

Review the code, then plan the fixes with the user in the Storyboard pane before any code is changed. Follow this protocol strictly.

## The request
${request.trim() || '_A general review: no focus given._'}${earlierBoards(earlier)}${dismissedSection(dismissed)}

## Protocol
${loadStep(agent, 'review')}1. **Scope.** If the request names what to review (paths, a commit, a branch, a PR), review that. Otherwise review the **uncommitted changes**: staged, unstaged and untracked files (\`git status --porcelain\`, \`git diff HEAD\`; read untracked files whole). If there are none (or no git repository), do not pick a scope yourself: call \`${agent.tool('clarify')}\` with one point, "What should I review?", with options such as the last commit, the current branch against its base, or paths the user types, and END YOUR TURN.
2. **Review** for what the request asks; with no focus, correctness bugs first, then security, error handling, performance, maintainability. Read the surrounding code, not only the diff.${rules.map(r => `\n${r}`).join('')}
3. **Verify and filter.** Check every candidate against the code: drop what you cannot confirm, merge duplicates. Keep in \`findings\` what is worth the user's decision; put the rest in \`filtered\` with a short \`reason\`.
4. **Show the findings.** Call \`${agent.tool('findings')}\`, most important first: exact \`path\` and \`line\`/\`endLine\` in the current file (the pane shows that code), \`severity\`, \`explanation\`, a concrete failure \`scenario\`, fix \`options\` with implications, your \`recommendation\`, and \`isQuickFix\` for small mechanical fixes. END YOUR TURN. If the review found nothing worth showing, say so in your reply instead.
5. **Decisions** arrive as a message: fix (with the option chosen), not a bug, later, or discuss.
   - Findings to discuss: call \`${agent.tool('findings')}\` again with your answers in \`replies\` and, in \`findings\`, only the findings you changed (usually none: \`[]\`); the others keep their content. END YOUR TURN.
   - Otherwise draft the fixes: call \`${agent.tool('present')}\` (mode "full") as in a Storyboard plan: \`nodes\` are per-file sketches, each listing the finding ids it \`fixes\`. ${DRAFTS} One-line fixes go in \`quickFixes\` instead. \`story\` chapters walk through the fixes; \`edges\` and \`diagrams\` only where they help. Cover every finding to fix. END YOUR TURN.
6. **Revise.** Feedback lists notes by id (\`[n3]\`): ${revise(agent)}
7. **Implement only after approval**, then check each fixed finding against the code you wrote and call \`${agent.tool('verify')}\` with a result per finding id.

Keep finding ids stable (\`F1\`, \`F2\`…) across rounds.`
}
