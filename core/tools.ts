/** The tools the agent calls, as plain JSON Schema: any tool API can register them. */
import type { AgentProfile, ToolName } from './agent'

export type ToolDefinition = {
  name: ToolName
  description: string
  inputSchema: Record<string, unknown>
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

const CLARIFY: ToolDefinition = {
  name: 'clarify',
  description:
    'Storyboard: show the user the points to settle before drafting a solution. Opens the Storyboard pane on the clarification view, where the user picks options and writes answers. Returns at once; END YOUR TURN after calling it, and the answers arrive as the next user message.',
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

const PRESENT: ToolDefinition = {
  name: 'present',
  description:
    'Storyboard: show the user the drafted solution as a story: per-file drafts (sketches with placeholders, not full code), how the changes drive each other, optional diagrams and ordered chapters. Use mode "full" the first time and "patch" for revisions (only what changed, plus noteResponses). Returns at once; END YOUR TURN after calling it, and the feedback or approval arrives as the next user message.',
  inputSchema: {
    type: 'object',
    properties: {
      mode: { type: 'string', enum: ['full', 'patch'] },
      title: { type: 'string' },
      summary: { type: 'string', description: 'Markdown: the solution in two to four sentences.' },
      changes: {
        type: 'string',
        description: 'Patch mode: markdown summary of what changed since the last round, and why.',
      },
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
              description:
                'The sketch. Line prefixes: "+ " new, "- " removed, "  " (two spaces) existing context, verbatim from the file and kept short, "… " elided. For an existing file, start each hunk with "@@ <line>": the line in the current file where it starts. Placeholders as TODO(draft): <what is left open>.',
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

const findings = (agent: AgentProfile): ToolDefinition => ({
  name: 'findings',
  description:
    'Storyboard review: show the user the review findings to decide on (fix with a chosen option, not a bug, later, discuss), and what was filtered out. Call again with `replies` to answer findings the user wants to discuss. Returns at once; END YOUR TURN after calling it, and the decisions arrive as the next user message.',
  inputSchema: {
    type: 'object',
    properties: {
      title: { type: 'string', description: 'Short name of the review, e.g. "Review: payment retries".' },
      scope: { type: 'string', description: 'What was reviewed, e.g. "uncommitted changes (4 files)".' },
      focus: { type: 'string', description: 'What the review looked for, if the user said.' },
      summary: { type: 'string', description: 'Markdown: the overall picture in two to four sentences.' },
      reviewedBy: { type: 'string', description: `"${agent.name}", or the agents that took part.` },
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
})

const VERIFY: ToolDefinition = {
  name: 'verify',
  description:
    'Storyboard review: after implementing the approved fixes, report for each fixed finding whether the code now resolves it. The pane marks each finding resolved or still open.',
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

export const toolDefinitions = (agent: AgentProfile): ToolDefinition[] => [CLARIFY, PRESENT, findings(agent), VERIFY]
