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
  nodes: [{ id: 'user', path: 'user.py', change: 'modify', title: 'deactivate()', draft: '+ def deactivate(self): ...' }],
}

const FINDINGS = {
  title: 'Review: retries',
  findings: [{ id: 'F1', title: 'Swallowed error', severity: 'critical', path: 'user.py', line: 1, explanation: 'Lost.', recommendation: 'Raise' }],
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
async function pane(tool: 'present' | 'findings', args: ToolInput) {
  const memory = memoryHost(new Map([['user.py', 'class User:\n    limit = 3\n']]))
  const ui: UiState = { view: lateSlot<View>(EMPTY_VIEW), viewing: lateSlot<Saved | null>(null) }
  const rt = createUiRuntime()
  const host = { ...memory.host, changed: (event: Parameters<typeof memory.host.changed>[0]) => onBoardEvent(ui, rt, event) }
  const sb = storyboard(host, createRuntime())
  await sb.command(tool === 'findings' ? 'review' : 'Deactivate users')
  await sb.callTool(tool, args)
  const act = controller(sb, host, ui, rt, async () => {}).actions(false)
  return { ...memory, host, ui, sb, act }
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
  act.approveConfirmed(true)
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
  act.approveConfirmed(false)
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
