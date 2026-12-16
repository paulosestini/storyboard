import { isLocked } from '../../core/util'
import type { Ctx } from '../context'
import { field } from '../fields'
import { Hints, ICON, Section } from './kit'

/** The clarification round: what the agent understood, one card per point, the decisions so far. */
export function ClarifyView(ctx: Ctx) {
  const { Box, Text, Button, ListButton, Input, Markdown } = ctx.ui
  const { plan, answers, act } = ctx
  const c = plan.clarify
  if (!c) return <Text dimColor>No open questions.</Text>
  const isAnswered = (id: string) => Boolean(answers[id]?.choice || answers[id]?.text.trim())
  const answered = c.points.filter(p => isAnswered(p.id)).length
  const left = c.points.length - answered
  const locked = isLocked(plan, ctx.isReadOnly, 'clarify')

  return (
    <Box flexDirection="column">
      {c.context !== '' && Section(ctx, `What ${ctx.agent.name} understood`)}
      {c.context !== '' && <Markdown key="context" text={c.context} />}

      {Section(ctx, `Questions · round ${c.n}`, `${answered} of ${c.points.length} answered`)}

      {c.points.map((p, i) => {
        const a = answers[p.id]
        const isDone = isAnswered(p.id)
        return (
          <Box
            key={`point:${p.id}`}
            flexDirection="column"
            borderStyle="round"
            borderColor={isDone ? ctx.theme.success : ctx.theme.muted}
            paddingX={1}
            marginTop={1}
          >
            <Box flexDirection="row" justifyContent="space-between">
              <Text wrap="truncate-end">
                <Text color={ctx.theme.accent} bold>
                  {p.id}
                </Text>
                <Text dimColor> · </Text>
                <Text bold>{p.topic}</Text>
              </Text>
              <Text color={isDone ? ctx.theme.success : undefined} dimColor={!isDone}>
                {isDone ? `${ICON.viewed} answered` : `${i + 1}/${c.points.length}`}
              </Text>
            </Box>
            <Text wrap="wrap">{p.question}</Text>
            {p.why && (
              <Text dimColor wrap="wrap">
                Why it matters: {p.why}
              </Text>
            )}
            {p.options.length > 0 && (
              <Box flexDirection="column" marginTop={1}>
                {p.options.map((o, k) => {
                  const isOn = a?.choice === o.label
                  const isRecommended = p.recommendation?.startsWith(o.label) ?? false
                  return (
                    <ListButton
                      key={`opt:${p.id}:${k}`}
                      plain
                      onPress={() => !locked && act.setAnswerChoice(p.id, o.label)}
                    >
                      <Text wrap="wrap">
                        <Text color={isOn ? ctx.theme.accent : undefined} bold={isOn}>
                          {isOn ? '◉ ' : '○ '}
                          {o.label}
                        </Text>
                        {isRecommended ? <Text color={ctx.theme.accent}> · recommended</Text> : ''}
                        {o.implication ? <Text dimColor> — {o.implication}</Text> : ''}
                      </Text>
                    </ListButton>
                  )
                })}
              </Box>
            )}
            {p.recommendation && !p.options.some(o => p.recommendation!.startsWith(o.label)) && (
              <Text wrap="wrap">
                <Text color={ctx.theme.accent} bold>
                  {ctx.agent.name} suggests:{' '}
                </Text>
                {p.recommendation}
              </Text>
            )}
            <Box marginTop={1}>
              <Input
                {...field(`text:${plan.seq}:${c.n}:${p.id}`, a?.text ?? '')}
                label={p.options.length > 0 ? 'Comment' : 'Answer'}
                placeholder={p.options.length > 0 ? 'Optional: add context or a different idea' : 'Type your answer'}
                onInput={(text: string) => !locked && act.setAnswerText(p.id, text)}
                onSubmit={(text: string) => !locked && act.setAnswerText(p.id, text)}
              />
            </Box>
          </Box>
        )
      })}

      {plan.decisions.length > 0 && Section(ctx, 'Agreed so far', `${plan.decisions.length}`)}
      {plan.decisions.map(d => (
        <Text wrap="wrap">
          <Text color={ctx.theme.success}>
            {ICON.viewed} {d.id}
          </Text>{' '}
          {d.decision}
        </Text>
      ))}

      {Section(ctx, 'Send')}
      {locked ? (
        <Text dimColor italic>
          {ctx.isReadOnly
            ? `An earlier ${plan.kind === 'review' ? 'review' : 'storyboard'}: read only.`
            : 'Answers sent.'}
        </Text>
      ) : (
        <Box flexDirection="column">
          {left > 0 && (
            <Text dimColor wrap="wrap">
              {left} unanswered: {ctx.agent.name} will go with its recommendation there.
            </Text>
          )}
          <Box flexDirection="row" columnGap={1}>
            <Button
              key="send-answers"
              variant="primary"
              label={`Send answers to ${ctx.agent.name}`}
              onPress={() => act.sendAnswers()}
            />
            {ctx.round && (
              <Button
                key="to-story"
                label={plan.kind === 'review' ? 'Back to the fixes' : 'Back to the drafts'}
                onPress={() => act.go('story')}
              />
            )}
          </Box>
        </Box>
      )}
      {Hints(ctx, locked ? [] : ['click an option to pick it, again to unpick'])}
    </Box>
  )
}
