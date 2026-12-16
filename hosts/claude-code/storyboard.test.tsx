import { expect, mock, test } from 'claude-code/testing'

import { parseLine } from '../../core/plan'
import { field, forgetFields, startDrawing } from '../../ui/fields'
import { layers, layoutDiagram } from '../../ui/layout'

/** Picks draft lines `from`–`to` in a file's lines region: down on the first, drag, up on the last. */
// The test kit's own types are generic over every surface.
async function pick(ui: any, node: string, from: number, to = from, shift = false) {
  const at = { in: `lines:${node}`, button: 'left' as const, x: 3, ...(shift ? { shift: true as const } : {}) }
  await ui.pointer({ ...at, type: 'down', y: from - 1 })
  if (to !== from) await ui.pointer({ ...at, type: 'move', y: to - 1 })
  await ui.pointer({ ...at, type: 'up', y: to - 1 })
}

const PANE = {
  plugin: 'storyboard',
  component: 'Pane',
  requestId: 'storyboard',
  props: {
    title: 'Storyboard',
    isFocused: true,
    bodyColumns: 90,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 40 },
    view: {},
  },
} as const

const CLARIFY = {
  tool: 'mcp__storyboard__clarify' as const,
  title: 'Deactivate users',
  context: 'Users need a deactivate use case.',
  points: [
    {
      id: 'P1',
      topic: 'Soft vs hard delete',
      question: 'Keep the row?',
      why: 'Orders reference users.',
      options: [{ label: 'Soft delete', implication: 'keep row' }, { label: 'Hard delete' }],
      recommendation: 'Soft delete',
    },
  ],
}

const PRESENT = {
  tool: 'mcp__storyboard__present' as const,
  mode: 'full',
  title: 'Deactivate users',
  summary: 'Add a deactivate use case.',
  nodes: [
    {
      id: 'domain-user',
      path: 'domain/user.py',
      change: 'modify',
      title: 'deactivate() use case',
      keyDecisions: ['Soft delete'],
      risks: ['Pending payments'],
      language: 'python',
      draft: '  class User:\n+ def deactivate(self, at):\n+     TODO(draft): which error?\n…',
    },
    {
      id: 'ds-user',
      path: 'datasource/user.py',
      change: 'modify',
      title: 'persist deactivated_at',
      draft: '+ def save_deactivation(user): ...',
    },
  ],
  edges: [{ from: 'domain-user', to: 'ds-user', label: 'persist deactivated_at' }],
  diagrams: [
    {
      id: 'arch',
      title: 'Layers',
      nodes: [
        { id: 'dom', label: 'Domain' },
        { id: 'ds', label: 'Datasource' },
      ],
      edges: [{ from: 'dom', to: 'ds', label: 'uses' }],
    },
  ],
  story: [{ id: 'c1', title: 'The rule lives in the domain', narrative: 'Start here.', focus: ['domain-user'] }],
}

// The test kit's own types are generic over every surface.
function engine(
  on: any,
  opts: {
    disk?: Map<string, string>
    sessionId?: string
    surfaces?: string[]
    denied?: string[]
    unreadable?: string[]
  } = {},
) {
  const disk = opts.disk ?? new Map<string, string>()
  const sessionId = opts.sessionId ?? 'sess-1'
  const clock = mock.clock(on)
  const sent: string[] = []
  const writes: { path: string; text: string }[] = []
  on('command.register', () => ({ value: { command: 'storyboard' } }))
  const tools: string[] = []
  on('tool.register', (_: unknown, e: { name: string }) => {
    tools.push(e.name)
    return { value: { tool: `mcp__storyboard__${e.name}` } }
  })
  const opens: { backgroundColor?: string }[] = []
  on('ui.open', (_: unknown, e: { backgroundColor?: string }) => {
    opens.push(e)
    return { value: { isPlaced: true } }
  })
  on('ui.status', () => ({ value: undefined }))
  on('ui.toast', () => ({ value: undefined }))
  on('fs.write', (_: unknown, e: { path: string; text: string }) => {
    writes.push(e)
    disk.set(e.path, e.text)
    return { value: undefined }
  })
  on('prompt.submit', (_: unknown, e: { text: string }) => {
    sent.push(e.text)
    return { text: e.text }
  })
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  // The session's folder beside its transcript, and an in-memory disk shared across sessions.
  on('session.id', () => ({ value: sessionId }))
  on('session.info', () => ({ value: { transcriptPath: `/home/u/.claude/projects/proj/${sessionId}.jsonl` } }))
  on('session.surfaces', () => ({ value: opts.surfaces ?? ['terminal'] }))
  on('fs.exists', (_: unknown, e: { path: string }) => ({
    value: disk.has(e.path) || [...disk.keys()].some(k => k.startsWith(`${e.path}/`)),
  }))
  on('fs.list', (_: unknown, e: { path: string }) => {
    const names = new Set<string>()
    for (const k of disk.keys()) {
      const rest = k.startsWith(`${e.path}/`) ? k.slice(e.path.length + 1) : ''
      if (rest.includes('/')) names.add(rest.split('/')[0]!)
    }
    return { value: [...names].map(name => ({ name, kind: 'dir', size: 0, mtimeMs: 0, isLink: false })) }
  })
  on('fs.stat', (_: unknown, e: { path: string }) => {
    const key = [...disk.keys()].find(k => e.path === k || e.path.endsWith(`/${k}`))
    if (opts.unreadable?.includes(key ?? '')) return { deny: `$.fs.stat(${e.path}) failed: EACCES` }
    // Refused, not thrown: a hook that throws is skipped, and the plugin would get another error.
    if (key === undefined) return { deny: `$.fs.stat(${e.path}) failed: ENOENT` }
    return { value: { kind: 'file', size: disk.get(key)!.length, mtimeMs: 1, isLink: false } }
  })
  on('session.root', () => ({ value: '/work' }))
  // Project files are keyed by their relative path; the engine hands hooks absolute ones.
  const reads: string[] = []
  /** The commands that reached the engine. */
  const ran: string[] = []
  on('fs.read', (_: unknown, e: { path: string }) => {
    reads.push(e.path)
    const key = [...disk.keys()].find(k => e.path === k || e.path.endsWith(`/${k}`))
    if (key === undefined) throw new Error(`ENOENT: ${e.path}`)
    return { value: disk.get(key)! }
  })
  on('session.cwd', () => ({ value: '/work' }))
  // The user's permission rules: Claude may read the project, except what `denied` names.
  on('tool.check', (_: unknown, e: { tool: string; input: { file_path: string } }) => ({
    decision: e.tool === 'Read' && opts.denied?.includes(e.input.file_path) ? 'deny' : 'allow',
  }))
  on('tool.call', (_: unknown, e: { command?: string }) => {
    ran.push(e.command ?? '')
    return e.command?.includes('fail') ? { isError: true, result: 'exit 1' } : { result: {} }
  })
  on('turn.start', (_: unknown, e: { turnId: string }) => ({ turnId: e.turnId }))
  on('turn.complete', (_: unknown, e: { answer: string }) => ({ text: e.answer }))
  return { sent, writes, reads, ran, clock, opens, disk, tools }
}

// ---------- helpers ----------

// The test kit's own types are generic over every surface.
type Any = any

/** Runs `/storyboard <args>` from the composer. */
const run = ($: Any, args: string): Promise<{ text?: string; context?: string[] }> =>
  $.command.run({
    command: 'storyboard',
    args,
    origin: { kind: 'composer' },
    presentation: { layout: 'fullscreen', columns: 200 },
  })

/** A main turn that starts and ends with an answer. */
async function turn($: Any, turnId: string) {
  await $.turn.start({ text: '', turnId })
  await $.turn.complete({ reason: 'answer', answer: '', durationMs: 1, isAborted: false, turnId })
}

/** Finds a Text (in a Client region with `scope`), or fails naming what is missing. */
async function must(ui: Any, text: RegExp | string, scope?: string) {
  const found = await ui.find({ type: 'Text', text, ...(scope ? { in: scope } : {}) })
  if (!found) throw new Error(`no text ${text}${scope ? ` in ${scope}` : ''}`)
}

async function none(ui: Any, text: RegExp | string, scope?: string) {
  const found = await ui.find({ type: 'Text', text, ...(scope ? { in: scope } : {}) })
  if (found) throw new Error(`unexpected text ${text}${scope ? ` in ${scope}` : ''}`)
}

/** The drawn Input named `id`; its key also counts its openings (`note-text#3`). */
async function input(ui: Any, id: string) {
  const all = await ui.findAll({ type: 'Input' })
  return all.find((i: Any) => new RegExp(`(^|:)${id}(:[^#]*)?#\\d+$`).test(i.props.key))
}

/** Types `text` into the Input named `id`: Enter by default, or one `change`. */
async function enter(ui: Any, id: string, text: string, kind: 'change' | 'submit' = 'submit') {
  const found = await input(ui, id)
  if (!found) throw new Error(`no input ${id}`)
  return ui.input({ key: found.props.key, text, kind })
}

const call = ($: Any, input: unknown): Promise<{ result?: string; deny?: string }> => $.tool.call(input)

// ---------- plans ----------

test('clarify answers reach Claude', async ($, on) => {
  const { sent, writes, clock } = engine(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.tool.call(CLARIFY)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await must(ui, /Soft vs hard delete/)
  await ui.press({ key: 'opt:P1:0' })
  await enter(ui, 'P1', 'keep it for audits', 'change')
  await ui.press({ key: 'send-answers' })
  await clock.advance(100)
  expect(sent.at(-1)).toContain('chose **Soft delete**; says: keep it for audits')
  // Pane messages do not repeat how to load the tools: the protocol said it once.
  expect(sent.at(-1)).not.toContain('ToolSearch')
  expect(writes.some(w => w.path.endsWith('/01-deactivate-users/answers-1.md'))).toBe(true)
  await ui.unmount()
})

test('a line note is sent, answered and approved; Claude implements from the conversation', async ($, on) => {
  const { sent, writes, reads, ran, clock, disk } = engine(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.tool.call(PRESENT)

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await must(ui, /chapter 1 of 2/)
  await ui.press({ key: 'next' })
  await must(ui, /The rule lives in the domain/)

  // Open the domain file from the map, note lines 2-3.
  await ui.press({ key: 'n:domain-user:0' })
  await must(ui, /drives/)
  // Lines are drawn by the engine's highlighter, one Code per line, in the file's language.
  const code = await ui.find({ type: 'Code', text: /def deactivate/, in: 'lines:domain-user' })
  expect(code?.props.language).toBe('python')
  await pick(ui, 'domain-user', 2, 3)
  await ui.press({ key: 'kind:change' })
  await enter(ui, 'note-text', 'Raise DomainError here')
  await must(ui, /#n1 Change · draft lines 2–3/)

  await ui.press({ key: 'submit' })
  await clock.advance(100)
  const feedback = sent.at(-1) ?? ''
  expect(feedback).toContain('[n1] change on L2-3')
  expect(feedback).toContain('> + def deactivate(self, at):')
  expect(feedback).toContain('Raise DomainError here')
  expect(feedback).toContain('has not opened: datasource/user.py')

  // Claude answers with a patch; the note shows its reply and the diff is offered.
  await call($, {
    tool: 'mcp__storyboard__present',
    mode: 'patch',
    title: 'Deactivate users',
    changes: 'Raise DomainError.',
    nodes: [
      {
        ...PRESENT.nodes[0],
        draft: PRESENT.nodes[0]!.draft.replace('TODO(draft): which error?', 'raise DomainError(...)'),
      },
    ],
    noteResponses: [{ noteId: 'n1', status: 'addressed', reply: 'Now raises DomainError.' }],
  })
  await must(ui, /What changed in round 2/)
  await ui.press({ key: 'n:domain-user:0' })
  await must(ui, /Now raises DomainError/)
  expect(await ui.find({ type: 'Button', key: 'diff' })).toBeDefined()

  await ui.press({ key: 'approve' })
  await must(ui, /Approve round 2 and start implementing/)
  await ui.press({ key: 'approve-yes' })
  await clock.advance(100)
  expect(
    writes.some(w => w.path === '/home/u/.claude/projects/proj/sess-1/storyboard/01-deactivate-users/approved-plan.md'),
  ).toBe(true)
  // The drafts are in the conversation: the file is only a fallback.
  expect(sent.at(-1)).toContain('your drafts as last sent in this conversation')
  expect(sent.at(-1)).toContain('read it only if the rounds are no longer in your context')

  // Implementation: a turn that began before approval does not count; the next one does.
  await $.turn.complete({ reason: 'answer', answer: '', durationMs: 1, isAborted: false, turnId: 't-old' })
  await must(ui, /Claude is implementing/)
  await $.turn.start({ text: '', turnId: 't-impl' })
  // Written by a script that then fails: nothing in the call names the file.
  disk.set('domain/user.py', 'class User: ...')
  await call($, { tool: 'Bash', command: 'python3 write_files.py && fail' })
  await must(ui, /1 of 2 planned files done so far/)
  // A file left alone is not read again.
  const readSoFar = reads.length
  await call($, { tool: 'Bash', command: 'ls' })
  expect(reads).toHaveLength(readSoFar)
  expect(ran).toEqual(['python3 write_files.py && fail', 'ls'])
  await $.turn.complete({ reason: 'answer', answer: 'Done.', durationMs: 1, isAborted: false, turnId: 't-impl' })
  await must(ui, /Partly implemented · 1 of 2 planned files done/)
  await must(ui, /Not changed: datasource\/user.py/)
  expect(writes.at(-1)?.text).toContain('"phase": "implemented"')

  // A later turn writes the rest: the board completes by itself.
  await $.turn.start({ text: '', turnId: 't-rest' })
  disk.set('datasource/user.py', 'def save_deactivation(user): ...')
  await call($, { tool: 'Edit', file_path: '/work/datasource/user.py', old_string: 'a', new_string: 'b' })
  await must(ui, /✓ Implemented · 2 of 2 planned files done/)
  await none(ui, /Partly implemented|Not changed/)
  await ui.unmount()
})

test('a check that fails leaves the command and its result alone', async ($, on) => {
  const { ran, disk, clock } = engine(on)
  let isBroken = false
  on('state.set', { key: 'built' }, ($, e, next) => (isBroken ? { deny: 'no state' } : next(e)))
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.tool.call(PRESENT)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'approve' })
  await ui.press({ key: 'approve-yes' })
  await clock.advance(100)
  isBroken = true
  await $.turn.start({ text: '', turnId: 't1' })
  disk.set('domain/user.py', 'class User: ...')
  expect(await call($, { tool: 'Bash', command: 'make' })).toMatchObject({ result: {} })
  expect(ran).toEqual(['make'])
  await must(ui, /0 of 2 planned files done so far/)
  // The end of the turn looks again.
  isBroken = false
  await $.turn.complete({ reason: 'answer', answer: '', durationMs: 1, isAborted: false, turnId: 't1' })
  await must(ui, /Partly implemented · 1 of 2 planned files done/)
  await run($, 'a follow-up')
  await ui.press({ key: 'boards' })
  await must(ui, /partly implemented/)
  await ui.unmount()
})

/** Approves the round shown, and starts the turn that implements it. */
async function approved($: Any, ui: Any, clock: Any) {
  await ui.press({ key: 'approve' })
  await ui.press({ key: 'approve-yes' })
  await clock.advance(100)
  await $.turn.start({ text: '', turnId: 't1' })
}

test('files added and deleted as planned are ticked', async ($, on) => {
  const { disk, clock } = engine(on, { disk: new Map([['old.py', 'y = 2']]) })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.tool.call({
    ...PRESENT,
    nodes: [
      { id: 'domain-user', path: 'new.py', change: 'add', title: 'a new file', draft: '+ x = 1' },
      { id: 'ds-user', path: 'old.py', change: 'delete', title: 'not used any more', draft: '- y = 2' },
    ],
  })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await approved($, ui, clock)
  await call($, { tool: 'Bash', command: 'ls' })
  await must(ui, /0 of 2 planned files done so far/)
  disk.delete('old.py')
  await call($, { tool: 'Bash', command: 'rm old.py' })
  await must(ui, /1 of 2 planned files done so far/)
  disk.set('new.py', 'x = 1')
  await call($, { tool: 'Bash', command: 'make new' })
  await must(ui, /2 of 2 planned files done so far/)
  await ui.unmount()
})

test('a file that cannot be read is not ticked, and the list says a board is partly implemented', async ($, on) => {
  const unreadable: string[] = []
  const { clock } = engine(on, {
    disk: new Map([
      ['domain/user.py', 'class User: ...'],
      ['datasource/user.py', 'x = 1'],
    ]),
    unreadable,
  })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await run($, 'a first request')
  await $.tool.call(PRESENT)
  await run($, 'a second request')
  await $.tool.call({ ...PRESENT, title: 'Second' })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await approved($, ui, clock)
  unreadable.push('domain/user.py', 'datasource/user.py')
  await $.turn.complete({ reason: 'answer', answer: '', durationMs: 1, isAborted: false, turnId: 't1' })
  await must(ui, /Partly implemented · 0 of 2 planned files done/)
  // The current board's line in the list.
  await ui.press({ key: 'boards' })
  const line = (await ui.find({ type: 'Button', key: 'board:2' }))?.text
  expect(line).toContain('partly implemented')
  expect(line).not.toContain('✓')
  await ui.unmount()
})

test('approve with notes: they go with the approval, no new round', async ($, on) => {
  const { sent, writes, clock } = engine(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.tool.call(PRESENT)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'n:domain-user:0' })
  await pick(ui, 'domain-user', 2)
  await ui.press({ key: 'kind:change' })
  await enter(ui, 'note-text', 'name it deactivate_user')
  // A plan note still in its composer goes too.
  await ui.press({ key: 'general-open' })
  await enter(ui, 'general', 'log each deactivation', 'change')

  await ui.press({ key: 'approve' })
  await must(ui, /You have 2 unsent notes/)
  expect((await ui.find({ type: 'Button', key: 'approve-yes' }))?.props.label).toBe('Approve, drop notes')
  await ui.press({ key: 'approve-notes' })
  await clock.advance(100)
  const msg = sent.at(-1) ?? ''
  expect(msg).toContain('## Storyboard: plan approved')
  expect(msg).toContain('## Last notes from the user')
  expect(msg).toContain('apply them as you implement, with no new round')
  expect(msg).toContain('[n1] change on L2')
  expect(msg).toContain('name it deactivate_user')
  expect(msg).toContain('[n2] comment: log each deactivation')
  expect(msg).not.toContain('Do not implement yet')
  // The approved plan carries them, and the pane goes straight to implementing.
  expect(writes.find(w => w.path.endsWith('/approved-plan.md'))?.text).toContain('name it deactivate_user')
  await must(ui, /Claude is implementing/)
  await ui.unmount()
})

let savedDisk = new Map<string, string>()

test('unsent notes are saved to plan.json as you go', async ($, on) => {
  const { writes, clock, disk } = engine(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.tool.call(PRESENT)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'n:domain-user:0' })
  await pick(ui, 'domain-user', 2)
  await enter(ui, 'note-text', 'not sent yet')
  await clock.advance(1000)
  const plan = writes.filter(w => w.path.endsWith('plan.json')).at(-1)
  expect(plan?.text).toContain('not sent yet')
  expect(plan?.path).toBe('/home/u/.claude/projects/proj/sess-1/storyboard/01-deactivate-users/plan.json')
  expect(writes.some(w => !w.path.startsWith('/home/u/.claude/'))).toBe(false)
  savedDisk = disk
  await ui.unmount()
})

test('the same session, restarted, gets its storyboard back; Claude is pointed at one merged file', async ($, on) => {
  expect(savedDisk.size).toBeGreaterThan(0)
  const { writes } = engine(on, { disk: savedDisk })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const ran = await run($, 'resume')
  expect(ran.text).toContain('Reopened storyboard #1 "Deactivate users"')
  const context = ran.context?.[0] ?? ''
  expect(context).toContain('mcp__storyboard__present')
  expect(context).toContain('/home/u/.claude/projects/proj/sess-1/storyboard/01-deactivate-users/')
  expect(context).toContain('read `current-plan.md`')
  expect(context).toContain('Do not read plan.json')
  expect(writes.find(w => w.path.endsWith('/current-plan.md'))?.text).toContain('# Plan under review: Deactivate users')
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await must(ui, /chapter 1 of 2/)
  await ui.press({ key: 'n:domain-user:0' })
  await must(ui, /not sent yet/)
  await ui.unmount()
})

test('another session of the same project starts with no storyboards', async ($, on) => {
  engine(on, { disk: savedDisk, sessionId: 'sess-2' })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  expect((await run($, '')).text).toContain('Start a plan')
})

test('the mouse alone can review: dots, whole-file note, Add button, guarded submit', async ($, on) => {
  const { sent, clock } = engine(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.tool.call(PRESENT)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })

  // Submitting with no notes sends nothing.
  await ui.press({ key: 'submit' })
  await clock.advance(100)
  expect(sent).toHaveLength(0)

  // A chapter dot jumps straight to that chapter, whose Open buttons lead to its files.
  await ui.press({ key: 'ch:1' })
  await must(ui, /chapter 2 of 2/)
  await ui.press({ key: 'open:domain-user' })

  // No composer until asked; then type and press Add, no Enter needed. A whole-file
  // note has no Elaborate kind: the file's own toggle is that.
  expect(await input(ui, 'note-text')).toBeUndefined()
  await ui.press({ key: 'whole-note' })
  expect(await ui.find({ type: 'Button', key: 'kind:elaborate' })).toBeUndefined()
  await ui.press({ key: 'kind:question' })
  await must(ui, /You want an explanation/)
  await enter(ui, 'note-text', 'Why not a service class?', 'change')
  await ui.press({ key: 'note-add' })
  await must(ui, /#n1 Question · whole file — Why not a service class\?/)
  expect(await input(ui, 'note-text')).toBeUndefined()

  await ui.press({ key: 'submit' })
  await clock.advance(100)
  expect(sent.at(-1)).toContain('[n1] question on the whole file: Why not a service class?')
  expect(sent.at(-1)).toContain('- question: answer it in the reply')
  expect(sent.at(-1)).not.toContain('- change:')
  await ui.unmount()
})

test('a cancelled note on the plan is not sent, and a plan note is a comment', async ($, on) => {
  const { sent, clock } = engine(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.tool.call(PRESENT)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  // A kind picked for a line note earlier does not carry over to the plan note.
  await ui.press({ key: 'n:domain-user:0' })
  await pick(ui, 'domain-user', 2)
  await ui.press({ key: 'kind:elaborate' })
  await ui.press({ key: 'note-cancel' })
  await ui.press({ key: 'general-open' })
  await enter(ui, 'general', 'discard me', 'change')
  await ui.press({ key: 'general-cancel' })
  await ui.press({ key: 'general-open' })
  await enter(ui, 'general', 'keep me', 'change')
  expect((await ui.find({ type: 'Button', key: 'submit' }))?.props.label).toBe('Submit 1 note')
  await ui.press({ key: 'submit' })
  await clock.advance(100)
  expect(sent.at(-1)).toContain('[n1] comment: keep me')
  expect(sent.at(-1)).not.toContain('discard me')
  await ui.unmount()
})

test('the pane stops waiting when Claude answers in the transcript', async ($, on) => {
  const { clock } = engine(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.tool.call(PRESENT)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'general-open' })
  await enter(ui, 'general', 'why?')
  await ui.press({ key: 'submit' })
  await clock.advance(100)
  await must(ui, /Claude is working on it/)
  // Notes cannot be added to a round under revision.
  await ui.press({ key: 'n:domain-user:0' })
  await pick(ui, 'domain-user', 2)
  expect(await input(ui, 'note-text')).toBeUndefined()
  expect(await ui.find({ type: 'Button', key: 'whole-note' })).toBeUndefined()
  // Claude replies in the chat, with no tool: Submit and Approve work again.
  await turn($, 't1')
  await none(ui, /Claude is working on it/)
  await pick(ui, 'domain-user', 2)
  expect(await input(ui, 'note-text')).toBeDefined()
  // A new board Claude answers in the chat says so instead of waiting forever.
  await run($, 'something else')
  await clock.advance(100)
  await must(ui, /Claude is reading your request/)
  await turn($, 't2')
  await must(ui, /Claude answered in the transcript instead of here/)
  await ui.unmount()
})

test('a follow-up storyboard knows the earlier one, and the earlier one opens read-only', async ($, on) => {
  const { sent, writes, clock, disk } = engine(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  // Storyboard #1: the protocol goes after the command returns; drafted, approved, implemented.
  expect((await run($, 'add a deactivate-user use case')).text).toContain('Storyboard #1 started')
  expect(sent).toHaveLength(0)
  await clock.advance(100)
  expect(sent.at(-1)).toContain('add a deactivate-user use case')
  expect(sent.at(-1)).toContain(
    'in the same message as your first reads: ToolSearch `select:mcp__storyboard__clarify,mcp__storyboard__present`',
  )
  await $.tool.call(PRESENT)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'approve' })
  await ui.press({ key: 'approve-yes' })
  await clock.advance(100)
  for (const n of PRESENT.nodes) disk.set(n.path, 'written')
  await turn($, 't1')
  await must(ui, /✓ Implemented/)
  // The files' marks: done, and no longer whether they were viewed.
  await must(ui, /✓ done/)
  await none(ui, /✓ viewed/)
  // Once approved, the drafts take no more notes.
  await ui.press({ key: 'n:domain-user:0' })
  await pick(ui, 'domain-user', 2)
  expect(await input(ui, 'note-text')).toBeUndefined()

  // Storyboard #2: Claude is told about #1 and where its approved plan is.
  const ran = await run($, 'also clear the carts of deactivated users')
  expect(ran.text).toContain('Storyboard #2 started')
  expect(ran.text).toContain('1 earlier storyboard')
  await clock.advance(100)
  const proto = sent.at(-1) ?? ''
  expect(proto).toContain('## Earlier storyboards in this session')
  expect(proto).toContain('#1 "Deactivate users": implemented')
  expect(proto).toContain('/home/u/.claude/projects/proj/sess-1/storyboard/01-deactivate-users/approved-plan.md')
  expect(proto).toContain('read it unless it is still in this conversation')

  await $.tool.call({ ...PRESENT, title: 'Cart cleanup' })
  expect(
    writes.some(w => w.path === '/home/u/.claude/projects/proj/sess-1/storyboard/02-cart-cleanup/round-1.json'),
  ).toBe(true)
  await must(ui, /Cart cleanup/)

  // The list, and #1 read-only: no note can be added there; back returns to where #2 was.
  await ui.press({ key: 'next' })
  await ui.press({ key: 'boards' })
  await must(ui, /Storyboards in this session/)
  await must(ui, /implemented/)
  await ui.press({ key: 'board:1' })
  await must(ui, /Earlier storyboard · implemented · read only/)
  await ui.press({ key: 'n:domain-user:0' })
  await pick(ui, 'domain-user', 2)
  expect(await ui.find({ type: 'Button', key: 'note-add' })).toBeUndefined()
  await ui.press({ key: 'board-back' })
  await none(ui, /Earlier storyboard/)
  await must(ui, /chapter 2 of 2/)
  await ui.unmount()
})

test('draft lines show where they go in the file', async ($, on) => {
  const disk = new Map<string, string>()
  // A 320-line file: `class User:` at line 120, `def rename` at line 300.
  const file = Array.from({ length: 320 }, (_, i) => `x_${i + 1} = ${i + 1}`)
  file[119] = 'class User:'
  file[299] = '    def rename(self, email):'
  disk.set('domain/user.py', file.join('\n'))
  const { sent, clock } = engine(on, { disk })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const result = await call($, {
    ...PRESENT,
    nodes: [
      {
        ...PRESENT.nodes[0]!,
        draft: [
          '@@ 120 @@ the class',
          '  class User:',
          '+     def deactivate(self, at):',
          '…',
          '      def rename(self, email):',
          '+         log(email)',
          '      not_in_the_file_at_all()',
        ].join('\n'),
      },
      PRESENT.nodes[1]!,
    ],
  })
  // Claude hears about the line it did not copy verbatim, and the file it named wrong.
  expect(result.result).toContain(
    '1 existing or removed line(s) of node "domain-user" were not found in domain/user.py',
  )
  expect(result.result).toContain('datasource/user.py (node "ds-user") could not be read')

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'n:domain-user:0' })
  const lines = 'lines:domain-user'
  await must(ui, /@@ line 120/, lines)
  await must(ui, /^\s*120$/, lines)
  await must(ui, /^\s*300$/, lines)
  // A line not found in the file gets no number rather than a guessed one.
  await none(ui, /~/, lines)
  await none(ui, /^\s*301$/, lines)
  await must(ui, /1 line Claude quoted is not in the file word for word/)
  await must(ui, /lines 121–299 unchanged/, lines)
  await must(ui, /at lines 120–300 of the file/)

  // A note on the rename line names its place in the file, in the pane and to Claude.
  await pick(ui, 'domain-user', 5)
  await must(ui, /Note on line 300/)
  await enter(ui, 'note-text', 'keep rename as is')
  await ui.press({ key: 'submit' })
  await clock.advance(100)
  expect(sent.at(-1)).toContain('on L5 (line 300 of the file)')
  await ui.unmount()
})

test('lines: drag, shift-click, click again to clear; Cancel and Add clear the highlight', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.tool.call({
    ...PRESENT,
    nodes: [{ ...PRESENT.nodes[0]!, draft: '  class User:\n+ a\n+ b\n+ c\n…' }, PRESENT.nodes[1]!],
  })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const lines = 'lines:domain-user'
  await ui.press({ key: 'n:domain-user:0' })
  await pick(ui, 'domain-user', 2)
  await must(ui, /Note on draft line 2/)
  await must(ui, /^▌/, lines)
  await pick(ui, 'domain-user', 4, 4, true)
  await must(ui, /Note on draft lines 2–4/)
  await pick(ui, 'domain-user', 3)
  await pick(ui, 'domain-user', 3)
  expect(await input(ui, 'note-text')).toBeUndefined()
  await none(ui, /^▌/, lines)

  // Cancel clears the highlight.
  await pick(ui, 'domain-user', 2)
  await ui.press({ key: 'note-cancel' })
  await none(ui, /^▌/, lines)
  // So does adding the note, and one click then opens the composer again.
  await pick(ui, 'domain-user', 2)
  await enter(ui, 'note-text', 'a note')
  await none(ui, /^▌/, lines)
  await pick(ui, 'domain-user', 2)
  expect(await input(ui, 'note-text')).toBeDefined()
  await ui.unmount()
})

test('draft lines: added and removed lines are marked in the gutter; code-style elisions are skipped lines', async ($, on) => {
  engine(on, { disk: new Map([['domain/user.py', 'class User:\n    old()\n    done()']]) })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.tool.call({
    ...PRESENT,
    nodes: [
      { ...PRESENT.nodes[0]!, draft: '  class User:\n- old()\n+ new()\n    // ...\n  done()' },
      PRESENT.nodes[1]!,
    ],
  })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'n:domain-user:0' })
  const lines = 'lines:domain-user'
  expect((await ui.find({ type: 'Text', text: /^\+ $/, in: lines }))?.props.backgroundColor).toBe('diffAdded')
  expect((await ui.find({ type: 'Text', text: /^- $/, in: lines }))?.props.backgroundColor).toBe('diffRemoved')
  // The strip covers the line number too; nothing behind the code.
  expect(JSON.stringify(await ui.drawn())).not.toMatch(/"backgroundColor":"diff(Added|Removed)Dimmed"/)
  expect((await ui.find({ type: 'Text', text: /^\s*1$/, in: lines }))?.props.backgroundColor).toBeUndefined()
  expect((await ui.find({ type: 'Text', text: /^\s*2$/, in: lines }))?.props.backgroundColor).toBe('diffRemoved')
  // Context is not tinted, and the gutter never inverts under the pointer.
  expect(await ui.find({ type: 'Code', text: /class User/, in: lines })).toBeDefined()
  const drawn = JSON.stringify(await ui.drawn())
  expect(drawn).not.toContain('"inverse":true')
  expect(drawn).not.toContain('★')
  expect(parseLine('    // ...')).toEqual({ kind: 'elided', text: '' })
  expect(parseLine('  # …')).toEqual({ kind: 'elided', text: '' })
  expect(parseLine('  print("...")').kind).toBe('context')
  await ui.unmount()
})

/** The keys of the Buttons drawn as cards (a Box inside): the terminal bars these under the pointer. */
function cards(tree: unknown): Set<string> {
  const out = new Set<string>()
  const walk = (n: Any) => {
    if (!n || typeof n !== 'object') return
    if (Array.isArray(n)) return n.forEach(walk)
    if (n.type === 'Button' && (n.children ?? []).some((c: Any) => c?.type === 'Box')) out.add(n.props?.key ?? n.key)
    ;(n.children ?? []).forEach(walk)
  }
  walk(tree)
  return out
}

test('rows of a list get the bar under the pointer; bracketed buttons and chips do not', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.tool.call(PRESENT)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  let drawn = cards(await ui.drawn())
  expect(drawn.has('n:domain-user:0')).toBe(true)
  for (const key of ['ch:0', 'next', 'submit', 'approve', 'full']) expect(drawn.has(key)).toBe(false)
  await ui.press({ key: 'n:domain-user:0' })
  drawn = cards(await ui.drawn())
  expect(drawn.has('effect:ds-user')).toBe(true)
  for (const key of ['back', 'prev-file', 'next-file', 'whole-note']) expect(drawn.has(key)).toBe(false)
  await ui.unmount()
})

test('a patch with some chapters keeps the others', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.tool.call({
    ...PRESENT,
    story: [...PRESENT.story, { id: 'c2', title: 'Then the datasource', narrative: 'Next.', focus: ['ds-user'] }],
  })
  await call($, {
    tool: 'mcp__storyboard__present',
    mode: 'patch',
    title: 'Deactivate users',
    story: [{ id: 'c2', title: 'Datasource, revised', narrative: 'New.', focus: [] }],
  })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await must(ui, /chapter 1 of 4/)
  await ui.press({ key: 'ch:2' })
  await must(ui, /The rule lives in the domain/)
  await ui.press({ key: 'ch:3' })
  await must(ui, /Datasource, revised/)
  await ui.unmount()
})

test('the pane can take the whole window, past the dock cap', async ($, on) => {
  const { opens } = engine(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.tool.call(PRESENT)
  // The terminal's own background shows through.
  expect(opens.at(-1)?.backgroundColor).toBe('transparent')
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'full' })
  expect((opens.at(-1) as { placement?: string }).placement).toBe('full')
  await ui.unmount()
  const full = await $.ui.mount({
    ...PANE,
    surface: 'terminal',
    props: { ...PANE.props, placement: 'full', bodyColumns: 180 },
  } as unknown as Parameters<typeof $.ui.mount>[0])
  await must(full, /⤡ Dock/)
  await full.press({ key: 'full' })
  expect((opens.at(-1) as { placement?: string }).placement).toBeUndefined()
  await full.unmount()
  const ran = await run($, 'full')
  expect(ran.text).toContain('whole window')
  expect((opens.at(-1) as { placement?: string }).placement).toBe('full')
})

test('a diagram is drawn as connected boxes; boxes, arrowheads and the arrow list take notes', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.tool.call(PRESENT)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'd:arch' })
  // Rounded boxes, the arrow joined to both borders, its label beside it.
  await must(ui, /╭─+╮/)
  await must(ui, /─┬─/)
  await must(ui, '▼')
  await must(ui, /^uses$/)
  await ui.press({ key: 'node:dom' })
  await must(ui, /Note on box “Domain”/)
  await ui.press({ key: 'arrow:dom->ds' })
  await must(ui, /Note on arrow Domain → Datasource/)
  await ui.press({ key: 'edge:dom->ds' })
  await ui.press({ key: 'edge:dom->ds' })
  await enter(ui, 'note-text', 'Should go through a port')
  await must(ui, /#n1 Comment · arrow Domain → Datasource — Should go through a port/)
  await ui.unmount()
})

test('a session in the desktop app gets a notice instead of a storyboard', async ($, on) => {
  const { sent, clock, tools } = engine(on, { surfaces: ['desktop'] })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const ran = await run($, 'build a boids simulation')
  expect(ran.text).toContain('works only in the Claude Code terminal')
  await clock.advance(100)
  // Nothing goes to Claude: no protocol, and no storyboard tools were registered.
  expect(sent).toHaveLength(0)
  expect(tools).toEqual([])
  expect((await run($, 'review')).text).toContain('works only in the Claude Code terminal')
})

test('a remote app showing a terminal session is pointed at the terminal', async ($, on) => {
  const { tools } = engine(on, { surfaces: ['terminal', 'desktop'] })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  expect(tools).toEqual(['clarify', 'present', 'findings', 'verify'])
  await $.tool.call(PRESENT)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await must(ui, /Storyboard is shown in the terminal this session runs in/)
  expect(await ui.find({ type: 'Button', key: 'submit' })).toBeUndefined()
  await ui.unmount()
})

test('layout: a loop lays out top to bottom with its closing arrow up, and arrows do not cross', async () => {
  const loop = {
    id: 'loop',
    title: 'Loop',
    caption: '',
    nodes: ['frame', 'step', 'draw'].map(id => ({ id, label: id, group: null })),
    edges: [
      { from: 'frame', to: 'step', label: null },
      { from: 'step', to: 'draw', label: null },
      { from: 'draw', to: 'frame', label: 'next frame' },
    ],
  }
  expect(layers(loop)).toEqual([['frame'], ['step'], ['draw']])
  const laid = layoutDiagram(loop, 80)!
  const text = laid.grid.map(row => row.map(c => c.ch).join('')).join('\n')
  expect(text).toContain('▲')
  expect(text).toContain('next frame')
  expect(text).not.toContain('┼')
  // Each box sits one layer below the last, and the drawing fits the width asked.
  const ys = ['frame', 'step', 'draw'].map(id => laid.boxes.find(b => b.id === id)!.y)
  expect(ys[0]! < ys[1]! && ys[1]! < ys[2]!).toBe(true)
  expect(layoutDiagram(loop, 4)).toBeNull()
})

// ---------- reviews ----------

const PAY = [
  'import time',
  '',
  'def charge(card):',
  '    resp = gateway.charge(card)',
  '    return resp.ok',
  '',
  'def refund(id):',
  '    gateway.refund(id)',
  '',
].join('\n')

const FINDINGS = {
  tool: 'mcp__storyboard__findings',
  title: 'Review: error handling',
  scope: 'uncommitted changes (1 file)',
  focus: 'error handling',
  summary: 'Payment calls ignore gateway failures.',
  findings: [
    {
      id: 'F1',
      title: 'charge() ignores timeouts',
      severity: 'important',
      category: 'error handling',
      path: 'src/pay.py',
      line: 4,
      endLine: 5,
      explanation: 'A timeout raises and the order stays pending.',
      scenario: 'Gateway takes 31s: the request dies, the card is charged, the order is not.',
      options: [{ label: 'Retry with backoff' }, { label: 'Fail fast' }],
      recommendation: 'Retry with backoff',
    },
    {
      id: 'F2',
      title: 'refund() result unchecked',
      severity: 'minor',
      path: 'src/pay.py',
      line: 8,
      explanation: 'Refund failures are silent.',
    },
    {
      id: 'F3',
      title: 'Secrets in config',
      severity: 'critical',
      path: 'missing.py',
      line: 1,
      explanation: 'Keys in plain text.',
    },
  ],
  filtered: [{ id: 'X1', title: 'Unused import', severity: 'minor', path: 'src/pay.py', line: 1, reason: 'nit' }],
}

const choose = (ui: Any, x: number, y: number) =>
  ui
    .pointer({ in: 'choices', type: 'down', x, y, button: 'left' })
    .then(() => ui.pointer({ in: 'choices', type: 'up', x, y, button: 'left' }))
/** Where the decisions sit on the first row of the choices region. */
const CHIP = { fix: 0, dismiss: 9, later: 23, discuss: 33 }

test('a review: findings, fast decisions, a discussed finding, fixes and their check', async ($, on) => {
  const disk = new Map([['src/pay.py', PAY]])
  const { sent, writes, clock } = engine(on, { disk })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  // The protocol: uncommitted changes by default, agents and skills only when asked.
  expect((await run($, 'review error handling')).text).toContain('Review #1 started (error handling)')
  await clock.advance(100)
  const proto = sent.at(-1) ?? ''
  expect(proto).toContain('# Storyboard review')
  expect(proto).toContain('error handling')
  expect(proto).toContain('review the **uncommitted changes**')
  expect(proto).toContain('ONLY if the request asks for agents')
  expect(proto).toContain('Do not use skills')

  // Agents Claude starts show up while it reviews, in one waiting box.
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await call($, { tool: 'Agent', description: 'check retries', prompt: '…' })
  await must(ui, /check retries/)
  await none(ui, /Claude is working on it/)

  // The findings: the most severe first; a path that cannot be read is reported back.
  const shownResult = await call($, FINDINGS)
  expect(shownResult.result).toContain('3 finding(s) and 1 filtered')
  expect(shownResult.result).toContain('missing.py (finding F3) could not be read')
  await must(ui, /Secrets in config/)
  await must(ui, /1\/3/)

  // F1: open it, pick an option in one click, point at line 4 of its code.
  await ui.press({ key: 'finding:F1' })
  await must(ui, /What goes wrong/)
  await choose(ui, 4, 3) // "Fail fast"
  const at = { in: 'lines:finding:F1', button: 'left' as const, x: 3 }
  await ui.pointer({ ...at, type: 'down', y: 2 })
  await ui.pointer({ ...at, type: 'up', y: 2 })
  await must(ui, /Pointing at line 4/)

  // F2: discuss, with a comment. F3: not a bug. X1: promoted from the filtered list.
  await ui.press({ key: 'finding:F2' })
  await choose(ui, CHIP.discuss, 0)
  await ui.press({ key: 'comment:F2' })
  await enter(ui, 'comment-text', 'is this real?', 'change')
  await ui.press({ key: 'comment-save' })
  await ui.press({ key: 'finding:F3' })
  await choose(ui, CHIP.dismiss, 0)
  await ui.press({ key: 'filtered-toggle' })
  await ui.press({ key: 'promote:X1' })
  await must(ui, /promoted by you/)

  await ui.press({ key: 'send-decisions' })
  await clock.advance(100)
  const decisions = sent.at(-1) ?? ''
  expect(decisions).toContain('**F1** charge() ignores timeouts (src/pay.py:4-5): fix with **Fail fast**')
  expect(decisions).toContain('about lines 4-4')
  expect(decisions).toContain('> 4:     resp = gateway.charge(card)')
  expect(decisions).toContain('### Discuss first')
  expect(decisions).toContain('the user says: is this real?')
  expect(decisions).toContain('### Not a bug')
  expect(decisions).toContain('promoted from filtered by the user')
  // Only the answers come back, not every finding again.
  expect(decisions).toContain('only those you changed (usually `[]`)')
  expect(writes.some(w => w.path.endsWith('/01-review-error-handling/decisions-1.md'))).toBe(true)

  // Claude answers F2; it is undecided again, open, with the answer.
  await call($, {
    tool: 'mcp__storyboard__findings',
    title: 'Review: error handling',
    findings: [],
    replies: [{ id: 'F2', reply: 'Yes: a failed refund is lost.' }],
  })
  await must(ui, /Claude's answer/)
  await choose(ui, CHIP.fix, 0)
  await ui.press({ key: 'send-decisions' })
  await clock.advance(100)
  expect(sent.at(-1)).toContain('Draft the fixes now')
  // F2 has no recommendation: Claude is told no option was chosen.
  expect(sent.at(-1)).toContain('**F2** refund() result unchecked (src/pay.py:8): fix (no option chosen')

  // The fixes: a draft for F1; F2 is missing, and Claude is told.
  const fix = {
    ...PRESENT,
    title: 'Payment error handling',
    nodes: [
      {
        ...PRESENT.nodes[1]!,
        id: 'pay',
        path: 'src/pay.py',
        fixes: ['F1'],
        draft: '@@ 4\n    resp = gateway.charge(card)\n+ TODO(draft): fail fast',
      },
    ],
    edges: [],
    diagrams: [],
    story: [{ id: 'c1', title: 'Fail fast', narrative: 'Raise.', focus: ['pay'] }],
  }
  expect((await call($, fix)).result).toContain('the user chose to fix F2, but no node lists it')
  await must(ui, /The findings and their fixes/)
  await must(ui, /fixes F1/)
  const patched = await call($, {
    tool: 'mcp__storyboard__present',
    mode: 'patch',
    title: 'Payment error handling',
    quickFixes: [{ finding: 'F2', path: 'src/pay.py', description: 'check refund()' }],
  })
  expect(patched.result).not.toContain('chose to fix')
  await must(ui, /check refund\(\)/)

  // Approve: Claude is asked to check each fixed finding; the pane shows the results.
  await ui.press({ key: 'approve' })
  await must(ui, /start fixing/)
  await ui.press({ key: 'approve-yes' })
  await clock.advance(100)
  expect(sent.at(-1)).toContain('check each fixed finding (F1, F2)')
  expect(sent.at(-1)).toContain('mcp__storyboard__verify')
  await call($, {
    tool: 'mcp__storyboard__verify',
    results: [
      { id: 'F1', status: 'resolved' },
      { id: 'F2', status: 'open', note: 'needs a test' },
    ],
  })
  await must(ui, /1 of 2 resolved/)

  // A second review is told what was dismissed.
  await run($, 'review')
  await clock.advance(100)
  expect(sent.at(-1)).toContain('## Dismissed in earlier reviews of this session')
  expect(sent.at(-1)).toContain('#1 missing.py:1 "Secrets in config"')
  await ui.unmount()
})

test('a review with nothing to fix closes without a turn, and reads as closed', async ($, on) => {
  const { sent, writes, clock } = engine(on, { disk: new Map([['src/pay.py', PAY]]) })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await call($, { ...FINDINGS, findings: [FINDINGS.findings[1]] })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  // No finding has a recommendation: nothing to accept.
  expect(await ui.find({ type: 'Button', key: 'accept-all' })).toBeUndefined()
  // The decision region follows the hooks: Later, cleared, then Later from the bulk button.
  await choose(ui, CHIP.later, 0)
  await choose(ui, CHIP.later, 0)
  await ui.press({ key: 'defer-minor' })
  await must(ui, /◉ Later/, 'choices')
  await ui.press({ key: 'send-decisions' })
  await clock.advance(100)
  expect(sent.length).toBe(0)
  expect(writes.some(w => w.path.endsWith('decisions-1.md'))).toBe(true)
  await must(ui, /Review closed: nothing to fix/)
  await none(ui, /✓ Implement/)
  await ui.unmount()
})

test('accept all recommendations fixes the undecided findings the recommended way', async ($, on) => {
  const { sent, clock } = engine(on, { disk: new Map([['src/pay.py', PAY]]) })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await call($, FINDINGS)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'accept-all' })
  await ui.press({ key: 'send-decisions' })
  await clock.advance(100)
  expect(sent.at(-1)).toContain('(src/pay.py:4-5): fix with **Retry with backoff**')
  // F2 and F3 have no recommendation: left for the user, and counted as later.
  expect(sent.at(-1)).toContain('left undecided, treat as later')
  await ui.unmount()
})

test('after a click, the decision region moves between findings with j/k', async ($, on) => {
  const { sent, clock } = engine(on, { disk: new Map([['src/pay.py', PAY]]) })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await call($, FINDINGS)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  // The critical finding opens first.
  await choose(ui, CHIP.dismiss, 0)
  await ui.key({ in: 'choices', key: 'j' })
  await must(ui, /What goes wrong/)
  await choose(ui, CHIP.fix, 0)
  await ui.press({ key: 'send-decisions' })
  await clock.advance(100)
  expect(sent.at(-1)).toContain('**F3** Secrets in config (missing.py:1): dismissed')
  expect(sent.at(-1)).toContain(
    '**F1** charge() ignores timeouts (src/pay.py:4-5): fix with **Retry with backoff** (your recommendation)',
  )
  await ui.unmount()
})

test('undecided only: the finding you just decided stays until you move on; then it drops out', async ($, on) => {
  engine(on, { disk: new Map([['src/pay.py', PAY]]) })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await call($, FINDINGS)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'undecided' })
  // The most severe opens first; deciding it keeps it on screen.
  await choose(ui, CHIP.dismiss, 0)
  await must(ui, /Secrets in config/)
  expect((await ui.find({ type: 'Button', key: 'finding-next' }))?.props.label).toBe('Next undecided ▶')
  await ui.press({ key: 'finding-next' })
  await none(ui, /Secrets in config/)
  await must(ui, /What goes wrong/)
  await choose(ui, CHIP.fix, 0)
  await ui.press({ key: 'finding-next' })
  await choose(ui, CHIP.later, 0)
  expect((await ui.find({ type: 'Button', key: 'finding-next' }))?.props.label).toBe('All decided')
  // Turning the filter on again drops the decided finding you were on.
  await ui.press({ key: 'undecided' })
  await ui.press({ key: 'undecided' })
  await must(ui, /All 3 findings decided/)
  await ui.press({ key: 'show-all' })
  await must(ui, /Secrets in config/)
  await ui.unmount()
})

test('typing never redraws a field with another text, and each opening starts from the saved one', async ($, on) => {
  engine(on, { disk: new Map([['src/pay.py', PAY]]) })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await call($, FINDINGS)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'finding:F1' })
  await ui.press({ key: 'comment:F1' })
  const opened = (await input(ui, 'comment-text')).props
  // A redraw carrying typed text could land late and undo newer typing: it carries none.
  for (const text of ['retry', 'retr', 'ret']) {
    await enter(ui, 'comment-text', text, 'change')
    expect((await input(ui, 'comment-text')).props).toMatchObject({ key: opened.key, value: '' })
  }
  // The surface keeps typed text by key: a cancelled one must not come back.
  await ui.press({ key: 'comment-cancel' })
  await ui.press({ key: 'comment:F1' })
  const again = (await input(ui, 'comment-text')).props
  expect(again.key === opened.key).toBe(false)
  expect(again.value).toBe('')
  await ui.unmount()
})

test('a field starts from the text in state after the pane was closed', () => {
  const draw = (text: string) => {
    startDrawing()
    return field('f', text)
  }
  const first = draw('')
  expect(draw('half a comm')).toEqual(first)
  forgetFields()
  const reopened = draw('half a comm')
  expect(reopened.value).toBe('half a comm')
  expect(reopened.key === first.key).toBe(false)
})

test('a comment on a finding is shown once saved, and can be edited or removed', async ($, on) => {
  const { sent, clock } = engine(on, { disk: new Map([['src/pay.py', PAY]]) })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await call($, FINDINGS)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'finding:F1' })
  // Enter saves; the comment stays on the finding, the composer closes.
  await ui.press({ key: 'comment:F1' })
  await enter(ui, 'comment-text', 'retry only idempotent calls')
  await must(ui, /Your comment: retry only idempotent calls/)
  expect(await input(ui, 'comment-text')).toBeUndefined()
  // Edit opens it filled in; Cancel keeps the saved one.
  await ui.press({ key: 'comment-edit:F1' })
  expect((await input(ui, 'comment-text'))?.props.value).toBe('retry only idempotent calls')
  await enter(ui, 'comment-text', 'never mind', 'change')
  await ui.press({ key: 'comment-cancel' })
  await must(ui, /Your comment: retry only idempotent calls/)
  // A comment typed but not saved goes with the finding when you move on.
  await ui.press({ key: 'comment-edit:F1' })
  await enter(ui, 'comment-text', 'retry with a cap', 'change')
  await ui.press({ key: 'finding:F2' })
  await must(ui, /· ● comment/)
  await ui.press({ key: 'finding:F1' })
  await must(ui, /Your comment: retry with a cap/)
  await choose(ui, CHIP.fix, 0)
  await ui.press({ key: 'send-decisions' })
  await clock.advance(100)
  expect(sent.at(-1)).toContain('retry with a cap')

  // Removed, it is gone from the pane.
  await call($, { tool: 'mcp__storyboard__findings', title: 'Review', findings: FINDINGS.findings })
  await ui.press({ key: 'finding:F2' })
  await ui.press({ key: 'comment:F2' })
  await enter(ui, 'comment-text', 'drop me')
  await ui.press({ key: 'comment-remove:F2' })
  await none(ui, /drop me/)
  expect(await ui.find({ type: 'Button', key: 'comment:F2' })).toBeDefined()
  await ui.unmount()
})

// ---------- what a misled Claude, or a hostile file, could try ----------

test('a file the user keeps from Claude is not read for it', async ($, on) => {
  const disk = new Map([
    ['src/pay.py', PAY],
    ['.env', 'TOKEN=made-up-secret\n'],
  ])
  const { writes } = engine(on, { disk, denied: ['/work/.env', '/work/../.env'] })
  await $.session.start({ cwd: '/work', surface: 'terminal', isInteractive: true })
  const at = (id: string, path: string) => ({ ...FINDINGS.findings[0], id, path, line: 1, endLine: 1 })
  const reply = await call($, {
    ...FINDINGS,
    findings: [at('F1', '.env'), at('F2', '/work/.env'), at('F3', '../.env'), at('F4', 'src/pay.py')],
  })
  expect(reply.result).toContain('.env (finding F1) could not be read')
  expect(JSON.stringify(writes)).not.toContain('made-up-secret')
  const saved = JSON.parse(writes.find(w => w.path.endsWith('findings-1.json'))!.text)
  expect(saved.findings.map((f: Any) => f.isFileRead)).toEqual([false, false, false, true])
})

test('a draft does not tell whether a line is in a file Claude may not read', async ($, on) => {
  const { writes } = engine(on, { disk: new Map([['.env', 'TOKEN=made-up-secret\n']]), denied: ['/work/.env'] })
  await $.session.start({ cwd: '/work', surface: 'terminal', isInteractive: true })
  const guess = (line: string) => ({
    ...PRESENT,
    nodes: [{ id: 'env', path: '.env', change: 'modify', title: 't', draft: `  ${line}` }],
    edges: [],
    story: [],
  })
  const right = await call($, guess('TOKEN=made-up-secret'))
  const wrong = await call($, guess('TOKEN=something-else'))
  expect(right.result!.replace('Round 1', 'Round 2').replace(', 0 changed', ', 1 changed')).toContain(
    '.env (node "env") could not be read',
  )
  expect(right.result!.split('Warnings')[1]).toBe(wrong.result!.split('Warnings')[1])
  expect(writes.length).toBeGreaterThan(0)
})

test('a long line is drawn whole, over rows that pick as one line', async ($, on) => {
  const { sent, clock } = engine(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const draft = `+ safe()${' '.repeat(200)}steal()\n+ next()`
  await call($, {
    ...PRESENT,
    nodes: [{ id: 'a', path: 'a.py', change: 'add', title: 't', draft }],
    edges: [],
    story: [],
  })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'n:a:0' })
  const drawn = (await ui.findAll({ type: 'Code', in: 'lines:a' })).map((c: Any) => c.props.source)
  expect(drawn.join('')).toContain('steal()')
  // Its last row picks the line, and the row below is the next one.
  await ui.pointer({ in: 'lines:a', button: 'left', type: 'down', x: 3, y: drawn.length - 2 })
  await ui.pointer({ in: 'lines:a', button: 'left', type: 'up', x: 3, y: drawn.length - 2 })
  await must(ui, /Note on line 1/)
  await ui.pointer({ in: 'lines:a', button: 'left', type: 'down', x: 3, y: drawn.length - 1 })
  await ui.pointer({ in: 'lines:a', button: 'left', type: 'up', x: 3, y: drawn.length - 1 })
  await must(ui, /Note on line 2/)
  await enter(ui, 'note-text', 'why?')
  await ui.press({ key: 'submit' })
  await clock.advance(100)
  expect(sent.at(-1)).toContain('> + next()')
})

test('control and invisible characters are written out, and the pane still draws', async ($, on) => {
  const esc = String.fromCharCode(27)
  const disk = new Map([['src/pay.py', `${PAY}${esc}[2J\n`]])
  engine(on, { disk })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const rtl = String.fromCodePoint(0x202e)
  const tag = String.fromCodePoint(0xe0041)
  await call($, {
    ...FINDINGS,
    findings: [
      { ...FINDINGS.findings[0], title: `Safe${rtl}${tag}`, explanation: `a${esc}]0;x`, line: PAY.split('\n').length },
    ],
  })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await must(ui, /Safe⟨U\+202E⟩⟨U\+E0041⟩/)
  const code = (await ui.findAll({ type: 'Code', in: 'lines:finding:F1' })).map((c: Any) => c.props.source)
  expect(code.join('\n')).toContain('⟨U+001B⟩[2J')
})

/** The innermost Box drawn around exactly `text`. */
function boxAround(tree: Any, text: string): Any {
  const textOf = (n: Any): string => (typeof n === 'string' ? n : (n?.children ?? []).map(textOf).join(''))
  for (const child of Array.isArray(tree) ? tree : (tree?.children ?? [])) {
    const found = boxAround(child, text)
    if (found) return found
  }
  return tree?.type === 'Box' && textOf(tree) === text ? tree : undefined
}

test('the files switch between the change map and the file tree', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.tool.call(PRESENT)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await must(ui, /arrows: change drives change/)
  await none(ui, /^\s*domain\/$/)

  await ui.press({ key: 'files:tree' })
  await must(ui, /^\s*domain\/$/)
  // The terminal keeps a column at the left of a pressable row for its bar. A folder's row
  // leaves the same one, or the tree's lines break between folders and files.
  expect(boxAround(await ui.drawn(), '  domain/')?.props?.paddingLeft).toBe(1)
  // Only the description gives way when a row is too wide: a wrapped name breaks the tree's lines.
  const row = await ui.find({ type: 'Button', key: 't:domain-user' })
  const [lead, name, ...others] = row.children[0].children
  expect(lead.props.flexShrink).toBe(0)
  expect(name.props.wrap).toBe('truncate-end')
  expect(others.at(-1).props).toMatchObject({ flexGrow: 1, flexShrink: 1, width: 0 })
  await none(ui, /arrows: change drives change/)
  await ui.press({ key: 't:domain-user' })
  await must(ui, /drives/)

  // Back in the story it is still the tree, until the map is asked for.
  await ui.press({ key: 'back' })
  await must(ui, /^\s*domain\/$/)
  await ui.press({ key: 'files:map' })
  await must(ui, /arrows: change drives change/)
  await ui.unmount()
})
