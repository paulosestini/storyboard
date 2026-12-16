/**
 * The core on its own: whole storyboards with no Claude Code and no UI, on a host in memory.
 * Only the test runner comes from Claude Code.
 */
import { expect, test } from 'claude-code/testing'

import { createRuntime } from './board'
import type { Host } from './host'
import { storyboard } from './storyboard'
import { memoryHost } from './testing/memory-host'
import { toolDefinitions } from './tools'

/** A core as a host starts one: its own runtime each time. */
const start = (host: Host) => storyboard(host, createRuntime())

/** No note on the plan being written. */
const none = async () => ''

/** What only Claude Code's agent would understand. */
const CLAUDES = /claude|mcp__|toolsearch|\/storyboard|subagent|skill/i

const CLARIFY = {
  title: 'Deactivate users',
  points: [
    {
      id: 'P1',
      topic: 'Delete',
      question: 'Keep the row?',
      options: [{ label: 'Soft delete' }, { label: 'Hard delete' }],
    },
  ],
}

const PRESENT = {
  mode: 'full',
  title: 'Deactivate users',
  summary: 'A use case.',
  nodes: [
    {
      id: 'user',
      path: 'user.py',
      change: 'modify',
      title: 'deactivate()',
      draft: '@@ 1\n  class User:\n+     def deactivate(self): ...',
    },
  ],
}

const FINDINGS = {
  title: 'Review: retries',
  findings: [
    {
      id: 'F1',
      title: 'Swallowed error',
      severity: 'critical',
      path: 'user.py',
      line: 1,
      explanation: 'Lost.',
      options: [{ label: 'Raise' }],
      recommendation: 'Raise',
    },
    { id: 'F2', title: 'Magic number', severity: 'minor', path: 'user.py', line: 2, explanation: 'Unclear.' },
  ],
}

const project = () => new Map([['user.py', 'class User:\n    limit = 3\n']])

test('a plan goes from request to implemented', async () => {
  const { host, files, sent, events, notices } = memoryHost(project())
  const sb = start(host)
  expect((await sb.command('Deactivate users')).text).toContain('Robo will read your references')
  expect(sent.at(-1)).toContain('Call `sb.clarify`')

  expect(await sb.callTool('clarify', CLARIFY)).toEqual({ result: expect.stringContaining('clarification round 1') })
  await sb.decide.setAnswerChoice('P1', 'Soft delete')
  await sb.decide.sendAnswers()
  expect(sent.at(-1)).toContain('chose **Soft delete**')

  expect(JSON.stringify(await sb.callTool('present', PRESENT))).not.toContain('Warnings')
  await sb.decide.addNote({ kind: 'node', node: 'user' }, 'question', 'Which error?')
  await sb.decide.submitFeedback(async () => 'and log it')
  expect(sent.at(-1)).toContain('Which error?')
  expect(sent.at(-1)).toContain('and log it')

  await sb.callTool('present', {
    mode: 'patch',
    title: 'Deactivate users',
    noteResponses: [{ noteId: 'n1', status: 'addressed', reply: 'ValueError' }],
  })
  await sb.decide.approve(false, none)
  expect(sent.at(-1)).toContain('plan approved')
  expect(files.get('/boards/01-deactivate-users/approved-plan.md')).toContain('# Approved plan: Deactivate users')

  await sb.turnStarted('t1')
  await sb.fileWritten('/project/user.py')
  await sb.turnEnded('t1', true)
  expect((await host.state.plan.get()).phase).toBe('implemented')
  expect(notices.at(-1)).toContain('1 of 1 planned files written')
  expect(events.map(e => e.kind)).toEqual(['started', 'questions', 'drafts', 'feedback', 'drafts', 'approved'])
})

test('a review goes from findings to checked fixes', async () => {
  const { host, sent } = memoryHost(project())
  const sb = start(host)
  await sb.command('review the retries')
  await sb.callTool('findings', FINDINGS)
  await sb.decide.acceptRecommended()
  await sb.decide.setTriage('F2', t => ({ ...t, decision: 'discuss', text: 'is it?' }))
  await sb.decide.sendDecisions(async () => {})
  expect(sent.at(-1)).toContain('call `sb.findings` again')

  await sb.callTool('findings', { title: 'Review: retries', findings: [], replies: [{ id: 'F2', reply: 'Yes.' }] })
  await sb.decide.setTriage('F2', t => ({ ...t, decision: 'dismiss' }))
  await sb.decide.sendDecisions(async () => {})
  expect(sent.at(-1)).toContain('fix with **Raise**')

  await sb.callTool('present', { ...PRESENT, nodes: [{ ...PRESENT.nodes[0], fixes: ['F1'] }] })
  await sb.decide.approve(false, none)
  expect(sent.at(-1)).toContain(
    'check each fixed finding (F1) against it and call `sb.verify` with a result per finding.',
  )
  expect(await sb.callTool('verify', { results: [{ id: 'F1', status: 'resolved' }] })).toEqual({
    result: expect.stringContaining('Recorded 1 result'),
  })

  // The next review is told what the user dismissed.
  await sb.command('review')
  expect(sent.at(-1)).toContain('"Magic number"')
})

test('nothing of Claude Code reaches another agent', async () => {
  const { host, sent, notices } = memoryHost(project())
  const sb = start(host)
  const replies: unknown[] = [await sb.command(''), await sb.command('Deactivate users')]
  replies.push(await sb.callTool('clarify', CLARIFY))
  await sb.decide.sendAnswers()
  replies.push(await sb.callTool('present', PRESENT))
  await sb.decide.submitFeedback(async () => 'a note')
  await sb.turnStarted('t1')
  await sb.turnEnded('t1', true)
  replies.push(
    await sb.command('resume'),
    await sb.command('review'),
    await sb.callTool('findings', FINDINGS),
    await sb.callTool('verify', {}),
  )
  await sb.decide.acceptRecommended()
  await sb.decide.sendDecisions(async () => {})
  const said = [...sent, ...notices, JSON.stringify(replies), JSON.stringify(toolDefinitions(host.agent))]
  for (const text of said) expect(CLAUDES.exec(text)?.[0]).toBeUndefined()
})

test('a board comes back from disk in another host, and the agent is pointed at its file', async () => {
  const first = memoryHost(project())
  const sb = start(first.host)
  await sb.command('Deactivate users')
  await sb.callTool('present', PRESENT)
  await sb.decide.addNote({ kind: 'general' }, 'comment', 'unsent')
  first.advance(1000)
  await Promise.resolve()

  const second = memoryHost(first.files)
  const again = start(second.host)
  await again.sessionStarted(true)
  expect(second.notices.at(-1)).toContain('"Deactivate users" is in progress in this session. Run plan to reopen it.')
  const reply = await again.command('resume')
  expect(reply.context?.[0]).toContain('read `current-plan.md`')
  expect((await second.host.state.plan.get()).phase).toBe('review')
})

test('a call the core cannot use is refused, with the reason', async () => {
  const { host } = memoryHost()
  const sb = start(host)
  expect(await sb.callTool('clarify', {})).toEqual({ deny: 'clarify needs at least one point.' })
  expect(await sb.callTool('verify', { results: [] })).toEqual({
    deny: expect.stringContaining('verify is for a review'),
  })
})
