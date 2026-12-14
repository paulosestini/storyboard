/**
 * The session's storyboards, oldest first. The current one opens as usual;
 * an earlier one opens read-only, so its drafts, notes and replies can be
 * looked up while a follow-up is planned.
 */
import type { Phase } from '../../types'
import { homeScreen } from '../plan'
import { PHASE_LABEL, type Ctx } from './common'
import { FullToggle, Hints, ICON, Section } from './kit'

const PHASE_COLOR: Record<Phase, string | undefined> = {
  idle: undefined,
  clarify: 'suggestion',
  triage: 'suggestion',
  review: 'suggestion',
  approved: 'warning',
  implemented: 'success',
  closed: 'inactive',
}

export function ListView(ctx: Ctx) {
  const { Box, Text, Button } = ctx.ui
  const { act, boards } = ctx
  const shown = ctx.isReadOnly ? ctx.plan.seq : ctx.currentSeq

  return (
    <Box flexDirection="column">
      <Box flexDirection="row" justifyContent="space-between">
        <Text bold color="claude">
          Storyboards in this session
        </Text>
        <Box flexDirection="row" columnGap={2}>
          {FullToggle(ctx)}
          <Button key="list-back" hotkey="b" plain onPress={() => act.go(homeScreen(ctx.plan))}>
            <Text color="claude">← Back</Text>
          </Button>
        </Box>
      </Box>

      {Section(ctx, 'Storyboards', `${boards.length}`)}
      {boards.length === 0 && <Text dimColor>None yet. Start one with /storyboard &lt;what you want to build&gt;, or /storyboard review.</Text>}
      {boards.map(b => {
        const isCurrent = b.seq === ctx.currentSeq
        const isShown = b.seq === shown
        return (
          <Button key={`board:${b.seq}`} plain onPress={() => act.openBoard(b.seq)}>
            <Box flexDirection="row" columnGap={1}>
              <Text color={isShown ? 'claude' : undefined}>{isShown ? ICON.focus : ' '}</Text>
              <Text dimColor>#{b.seq}</Text>
              <Text color={b.kind === 'review' ? 'suggestion' : 'claude'}>{b.kind === 'review' ? 'Review' : 'Plan  '}</Text>
              <Box flexGrow={1}>
                <Text bold={isShown} wrap="truncate-end">
                  {b.title || 'Untitled'}
                </Text>
              </Box>
              <Text color={PHASE_COLOR[b.phase]}>
                {b.phase === 'implemented' ? `${ICON.viewed} ` : ''}
                {PHASE_LABEL[b.phase]}
              </Text>
              {b.rounds > 0 && <Text dimColor>· {b.rounds} round{b.rounds === 1 ? '' : 's'}</Text>}
              <Text color="claude">{isCurrent ? '· current' : '· read only'}</Text>
            </Box>
          </Button>
        )
      })}

      {Section(ctx, 'Follow-ups')}
      <Text wrap="wrap">
        <Text color="claude">/storyboard &lt;request&gt;</Text>
        <Text dimColor> starts the next storyboard. Claude is told about every one above and reads the approved plans it builds on.</Text>
      </Text>
      <Text wrap="wrap">
        <Text color="claude">/storyboard review [what to look for]</Text>
        <Text dimColor> reviews the uncommitted changes (or what you name); findings you marked not a bug are not raised again.</Text>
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
