/**
 * The session's storyboards, oldest first. The current one opens as usual;
 * an earlier one opens read-only, so its drafts, notes and replies can be
 * looked up while a follow-up is planned.
 */
import type { Phase } from '../../core/types'
import { type Ctx, phaseLabel } from '../context'
import type { Tone } from '../elements'
import { homeScreen } from '../view'
import { FullToggle, Hints, ICON, Section } from './kit'

const PHASE_TONE: Record<Phase, Tone | undefined> = {
  idle: undefined,
  clarify: 'info',
  triage: 'info',
  review: 'info',
  approved: 'warning',
  implemented: 'success',
  closed: 'muted',
}

export function ListView(ctx: Ctx) {
  const { Box, Text, Button } = ctx.ui
  const { act, boards } = ctx
  const shown = ctx.isReadOnly ? ctx.plan.seq : ctx.currentSeq

  return (
    <Box flexDirection="column">
      <Box flexDirection="row" justifyContent="space-between">
        <Text bold color={ctx.theme.accent}>
          Storyboards in this session
        </Text>
        <Box flexDirection="row" columnGap={2}>
          {FullToggle(ctx)}
          <Button key="list-back" hotkey="b" plain onPress={() => act.go(homeScreen(ctx.plan))}>
            <Text color={ctx.theme.accent}>← Back</Text>
          </Button>
        </Box>
      </Box>

      {Section(ctx, 'Storyboards', `${boards.length}`)}
      {boards.length === 0 && (
        <Text dimColor>
          None yet. Start one with {ctx.agent.command} &lt;what you want to build&gt;, or {ctx.agent.command} review.
        </Text>
      )}
      {boards.map(b => {
        const isCurrent = b.seq === ctx.currentSeq
        const isShown = b.seq === shown
        const tone = b.isPartial ? 'warning' : PHASE_TONE[b.phase]
        return (
          <Button key={`board:${b.seq}`} plain onPress={() => act.openBoard(b.seq)}>
            <Box flexDirection="row" columnGap={1}>
              <Text color={isShown ? ctx.theme.accent : undefined}>{isShown ? ICON.focus : ' '}</Text>
              <Text dimColor>#{b.seq}</Text>
              <Text color={b.kind === 'review' ? ctx.theme.info : ctx.theme.accent}>
                {b.kind === 'review' ? 'Review' : 'Plan  '}
              </Text>
              <Box flexGrow={1}>
                <Text bold={isShown} wrap="truncate-end">
                  {b.title || 'Untitled'}
                </Text>
              </Box>
              <Text color={tone && ctx.theme[tone]}>
                {b.phase === 'implemented' && !b.isPartial ? `${ICON.viewed} ` : ''}
                {phaseLabel(b.phase, b.isPartial)}
              </Text>
              {b.rounds > 0 && (
                <Text dimColor>
                  · {b.rounds} round{b.rounds === 1 ? '' : 's'}
                </Text>
              )}
              <Text color={ctx.theme.accent}>{isCurrent ? '· current' : '· read only'}</Text>
            </Box>
          </Button>
        )
      })}

      {Section(ctx, 'Follow-ups')}
      <Text wrap="wrap">
        <Text color={ctx.theme.accent}>{ctx.agent.command} &lt;request&gt;</Text>
        <Text dimColor>
          {' '}
          starts the next storyboard. {ctx.agent.name} is told about every one above and reads the approved plans it
          builds on.
        </Text>
      </Text>
      <Text wrap="wrap">
        <Text color={ctx.theme.accent}>{ctx.agent.command} review [what to look for]</Text>
        <Text dimColor>
          {' '}
          reviews the uncommitted changes (or what you name); findings you marked not a bug are not raised again.
        </Text>
      </Text>
      {ctx.root && (
        <Text dimColor wrap="wrap">
          Saved with this session in {ctx.root}
        </Text>
      )}
      {Hints(ctx, ['click a storyboard to open it', 'b back'])}
    </Box>
  )
}
