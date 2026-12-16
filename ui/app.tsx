/** The whole pane: what it reads, then the screen it draws. */

import { lastRound } from '../core/board'
import type { Host } from '../core/host'
import { isPartlyDone } from '../core/plan'
import type { Board } from '../core/types'
import type { Actions, Ctx } from './context'
import type { Elements, Theme } from './elements'
import { startDrawing } from './fields'
import { homeScreen, type Screen, type UiState } from './view'
import { ClarifyView } from './views/clarify'
import { DiagramView } from './views/diagram'
import { DraftView } from './views/draft'
import { FindingsView } from './views/findings'
import { Header, Section } from './views/kit'
import { ListView } from './views/list'
import { Story } from './views/story'

/** Where the pane is drawn. */
export type Surface = {
  elements: Elements
  theme: Theme
  /** The width the views may use. */
  columns: number
  isFull: boolean
}

/** Everything the views need, read at once. `actionsFor` is told whether an earlier, read-only board is shown. */
export async function readContext(
  host: Host,
  ui: UiState,
  surface: Surface,
  actionsFor: (isReadOnly: boolean) => Actions,
): Promise<Ctx> {
  const { state } = host
  const current = await state.plan.get()
  const view = await ui.view.get()
  const viewing = await ui.viewing.get()
  // An earlier storyboard opened from the list is drawn from its saved copy, read-only.
  const plan = viewing?.plan ?? current
  const saved = await state.boards.get()
  const built = await state.built.get()
  const isStarted = current.phase !== 'idle' || current.isWaiting
  const boards: Board[] = [
    ...saved.filter(b => b.seq !== current.seq),
    ...(isStarted
      ? [
          {
            seq: current.seq,
            title: current.title,
            phase: current.phase,
            rounds: lastRound(current)?.n ?? 0,
            dir: '',
            kind: current.kind,
            isPartial: isPartlyDone(current, built),
          },
        ]
      : []),
  ].sort((a, b) => a.seq - b.seq)
  return {
    ui: surface.elements,
    theme: surface.theme,
    agent: host.agent,
    columns: surface.columns,
    isFull: surface.isFull,
    plan,
    round: lastRound(plan),
    prevRound: plan.rounds[plan.rounds.length - 2],
    notes: viewing?.notes ?? (await state.notes.get()),
    answers: viewing?.answers ?? (await state.answers.get()),
    view,
    visited: viewing ? [] : await state.visited.get(),
    built: viewing?.built ?? built,
    act: actionsFor(viewing !== null),
    isReadOnly: viewing !== null,
    boards,
    currentSeq: isStarted ? current.seq : 0,
    root: (await host.storageRoot().catch(() => null)) ?? '',
    triage: viewing?.triage ?? (await state.triage.get()),
    agents: viewing ? [] : await state.agents.get(),
  }
}

const SCREENS = {
  clarify: ClarifyView,
  findings: FindingsView,
  node: DraftView,
  diagram: DiagramView,
  story: Story,
} as const

/** Draws the pane. Nothing is awaited here: the fields drawn are this drawing's. */
export function App(ctx: Ctx) {
  const { Box } = ctx.ui
  const { plan, view } = ctx
  startDrawing()

  if (view.screen === 'list') return <Box flexDirection="column">{ListView(ctx)}</Box>
  if (plan.phase === 'idle') return plan.seq > 0 ? Waiting(ctx) : Welcome(ctx)

  // The screen in force: the one asked for if it has something to show, else the board's home.
  const has = (s: Screen) =>
    s === 'clarify' ? plan.clarify !== null : s === 'findings' ? plan.review !== null : ctx.round !== undefined
  const screen = has(view.screen) ? view.screen : homeScreen(plan)
  const shown: Ctx = { ...ctx, view: { ...view, screen } }
  return (
    <Box flexDirection="column">
      {Header(shown)}
      {SCREENS[screen](shown)}
    </Box>
  )
}

/** A started board before the agent's first answer in the pane: one line, and the subagents a review started. */
function Waiting(ctx: Ctx) {
  const { Box, Text } = ctx.ui
  const { plan } = ctx
  const { name } = ctx.agent
  return (
    <Box flexDirection="column">
      {Header(ctx)}
      <Box borderStyle="round" borderColor={ctx.theme.muted} paddingX={1} marginTop={1} flexDirection="column">
        <Text dimColor italic wrap="wrap">
          {!plan.isWaiting
            ? `${name} answered in the transcript instead of here. Reply there; the pane updates when ${name} shows its questions, findings or drafts.`
            : plan.kind === 'review'
              ? `${name} is reviewing ${plan.request ? `for: ${plan.request}` : 'the uncommitted changes'}. The findings to decide on will show up here.`
              : `${name} is reading your request and its references. The questions to settle will show up here.`}
        </Text>
        {ctx.agents.map((a, i) => (
          <Text wrap="truncate-end">
            <Text color={ctx.theme.accent}>◆ </Text>
            <Text dimColor>agent {i + 1}: </Text>
            {a}
          </Text>
        ))}
      </Box>
    </Box>
  )
}

/** No storyboard yet: how it works, and how to start. */
function Welcome(ctx: Ctx) {
  const { Box, Text } = ctx.ui
  const { name, command } = ctx.agent
  return (
    <Box flexDirection="column">
      <Text bold color={ctx.theme.accent}>
        Storyboard
      </Text>
      {Section(ctx, 'How it works')}
      <Text wrap="wrap">1. Describe what to build, citing references.</Text>
      <Text wrap="wrap">2. Settle {name}'s questions.</Text>
      <Text wrap="wrap">3. Walk through the drafts as a story and comment on lines and diagrams.</Text>
      <Text wrap="wrap">4. Approve, and {name} implements.</Text>
      <Text dimColor wrap="wrap">
        Or start from a review: {name} reviews the code, you decide on each finding, then the fixes go through the same
        steps.
      </Text>
      {Section(ctx, 'Start')}
      <Text wrap="wrap">
        <Text color={ctx.theme.accent}>{command} &lt;what you want to build&gt;</Text>
        <Text dimColor> starts a plan; each new request starts another, and {name} is told about the earlier ones</Text>
      </Text>
      <Text wrap="wrap">
        <Text color={ctx.theme.accent}>{command} review [what to look for]</Text>
        <Text dimColor> reviews the uncommitted changes, or what you name</Text>
      </Text>
    </Box>
  )
}
