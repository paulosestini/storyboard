import type { ToolSpec } from 'claude-code'

import type { Board, BoardKind } from '../types'
import { isApprovedPhase } from './util'

export const CLARIFY_TOOL = 'mcp__storyboard__clarify'
export const PRESENT_TOOL = 'mcp__storyboard__present'
export const FINDINGS_TOOL = 'mcp__storyboard__findings'
export const VERIFY_TOOL = 'mcp__storyboard__verify'

/** How Claude treats each kind of note: the same words go in the protocol and in each feedback message. */
export const KIND_RULES = {
  comment: 'take it into account; changing the draft is optional; status "addressed".',
  question: 'answer it in the reply; change the draft only if it exposes a real problem.',
  change: 'change the draft ("addressed"), or keep it and explain why ("declined"); never ignore it.',
  elaborate: 'replace placeholders and simplified code with concrete code there (or in the whole file).',
} as const

const TOOLS: Record<BoardKind, string[]> = {
  plan: [CLARIFY_TOOL, PRESENT_TOOL],
  review: [CLARIFY_TOOL, FINDINGS_TOOL, PRESENT_TOOL, VERIFY_TOOL],
}

/**
 * The tools are deferred (no cost outside Storyboard runs). Claude loads them with its
 * first reads, in one message, instead of a round trip of their own.
 */
export const loadTools = (kind: BoardKind) =>
  `If their schemas are not in your context, load the tools in the same message as your first reads: ToolSearch \`select:${TOOLS[kind].join(',')}\`.`

/** The session's earlier storyboards, so a follow-up builds on what was already planned and built. */
export function earlierBoards(boards: Board[]): string {
  if (boards.length === 0) return ''
  const lines = boards.map(b => {
    const where = b.dir ? (isApprovedPhase(b.phase) ? `approved plan: \`${b.dir}/approved-plan.md\`` : `files: \`${b.dir}/\``) : ''
    return `- #${b.seq} ${b.kind === 'review' ? 'review ' : ''}"${b.title}": ${b.phase}${b.rounds ? `, ${b.rounds} round(s)` : ''}${where ? `; ${where}` : ''}`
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

const REVISE = `call \`${PRESENT_TOOL}\` with \`mode: "patch"\`: only the nodes, diagrams and chapters that changed (same ids; dropped ids in \`removed\`; \`edges\`, when sent, is the full list), a \`changes\` summary, and one \`noteResponses\` entry per note. What each note kind expects:
${noteKinds()}
   Use "needs-discussion" when a note can't be settled without the user; say what you need in the reply.`

export function protocol(request: string, earlier: Board[] = []): string {
  return `# Storyboard session

Plan the change below with the user in the Storyboard pane before any code is written. Follow this protocol strictly.

## The request
${request}${earlierBoards(earlier)}

## Protocol
0. **Load the tools.** ${loadTools('plan')}
1. **Understand.** Read every reference the request mentions and the code it touches. Do not edit any file.
2. **Clarify.** Call \`${CLARIFY_TOOL}\` with the points to settle: ambiguities, design choices with real trade-offs, risks, assumptions. Ask only what changes the solution; give each point \`why\`, concrete \`options\` with implications, and your \`recommendation\`. END YOUR TURN: the answers arrive as the next message. Repeat (settled points in \`agreed\`) until there is consensus.
3. **Present drafts.** Call \`${PRESENT_TOOL}\` with \`mode: "full"\`:
   - \`nodes\`: one per file to add, modify or delete. ${DRAFTS} Put the important choices in \`keyDecisions\` and what could go wrong in \`risks\`.
   - \`edges\`: \`{from, to, label}\`: the change in \`from\` is why \`to\` changes. The pane draws them as a cause→effect tree.
   - \`diagrams\` (optional): architecture or flows, under about 12 nodes.
   - \`story\`: 3-8 ordered chapters, from the why to the details, each focused on node/diagram ids.
   END YOUR TURN.
4. **Revise.** Feedback lists notes by id (\`[n3]\`), each on draft lines, a diagram element, a file or the plan. If something needs discussion, call \`${CLARIFY_TOOL}\` again. Otherwise ${REVISE}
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

export function reviewProtocol(request: string, earlier: Board[] = [], dismissed: Dismissed[] = []): string {
  return `# Storyboard review

Review the code, then plan the fixes with the user in the Storyboard pane before any code is changed. Follow this protocol strictly.

## The request
${request.trim() || '_A general review: no focus given._'}${earlierBoards(earlier)}${dismissedSection(dismissed)}

## Protocol
0. **Load the tools.** ${loadTools('review')}
1. **Scope.** If the request names what to review (paths, a commit, a branch, a PR), review that. Otherwise review the **uncommitted changes**: staged, unstaged and untracked files (\`git status --porcelain\`, \`git diff HEAD\`; read untracked files whole). If there are none (or no git repository), do not pick a scope yourself: call \`${CLARIFY_TOOL}\` with one point, "What should I review?", with options such as the last commit, the current branch against its base, or paths the user types, and END YOUR TURN.
2. **Review** for what the request asks; with no focus, correctness bugs first, then security, error handling, performance, maintainability. Read the surrounding code, not only the diff.
   - Review it yourself. Spawn subagents (the Agent tool) ONLY if the request asks for agents or a parallel/multi-agent review.
   - Do not use skills (such as code-review) unless the request names one.
3. **Verify and filter.** Check every candidate against the code: drop what you cannot confirm, merge duplicates. Keep in \`findings\` what is worth the user's decision; put the rest in \`filtered\` with a short \`reason\`.
4. **Show the findings.** Call \`${FINDINGS_TOOL}\`, most important first: exact \`path\` and \`line\`/\`endLine\` in the current file (the pane shows that code), \`severity\`, \`explanation\`, a concrete failure \`scenario\`, fix \`options\` with implications, your \`recommendation\`, and \`isQuickFix\` for small mechanical fixes. END YOUR TURN. If the review found nothing worth showing, say so in your reply instead.
5. **Decisions** arrive as a message: fix (with the option chosen), not a bug, later, or discuss.
   - Findings to discuss: call \`${FINDINGS_TOOL}\` again with your answers in \`replies\` and, in \`findings\`, only the findings you changed (usually none: \`[]\`); the others keep their content. END YOUR TURN.
   - Otherwise draft the fixes: call \`${PRESENT_TOOL}\` (mode "full") as in a Storyboard plan: \`nodes\` are per-file sketches, each listing the finding ids it \`fixes\`. ${DRAFTS} One-line fixes go in \`quickFixes\` instead. \`story\` chapters walk through the fixes; \`edges\` and \`diagrams\` only where they help. Cover every finding to fix. END YOUR TURN.
6. **Revise.** Feedback lists notes by id (\`[n3]\`): ${REVISE}
7. **Implement only after approval**, then check each fixed finding against the code you wrote and call \`${VERIFY_TOOL}\` with a result per finding id.

Keep finding ids stable (\`F1\`, \`F2\`…) across rounds.`
}

const stringList = { type: 'array', items: { type: 'string' } }

const edgeSchema = {
  type: 'object',
  properties: {
    from: { type: 'string' },
    to: { type: 'string' },
    label: { type: 'string', description: 'Why `to` changes because of `from`, in a few words.' },
  },
  required: ['from', 'to'],
}

export const CLARIFY_SPEC: ToolSpec = {
  name: 'clarify',
  description:
    'Storyboard: show the user the points to settle before drafting a solution. Opens the Storyboard pane on the clarification view, where the user picks options and writes answers. Returns at once; END YOUR TURN after calling it, and the answers arrive as the next user message.',
  isDeferred: true,
  inputSchema: {
    type: 'object',
    properties: {
      title: { type: 'string', description: 'Short name of the plan, e.g. "Deactivate users".' },
      context: { type: 'string', description: 'Markdown: what you understood and read, in a few lines.' },
      points: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            id: { type: 'string', description: 'Stable id, e.g. "P1".' },
            topic: { type: 'string', description: 'A few words.' },
            question: { type: 'string' },
            why: { type: 'string', description: 'Why it matters for the solution.' },
            options: {
              type: 'array',
              items: {
                type: 'object',
                properties: { label: { type: 'string' }, implication: { type: 'string' } },
                required: ['label'],
              },
            },
            recommendation: { type: 'string', description: 'The label of the option you recommend, or your advice.' },
          },
          required: ['id', 'topic', 'question'],
        },
      },
      agreed: {
        type: 'array',
        description: 'Points settled so far, kept as the decision log.',
        items: {
          type: 'object',
          properties: { id: { type: 'string' }, decision: { type: 'string' } },
          required: ['id', 'decision'],
        },
      },
    },
    required: ['title', 'points'],
  },
}

export const PRESENT_SPEC: ToolSpec = {
  name: 'present',
  description:
    'Storyboard: show the user the drafted solution as a story: per-file drafts (sketches with placeholders, not full code), how the changes drive each other, optional diagrams and ordered chapters. Use mode "full" the first time and "patch" for revisions (only what changed, plus noteResponses). Returns at once; END YOUR TURN after calling it, and the feedback or approval arrives as the next user message.',
  isDeferred: true,
  inputSchema: {
    type: 'object',
    properties: {
      mode: { type: 'string', enum: ['full', 'patch'] },
      title: { type: 'string' },
      summary: { type: 'string', description: 'Markdown: the solution in two to four sentences.' },
      changes: { type: 'string', description: 'Patch mode: markdown summary of what changed since the last round, and why.' },
      nodes: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            path: { type: 'string', description: 'File path relative to the project root.' },
            change: { type: 'string', enum: ['add', 'modify', 'delete'] },
            title: { type: 'string', description: 'What changes in this file, in a few words.' },
            summary: { type: 'string' },
            keyDecisions: stringList,
            risks: stringList,
            language: { type: 'string', description: 'Highlighter language id, e.g. "python".' },
            draft: {
              type: 'string',
              description: 'The sketch. Line prefixes: "+ " new, "- " removed, "  " (two spaces) existing context, verbatim from the file and kept short, "… " elided. For an existing file, start each hunk with "@@ <line>": the line in the current file where it starts. Placeholders as TODO(draft): <what is left open>.',
            },
            fixes: { ...stringList, description: 'Review boards: the finding ids this change fixes.' },
          },
          required: ['id', 'path', 'change', 'title', 'draft'],
        },
      },
      quickFixes: {
        type: 'array',
        description: 'Review boards: findings fixed in a line or two, with no draft.',
        items: {
          type: 'object',
          properties: {
            finding: { type: 'string' },
            path: { type: 'string' },
            description: { type: 'string', description: 'What will be changed, in one line.' },
          },
          required: ['finding', 'path', 'description'],
        },
      },
      edges: { type: 'array', items: edgeSchema },
      diagrams: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            title: { type: 'string' },
            caption: { type: 'string' },
            nodes: {
              type: 'array',
              items: {
                type: 'object',
                properties: { id: { type: 'string' }, label: { type: 'string' }, group: { type: 'string' } },
                required: ['id', 'label'],
              },
            },
            edges: { type: 'array', items: edgeSchema },
          },
          required: ['id', 'title', 'nodes', 'edges'],
        },
      },
      story: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            title: { type: 'string' },
            narrative: { type: 'string', description: 'Markdown, a short paragraph or a few bullets.' },
            focus: { ...stringList, description: 'Node and diagram ids this chapter is about.' },
          },
          required: ['id', 'title', 'narrative'],
        },
      },
      removed: { ...stringList, description: 'Patch mode: ids of nodes, diagrams or chapters to drop.' },
      noteResponses: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            noteId: { type: 'string' },
            status: { type: 'string', enum: ['addressed', 'declined', 'needs-discussion'] },
            reply: { type: 'string' },
          },
          required: ['noteId', 'status', 'reply'],
        },
      },
    },
    required: ['mode', 'title'],
  },
}

const optionSchema = {
  type: 'array',
  items: {
    type: 'object',
    properties: { label: { type: 'string' }, implication: { type: 'string' } },
    required: ['label'],
  },
}

export const FINDINGS_SPEC: ToolSpec = {
  name: 'findings',
  description:
    'Storyboard review: show the user the review findings to decide on (fix with a chosen option, not a bug, later, discuss), and what was filtered out. Call again with `replies` to answer findings the user wants to discuss. Returns at once; END YOUR TURN after calling it, and the decisions arrive as the next user message.',
  isDeferred: true,
  inputSchema: {
    type: 'object',
    properties: {
      title: { type: 'string', description: 'Short name of the review, e.g. "Review: payment retries".' },
      scope: { type: 'string', description: 'What was reviewed, e.g. "uncommitted changes (4 files)".' },
      focus: { type: 'string', description: 'What the review looked for, if the user said.' },
      summary: { type: 'string', description: 'Markdown: the overall picture in two to four sentences.' },
      reviewedBy: { type: 'string', description: '"Claude", or the agents that took part.' },
      findings: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            id: { type: 'string', description: 'Stable id, e.g. "F1".' },
            title: { type: 'string', description: 'The issue in a few words.' },
            severity: { type: 'string', enum: ['critical', 'important', 'minor'] },
            category: { type: 'string', description: 'e.g. correctness, security, performance, error handling.' },
            confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
            path: { type: 'string', description: 'File path relative to the project root.' },
            line: { type: 'number', description: 'First line of the issue in the current file.' },
            endLine: { type: 'number', description: 'Last line of the issue (same as line for one line).' },
            explanation: { type: 'string', description: 'Markdown: what is wrong and why it matters.' },
            scenario: { type: 'string', description: 'Concrete inputs or state and what goes wrong.' },
            options: { ...optionSchema, description: 'Ways to fix it, with their implications.' },
            recommendation: { type: 'string', description: 'The label of the option you recommend, or your advice.' },
            isQuickFix: { type: 'boolean', description: 'A small mechanical fix that needs no sketch.' },
          },
          required: ['id', 'title', 'severity', 'path', 'explanation'],
        },
      },
      filtered: {
        type: 'array',
        description: 'Candidates left out, so the user can see them and promote one.',
        items: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            title: { type: 'string' },
            severity: { type: 'string', enum: ['critical', 'important', 'minor'] },
            path: { type: 'string' },
            line: { type: 'number' },
            reason: { type: 'string', description: 'Why it was left out.' },
          },
          required: ['id', 'title', 'reason'],
        },
      },
      replies: {
        type: 'array',
        description: 'Answers to findings the user asked to discuss.',
        items: {
          type: 'object',
          properties: { id: { type: 'string' }, reply: { type: 'string' } },
          required: ['id', 'reply'],
        },
      },
    },
    required: ['title', 'findings'],
  },
}

export const VERIFY_SPEC: ToolSpec = {
  name: 'verify',
  description:
    'Storyboard review: after implementing the approved fixes, report for each fixed finding whether the code now resolves it. The pane marks each finding resolved or still open.',
  isDeferred: true,
  inputSchema: {
    type: 'object',
    properties: {
      results: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            id: { type: 'string', description: 'The finding id.' },
            status: { type: 'string', enum: ['resolved', 'open'] },
            note: { type: 'string', description: 'How it was resolved, or what is left.' },
          },
          required: ['id', 'status'],
        },
      },
    },
    required: ['results'],
  },
}
