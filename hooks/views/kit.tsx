/**
 * The pane's shared building blocks, so every screen reads the same way:
 * a header with the phase stepper, titled sections, badges, a note composer,
 * the feedback bar and a row of key hints.
 */
import type { ButtonProps, ElementChildren, RenderChildren, RenderSurface } from 'claude-code'
import type { Change, NoteKind, NoteTarget } from '../../types'
import { builtSummary } from '../plan'
import { isApprovedPhase, plural } from '../util'
import { KIND_GLYPH, KIND_HINT, KINDS, PHASE_LABEL, pendingNotes, type Ctx, type UI } from './common'

export const ICON = {
  // One cell wide in every font (⚠ and ★ have emoji forms some terminals draw two wide).
  decision: '•',
  risk: '!',
  note: '●',
  todo: '◇',
  viewed: '✓',
  focus: '▸',
  cause: '←',
  effect: '→',
} as const

const BADGE: Record<Change, { label: string; color: string }> = {
  add: { label: 'NEW', color: 'success' },
  modify: { label: 'MOD', color: 'suggestion' },
  delete: { label: 'DEL', color: 'error' },
}

export const KIND_LABEL: Record<NoteKind, string> = {
  comment: 'Comment',
  question: 'Question',
  change: 'Change',
  elaborate: 'Elaborate',
}

/** A list item whose wrapped lines hang under its text, not its glyph; the text is Markdown. */
export function Bullet(ctx: Ctx, key: string, glyph: string, color: string | undefined, text: string) {
  const { Box, Text, Markdown } = ctx.ui
  return (
    <Box flexDirection="row">
      <Text color={color} bold dimColor={!color}>
        {glyph}{' '}
      </Text>
      <Box flexGrow={1} flexShrink={1}>
        <Markdown key={key} text={text} />
      </Box>
    </Box>
  )
}

type El = { type: string; props?: Record<string, unknown>; hover?: Record<string, unknown>; children?: unknown[] }

const flat = (c: unknown): unknown[] =>
  Array.isArray(c) ? c.flatMap(flat) : c === null || c === undefined || c === false || c === true ? [] : [c]
const textOf = (c: unknown): string =>
  flat(c)
    .map(x => (typeof x === 'string' || typeof x === 'number' ? String(x) : textOf((x as El).children ?? [])))
    .join('')

/**
 * `ui.ListButton`: a row of a vertical list (a link to a file, an option to pick).
 * On the terminal it is drawn as a card, so the row under the pointer gets a bar at its
 * left and its text underlines, instead of the terminal inverting every colour in it.
 * Bracketed buttons and chips stay the engine's own `Button`. Elsewhere, the same.
 */
export function withListButton(ui: UI, surface: RenderSurface): UI {
  const Native = ui.Button
  if (surface !== 'terminal' || !Native) return { ...ui, ListButton: Native }
  const { Box, Text } = ui
  const ListButton = (p: ButtonProps & ElementChildren) => {
    const kids = flat(p.children) as (string | El)[]
    const { children: _children, dimColor, hover, ...rest } = p
    const scope = `b:${p.key ?? p.label ?? textOf(kids)}`.slice(0, 64)
    const lit = { underline: true, dimColor: false, ...hover, scope }
    const content: El =
      kids.length === 1 && typeof kids[0] === 'object'
        ? { ...kids[0], props: { ...(dimColor ? { dimColor: true } : {}), ...kids[0].props }, hover: { ...lit, ...kids[0].hover, scope } }
        : Text({ dimColor, hover: lit, children: kids.length > 0 ? kids : (p.label ?? '') })
    return Native({ ...rest, label: p.label ?? (textOf(kids) || ' '), plain: true, children: Box({ flexDirection: 'column', children: [content] }) })
  }
  return { ...ui, ListButton }
}

/**
 * A pressable list row. A card (its child is a Box), so the terminal marks the row under
 * the pointer with a bar at its left instead of inverting every colour in it; the `link`
 * part underlines, with every row of the same `scope` (the same file listed twice).
 */
export function LinkRow(
  ctx: Ctx,
  o: { key: string; label: string; scope: string; onPress: () => void; lead?: RenderChildren; link: string; linkColor?: string; linkBold?: boolean; linkDim?: boolean; rest?: RenderChildren },
) {
  const { Box, Text, Button } = ctx.ui
  return (
    <Button key={o.key} plain label={o.label} onPress={o.onPress}>
      <Box flexDirection="row">
        {o.lead}
        <Text color={o.linkColor} bold={o.linkBold} dimColor={o.linkDim} hover={{ scope: o.scope, underline: true, dimColor: false }}>
          {o.link}
        </Text>
        <Box flexGrow={1} flexShrink={1}>
          <Text wrap="truncate-end">{o.rest ?? ''}</Text>
        </Box>
      </Box>
    </Button>
  )
}

/** A change badge, three letters wide so paths line up. */
export function Badge(ctx: Ctx, change: Change) {
  const { Text } = ctx.ui
  return (
    <Text color={BADGE[change].color} bold>
      {BADGE[change].label}
    </Text>
  )
}

/** A titled divider: `── Title · meta ─────`. Every section of every screen starts with one. */
export function Section(ctx: Ctx, title: string, meta?: string) {
  const { Box, Text } = ctx.ui
  const head = `── ${title}${meta ? ` · ${meta}` : ''} `
  const rest = Math.max(2, Math.min(ctx.columns, 160) - head.length)
  return (
    <Box marginTop={1}>
      <Text wrap="truncate-end">
        <Text dimColor>── </Text>
        <Text bold>{title}</Text>
        {meta ? <Text dimColor> · {meta}</Text> : ''}
        <Text dimColor> {'─'.repeat(rest)}</Text>
      </Text>
    </Box>
  )
}

/** One dim row of the keys that work on this screen, then the header's own keys. */
export function Hints(ctx: Ctx, hints: string[]) {
  const { Box, Text } = ctx.ui
  return (
    <Box marginTop={1}>
      <Text dimColor wrap="wrap">
        {[...hints, ...stepHints(ctx)].filter(Boolean).join('  ·  ')}
      </Text>
    </Box>
  )
}

/** The header's steps a board names: questions or findings, then drafts or fixes. */
function steps(ctx: Ctx) {
  const { plan, round, view } = ctx
  const isReview = plan.kind === 'review'
  return {
    first: isReview ? 'Findings' : 'Questions',
    drafts: isReview ? 'Fixes' : 'Drafts',
    firstScreen: isReview && plan.review ? ('findings' as const) : ('clarify' as const),
    hasFirst: plan.review !== null || plan.clarify !== null,
    onFirst: view.screen === 'clarify' || view.screen === 'findings',
    hasDrafts: round !== undefined,
  }
}

/** The keys of the header that work from here, for the hint rows. */
function stepHints(ctx: Ctx): string[] {
  const s = steps(ctx)
  return [
    s.hasFirst && !s.onFirst ? `c ${s.first.toLowerCase()}` : '',
    s.hasDrafts && s.onFirst ? `s ${s.drafts.toLowerCase()}` : '',
    ctx.boards.length > 1 || ctx.isReadOnly ? 'l storyboards' : '',
    ctx.surface === 'terminal' ? (ctx.isFull ? 'f dock' : 'f full window') : '',
  ]
}

/** Widens the pane to the whole window (the dock stops at 45% of the terminal), and back. */
export function FullToggle(ctx: Ctx) {
  const { Button, Text } = ctx.ui
  if (ctx.surface !== 'terminal') return null
  return (
    <Button key="full" hotkey="f" plain onPress={() => ctx.act.setFull(!ctx.isFull)}>
      <Text color="suggestion">{ctx.isFull ? '⤡ Dock' : '⤢ Full window'}</Text>
    </Button>
  )
}

/**
 * Board title, round, and the phase stepper (Questions or Findings → Drafts or Fixes →
 * Implement). The steps are the pane's navigation: each reachable step is a button.
 */
export function Header(ctx: Ctx) {
  const { Box, Text, Button } = ctx.ui
  const { plan, round, act } = ctx
  const s = steps(ctx)
  const isReview = plan.kind === 'review'
  const isApproved = isApprovedPhase(plan.phase)

  const step = (label: string, state: 'done' | 'current' | 'todo', isHere: boolean) => (
    <Text color={isHere ? 'claude' : state === 'done' ? 'success' : undefined} bold={isHere} dimColor={state === 'todo' && !isHere}>
      {state === 'done' ? '✓' : state === 'current' ? '●' : '○'} {label}
    </Text>
  )
  // Questions asked again after drafts exist are the current step again.
  const firstState =
    plan.phase === 'clarify' || plan.phase === 'triage' || plan.phase === 'idle' ? 'current' : s.hasFirst ? 'done' : 'todo'
  const draftsState = isApproved ? 'done' : s.hasDrafts ? 'current' : 'todo'

  return (
    <Box flexDirection="column">
      <Box flexDirection="row" justifyContent="space-between">
        <Text bold color="claude" wrap="truncate-end">
          {plan.seq > 0 ? <Text dimColor>#{plan.seq} </Text> : ''}
          {isReview ? <Text color="suggestion">Review · </Text> : ''}
          {plan.title || (isReview ? 'Code review' : 'Storyboard')}
        </Text>
        <Box flexDirection="row" columnGap={2}>
          {round && <Text dimColor>round {round.n}</Text>}
          {FullToggle(ctx)}
          {(ctx.boards.length > 1 || ctx.isReadOnly) && (
            <Button key="boards" hotkey="l" plain onPress={() => act.go('list')}>
              <Text color="suggestion">☰ Storyboards ({ctx.boards.length})</Text>
            </Button>
          )}
        </Box>
      </Box>
      <Box flexDirection="row" flexWrap="wrap">
        {s.hasFirst && !s.onFirst ? (
          <Button key="step-questions" hotkey="c" plain onPress={() => act.go(s.firstScreen)}>
            {step(s.first, firstState, false)}
          </Button>
        ) : (
          step(s.first, firstState, s.onFirst)
        )}
        <Text dimColor> ── </Text>
        {s.hasDrafts && s.onFirst ? (
          <Button key="step-drafts" hotkey="s" plain onPress={() => act.go('story')}>
            {step(s.drafts, draftsState, false)}
          </Button>
        ) : (
          step(s.drafts, plan.phase === 'closed' ? 'todo' : draftsState, s.hasDrafts && !s.onFirst)
        )}
        <Text dimColor> ── </Text>
        {step('Implement', plan.phase === 'implemented' ? 'done' : isApproved ? 'current' : 'todo', false)}
      </Box>
      {ctx.isReadOnly && (
        <Box borderStyle="round" borderColor="suggestion" paddingX={1} marginTop={1} flexDirection="row" justifyContent="space-between" columnGap={1}>
          <Text color="suggestion" wrap="wrap">
            Earlier {isReview ? 'review' : 'storyboard'} · {PHASE_LABEL[plan.phase]} · read only
          </Text>
          <Button key="board-back" plain onPress={() => act.closeBoard()}>
            <Text color="claude">← Back{ctx.currentSeq > 0 ? ` to #${ctx.currentSeq}` : ''}</Text>
          </Button>
        </Box>
      )}
      {/* Before Claude's first answer the waiting screen says it; after, this banner does. */}
      {plan.isWaiting && !ctx.isReadOnly && plan.phase !== 'idle' && (
        <Box borderStyle="round" borderColor="inactive" paddingX={1} marginTop={1}>
          <Text dimColor italic>
            Claude is working on it. The pane updates when the next step is ready.
          </Text>
        </Box>
      )}
    </Box>
  )
}

/** Note kinds as radio chips (a Select cannot be clicked in the terminal). */
export function KindPicker(ctx: Ctx, kinds: NoteKind[] = KINDS) {
  const { Box, Text, Button } = ctx.ui
  const current = kinds.includes(ctx.view.noteKind) ? ctx.view.noteKind : 'comment'
  return (
    <Box flexDirection="column">
      <Box flexDirection="row" flexWrap="wrap" columnGap={2}>
        {kinds.map(kind => {
          const isOn = kind === current
          return (
            <Button key={`kind:${kind}`} plain onPress={() => ctx.act.setNoteKind(kind)}>
              <Text color={isOn ? 'claude' : undefined} bold={isOn} dimColor={!isOn}>
                {isOn ? '◉' : '○'} {KIND_LABEL[kind]}
              </Text>
            </Button>
          )
        })}
      </Box>
      <Text dimColor italic wrap="wrap">
        {KIND_HINT[current]}
      </Text>
    </Box>
  )
}

/**
 * The note composer, a bordered card: what it is about, the quoted lines, the kind,
 * the text, and explicit Add / Cancel buttons for the mouse. A note on a whole file
 * has no Elaborate kind: the file's "Ask Claude to elaborate" toggle is that.
 */
export function Composer(ctx: Ctx, opts: { title: string; target: NoteTarget }) {
  const { Box, Text, Button, Input } = ctx.ui
  const { view, act } = ctx
  const quote = opts.target.kind === 'lines' ? opts.target.quote : ''
  const kinds = opts.target.kind === 'node' ? KINDS.filter(k => k !== 'elaborate') : KINDS
  const kind = kinds.includes(view.noteKind) ? view.noteKind : 'comment'
  return (
    <Box flexDirection="column" borderStyle="round" borderColor="claude" paddingX={1} marginTop={1}>
      <Text bold>{opts.title}</Text>
      {quote && (
        <Text dimColor italic wrap="truncate-end">
          “{quote.split('\n')[0]?.trim()}”{quote.includes('\n') ? ' …' : ''}
        </Text>
      )}
      {KindPicker(ctx, kinds)}
      <Input
        key="note-text"
        placeholder={kind === 'elaborate' ? 'What should be made concrete? (optional)' : 'Your note… (Enter adds it)'}
        value={view.noteText}
        onInput={(text: string) => act.setNoteText(text)}
        onSubmit={(text: string) => {
          if (!text.trim() && kind !== 'elaborate') return
          act.addNote(opts.target, text.trim())
        }}
      />
      <Box flexDirection="row" columnGap={1}>
        <Button key="note-add" variant="primary" label="Add note" onPress={() => act.commitNote(opts.target)} />
        <Button key="note-cancel" label="Cancel" onPress={() => act.cancelNote()} />
      </Box>
    </Box>
  )
}

/** One note as a compact row, with its delete control while it can still change. */
export function NoteRow(ctx: Ctx, note: { id: string; kind: NoteKind; text: string }, where: string | null, indent = 0, canDelete = true) {
  const { Box, Text, Button } = ctx.ui
  return (
    <Box flexDirection="row" paddingLeft={indent} columnGap={1}>
      <Text color="suggestion" wrap="wrap">
        {KIND_GLYPH[note.kind]} <Text bold>#{note.id}</Text> {KIND_LABEL[note.kind]}
        {where ? <Text dimColor> · {where}</Text> : ''}
        {note.text ? <Text color={undefined}> — {note.text}</Text> : ''}
      </Text>
      {canDelete && !ctx.isReadOnly && (
        <Button key={`del:${note.id}`} plain onPress={() => ctx.act.deleteNote(note.id)}>
          <Text dimColor>✕</Text>
        </Button>
      )}
    </Box>
  )
}

/**
 * The feedback bar at the foot of every draft screen: what is pending, how much was
 * looked at, the note on the plan, Submit and Approve (confirmed). Once approved, how
 * the implementation goes.
 */
export function ActionBar(ctx: Ctx) {
  const { Box, Text, Button, Input } = ctx.ui
  const { plan, round, view, act } = ctx
  if (!round) return null
  const isReview = plan.kind === 'review'

  if (isApprovedPhase(plan.phase)) {
    const untouched = round.nodes.filter(n => !ctx.built.includes(n.id) && n.change !== 'delete')
    if (plan.phase === 'approved') {
      return (
        <Box flexDirection="column">
          {Section(ctx, 'Implementation', 'in progress')}
          <Text color="warning">● Claude is implementing the approved plan · {builtSummary(round, ctx.built)} so far</Text>
          {Verdicts(ctx)}
        </Box>
      )
    }
    return (
      <Box flexDirection="column">
        {Section(ctx, 'Implementation', 'done')}
        <Text color="success">
          {ICON.viewed} Implemented · {builtSummary(round, ctx.built)}
        </Text>
        {untouched.length > 0 && !ctx.isReadOnly && (
          <Text color="warning">
            {ICON.risk} Not written: {untouched.map(n => n.path).join(', ')}. Check Claude's summary, or ask it to finish.
          </Text>
        )}
        {Verdicts(ctx)}
        {!ctx.isReadOnly && (
          <Text dimColor wrap="wrap">
            Approved plan: {ctx.root ? `${ctx.root}/${plan.slug}/approved-plan.md` : 'not saved'}. For a follow-up, run /storyboard &lt;request&gt; (or
            /storyboard review) again: Claude builds on this one.
          </Text>
        )}
      </Box>
    )
  }
  // An earlier board's drafts: the header says it is read only and leads back.
  if (ctx.isReadOnly) return null

  // Claude asked questions again: they come first.
  if (plan.phase === 'clarify') {
    return (
      <Box flexDirection="column">
        {Section(ctx, 'Your feedback', `round ${round.n}`)}
        <Text color="warning" wrap="wrap">
          Claude has questions before the next round. Answer them first.
        </Text>
        <Box>
          <Button key="to-questions" variant="primary" label="Open the questions" onPress={() => act.go('clarify')} />
        </Box>
      </Box>
    )
  }

  const typed = view.composeGeneral && view.generalText.trim() ? 1 : 0
  const pending = pendingNotes(ctx)
  const count = pending.length + typed
  const byKind = KINDS.map(k => [k, pending.filter(n => n.kind === k).length] as const).filter(([, n]) => n > 0)
  const viewed = round.nodes.filter(n => ctx.visited.includes(n.id)).length
  const isBusy = plan.isWaiting

  return (
    <Box flexDirection="column">
      {Section(ctx, 'Your feedback', `round ${round.n}`)}
      <Text>
        <Text bold>{count}</Text> note{count === 1 ? '' : 's'}
        {byKind.length > 0 ? <Text dimColor> ({byKind.map(([k, n]) => `${n} ${KIND_LABEL[k].toLowerCase()}`).join(', ')})</Text> : ''}
        <Text dimColor>
          {'  ·  '}viewed {viewed}/{round.nodes.length} files
        </Text>
      </Text>
      {pending.filter(n => n.target.kind === 'general').map(n => NoteRow(ctx, n, 'whole plan', 2, !isBusy))}

      {view.composeGeneral && !isBusy && (
        <Box flexDirection="column" borderStyle="round" borderColor="claude" paddingX={1} marginTop={1}>
          <Text bold>Note on the whole plan</Text>
          <Input
            key="general"
            placeholder="Direction, missing pieces, overall concerns… (Enter adds it)"
            value={view.generalText}
            onInput={(text: string) => act.setGeneralText(text)}
            onSubmit={(text: string) => text.trim() && act.addNote({ kind: 'general' }, text.trim())}
          />
          <Box flexDirection="row" columnGap={1}>
            <Button key="general-add" variant="primary" label="Add note" onPress={() => act.commitGeneral()} />
            <Button key="general-cancel" label="Cancel" onPress={() => act.toggleGeneralNote()} />
          </Box>
        </Box>
      )}

      {view.confirmApprove && !isBusy ? (
        <Box flexDirection="column" borderStyle="round" borderColor="success" paddingX={1} marginTop={1}>
          <Text bold>
            Approve round {round.n} and start {isReview ? 'fixing' : 'implementing'}?
          </Text>
          <Text dimColor wrap="wrap">
            {count > 0
              ? `You have ${plural(count, 'unsent note')}. Send them with the approval and Claude applies them as it ${isReview ? 'fixes' : 'implements'}, with no new round; or drop them.`
              : 'Claude will write the code following these drafts.'}
          </Text>
          <Box flexDirection="row" flexWrap="wrap" columnGap={1}>
            {count > 0 && (
              <Button key="approve-notes" variant="primary" label={`Approve with ${plural(count, 'note')}`} onPress={() => act.approveConfirmed(true)} />
            )}
            <Button
              key="approve-yes"
              variant={count > 0 ? undefined : 'primary'}
              label={count > 0 ? 'Approve, drop notes' : 'Approve & implement'}
              onPress={() => act.approveConfirmed()}
            />
            <Button key="approve-no" label={isReview ? 'Keep reviewing the fixes' : 'Keep reviewing'} onPress={() => act.cancelApprove()} />
          </Box>
        </Box>
      ) : (
        <Box flexDirection="row" flexWrap="wrap" columnGap={1} marginTop={1}>
          <Button
            key="submit"
            variant={count > 0 && !isBusy ? 'primary' : undefined}
            dimColor={count === 0 || isBusy}
            label={count > 0 ? `Submit ${plural(count, 'note')}` : 'Submit feedback'}
            onPress={() => act.submitFeedback()}
          />
          <Button key="approve" dimColor={isBusy} label={isReview ? 'Approve fixes…' : 'Approve plan…'} onPress={() => !isBusy && act.approve()} />
          {!view.composeGeneral && !isBusy && (
            <Button key="general-open" plain label={`+ Note on the ${isReview ? 'fixes' : 'plan'}`} onPress={() => act.toggleGeneralNote()} />
          )}
        </Box>
      )}
    </Box>
  )
}

/** A review's findings after the fixes: resolved, still open, or not checked yet. */
export function Verdicts(ctx: Ctx) {
  const { Box, Text } = ctx.ui
  const r = ctx.plan.review
  if (!r) return null
  const fixed = r.findings.filter(f => ctx.triage[f.id]?.decision === 'fix')
  if (fixed.length === 0) return null
  const verdict = (id: string) => ctx.plan.verdicts.find(v => v.id === id)
  const resolved = fixed.filter(f => verdict(f.id)?.status === 'resolved').length
  return (
    <Box flexDirection="column">
      {Section(ctx, 'Findings', ctx.plan.verdicts.length > 0 ? `${resolved} of ${fixed.length} resolved` : 'not checked yet')}
      {fixed.map(f => {
        const v = verdict(f.id)
        return (
          <Text wrap="wrap">
            <Text color={v?.status === 'resolved' ? 'success' : v?.status === 'open' ? 'warning' : undefined} dimColor={!v}>
              {v?.status === 'resolved' ? '✓' : v?.status === 'open' ? ICON.risk : '○'} {f.id}
            </Text>{' '}
            {f.title}
            {v?.note ? <Text dimColor> — {v.note}</Text> : ''}
          </Text>
        )
      })}
    </Box>
  )
}
