/**
 * The controller over a host in memory: what a press does while something else is still under
 * way, such as a keystroke on its way to the state or a file being written.
 */
import { expect, test } from 'claude-code/testing'

import { createRuntime } from '../core/board'
import type { ToolInput } from '../core/calls'
import type { Slot } from '../core/host'
import { storyboard } from '../core/storyboard'
import { memoryHost } from '../core/testing/memory-host'
import type { Saved } from '../core/types'
import { controller, createUiRuntime, onBoardEvent } from './controller'
import { EMPTY_VIEW, type UiState, type View } from './view'

const PRESENT = {
  mode: 'full',
  title: 'Deactivate users',
  summary: 'A use case.',
  nodes: [
    { id: 'user', path: 'user.py', change: 'modify', title: 'deactivate()', draft: '+ def deactivate(self): ...' },
  ],
}

const CLARIFY = {
  title: 'Deactivate users',
  points: [{ id: 'P1', topic: 'Delete', question: 'Keep the row?', options: [{ label: 'Soft delete' }] }],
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
      recommendation: 'Raise',
    },
  ],
}

/** Lets everything already under way finish. */
const settle = async () => {
  for (let i = 0; i < 100; i++) await Promise.resolve()
}

/** A slot whose writes land a moment after they are made, as an application's may. */
function lateSlot<T>(initial: T): Slot<T> {
  let value = initial
  return {
    get: async () => value,
    update: async fn => {
      await Promise.resolve()
      value = fn(value)
    },
  }
}

/** A pane on a board made by `tool`: its actions, and the host behind it. */
async function pane(tool: 'clarify' | 'present' | 'findings', args: ToolInput) {
  const memory = memoryHost(new Map([['user.py', 'class User:\n    limit = 3\n']]))
  const ui: UiState = { view: lateSlot<View>(EMPTY_VIEW), viewing: lateSlot<Saved | null>(null) }
  const rt = createUiRuntime()
  const host = {
    ...memory.host,
    changed: (event: Parameters<typeof memory.host.changed>[0]) => onBoardEvent(ui, rt, event),
  }
  const sb = storyboard(host, createRuntime())
  await sb.command(tool === 'findings' ? 'review' : 'Deactivate users')
  await sb.callTool(tool, args)
  const { actions } = controller(sb, host, ui, rt, async () => {})
  return { ...memory, host, ui, sb, act: actions(false), readOnlyAct: actions(true) }
}

test('the last keys typed before Submit go with the note', async () => {
  const { act, sent } = await pane('present', PRESENT)
  act.toggleGeneralNote()
  await settle()
  act.setGeneralText('log it, and tell the user')
  act.submitFeedback()
  await settle()
  expect(sent.at(-1)).toContain('log it, and tell the user')
})

test('the last keys typed before Approve with notes go with the note', async () => {
  const { act, sent } = await pane('present', PRESENT)
  act.toggleGeneralNote()
  await settle()
  act.setGeneralText('log it, and tell the user')
  act.approveConfirmed(1, true)
  await settle()
  expect(sent.at(-1)).toContain('log it, and tell the user')
})

test('the last keys typed before Send decisions go with the comment', async () => {
  const { act, sb, sent } = await pane('findings', FINDINGS)
  await sb.decide.setTriage('F1', t => ({ ...t, decision: 'fix' }))
  act.openComment('F1')
  await settle()
  act.setCommentText('retry only idempotent calls')
  act.sendDecisions()
  await settle()
  expect(sent.at(-1)).toContain('retry only idempotent calls')
})

test('a file opened while the approval is being saved stays open', async () => {
  const { act, host, ui } = await pane('present', PRESENT)
  const write = host.files.write
  let finish = () => {}
  const isFinished = new Promise<void>(resolve => {
    finish = resolve
  })
  host.files.write = async (path, text) => {
    if (path.endsWith('plan.json')) await isFinished
    await write(path, text)
  }
  act.approveConfirmed(1)
  await settle()
  expect((await host.state.plan.get()).phase).toBe('approved')
  act.openNode('user')
  await settle()
  finish()
  await settle()
  expect((await ui.view.get()).screen).toBe('node')
})

test('nothing is added to the current board while an earlier one is open', async () => {
  const { act, host, ui } = await pane('present', PRESENT)
  const plan = await host.state.plan.get()
  await ui.viewing.update(() => ({ plan, notes: [], answers: {}, built: [], triage: {} }))
  act.addNote({ kind: 'general' }, 'a note')
  act.toggleElaborate('user')
  await settle()
  expect(await host.state.notes.get()).toEqual([])
})

test('the last keys typed before Add note are in the note', async () => {
  const { act, host } = await pane('present', PRESENT)
  act.toggleGeneralNote()
  await settle()
  act.setGeneralText('log it, and tell the user')
  act.commitGeneral()
  await settle()
  act.setNoteKind('question')
  act.setNoteText('which error?')
  act.commitNote({ kind: 'node', node: 'user' })
  await settle()
  expect((await host.state.notes.get()).map(n => [n.kind, n.text])).toEqual([
    ['comment', 'log it, and tell the user'],
    ['question', 'which error?'],
  ])
})

test('the last keys typed before Save are in the comment', async () => {
  const { act, host } = await pane('findings', FINDINGS)
  act.openComment('F1')
  await settle()
  act.setCommentText('retry only idempotent calls')
  act.saveComment()
  await settle()
  expect((await host.state.triage.get()).F1?.text).toBe('retry only idempotent calls')
})

test('pressing a send button twice, or two of them at once, sends one message', async () => {
  const answers = await pane('clarify', CLARIFY)
  const asked = answers.sent.length
  answers.act.sendAnswers()
  answers.act.sendAnswers()
  await settle()
  expect(answers.sent.length - asked).toBe(1)

  const notes = await pane('present', PRESENT)
  await notes.sb.decide.addNote({ kind: 'general' }, 'comment', 'log it')
  const before = notes.sent.length
  notes.act.submitFeedback()
  notes.act.submitFeedback()
  notes.act.approveConfirmed(1, true)
  await settle()
  expect(notes.sent.length - before).toBe(1)
  expect(notes.sent.at(-1)).toContain('log it')

  const plan = await pane('present', PRESENT)
  const unapproved = plan.sent.length
  plan.act.approveConfirmed(1)
  plan.act.approveConfirmed(1)
  await settle()
  expect(plan.sent.length - unapproved).toBe(1)

  const review = await pane('findings', FINDINGS)
  await review.sb.decide.setTriage('F1', t => ({ ...t, decision: 'fix' }))
  const undecided = review.sent.length
  review.act.sendDecisions()
  review.act.sendDecisions()
  await settle()
  expect(review.sent.length - undecided).toBe(1)
})

test('a send that failed can be tried again', async () => {
  const { host, sb, sent } = await pane('present', PRESENT)
  await sb.decide.addNote({ kind: 'general' }, 'comment', 'log it')
  const before = sent.length
  const { visited } = host.state
  host.state.visited = { ...visited, get: () => Promise.reject(new Error('gone')) }
  await sb.decide.submitFeedback(async () => '').catch(() => {})
  host.state.visited = visited
  await sb.decide.submitFeedback(async () => 'again')
  expect(sent.length - before).toBe(1)
})

test('the file tree stays through a new round, and a new storyboard opens on the map', async () => {
  const { act, sb, ui } = await pane('present', PRESENT)
  expect((await ui.view.get()).filesAs).toBe('map')
  act.showFilesAs('tree')
  await settle()
  await sb.callTool('present', { ...PRESENT, mode: 'patch' })
  expect((await ui.view.get()).filesAs).toBe('tree')
  await sb.command('Another change')
  expect((await ui.view.get()).filesAs).toBe('map')
})

/** Leaves the current board on the file tree and its second chapter, with a note on the plan half typed. */
const OWN = { filesAs: 'tree', chapter: 1, generalText: 'half typed', composeGeneral: true }
async function useBoard(act: Awaited<ReturnType<typeof pane>>['act']) {
  act.showFilesAs('tree')
  act.setChapter(1)
  act.toggleGeneralNote()
  act.setGeneralText('half typed')
  await settle()
}

/** Opens storyboard #1 from a later one: it starts on the map, with nothing typed. */
async function openFirst({ act, ui }: Awaited<ReturnType<typeof pane>>) {
  act.openBoard(1)
  await settle()
  expect(await ui.viewing.get()).not.toBe(null)
  expect(await ui.view.get()).toMatchObject({ filesAs: 'map', chapter: 0, generalText: '' })
}

test('what arrives while an earlier storyboard is open finds the view of the current one', async () => {
  const p = await pane('present', PRESENT)
  const { act, sb, ui } = p
  await sb.command('Another change')
  await sb.callTool('present', { ...PRESENT, title: 'Another change' })
  await useBoard(act)

  await openFirst(p)
  await sb.callTool('clarify', CLARIFY)
  expect(await ui.view.get()).toMatchObject({ ...OWN, screen: 'clarify' })
  // Back, pressed just as the questions arrived: there is nothing left to go back from.
  act.closeBoard()
  await settle()
  expect(await ui.view.get()).toMatchObject({ ...OWN, screen: 'clarify' })

  // A new round starts over, but for how the files are listed.
  await openFirst(p)
  await sb.callTool('present', { ...PRESENT, title: 'Another change' })
  expect(await ui.view.get()).toMatchObject({ screen: 'story', filesAs: 'tree', chapter: 0, generalText: '' })
})

test('findings that arrive while an earlier storyboard is open find the view of the current one', async () => {
  const p = await pane('present', PRESENT)
  const { act, sb, ui } = p
  await sb.command('review')
  await sb.callTool('findings', FINDINGS)
  await useBoard(act)

  await openFirst(p)
  await sb.callTool('findings', FINDINGS)
  expect(await ui.view.get()).toMatchObject({ ...OWN, screen: 'findings' })
  act.closeBoard()
  await settle()
  expect(await ui.view.get()).toMatchObject({ ...OWN, screen: 'findings' })
})

test('picking the current storyboard in the list keeps its chapter, typed note and file tree', async () => {
  const { act, host, ui } = await pane('present', PRESENT)
  await useBoard(act)
  act.go('list')
  await settle()
  act.openBoard((await host.state.plan.get()).seq)
  await settle()
  expect(await ui.view.get()).toMatchObject({ ...OWN, screen: 'story' })
})

test('an earlier storyboard, read-only, can switch to the file tree, and the current one keeps its own view', async () => {
  const p = await pane('present', PRESENT)
  const { act, readOnlyAct, sb, ui } = p
  await sb.command('Another change')
  await sb.callTool('present', { ...PRESENT, title: 'Another change' })
  await openFirst(p)
  readOnlyAct.showFilesAs('tree')
  await settle()
  expect((await ui.view.get()).filesAs).toBe('tree')
  act.closeBoard()
  await settle()
  expect(await ui.viewing.get()).toBe(null)
  expect((await ui.view.get()).filesAs).toBe('map')
})
