import { chaptersOf, labelOf } from '../../core/plan'
import type { Ctx } from '../context'
import { ActionBar, Hints, Section } from './kit'
import { FilesSection } from './map'

/** The story: one chapter at a time, with the files lighting up what the chapter is about. */
export function Story(ctx: Ctx) {
  const { Box, Text, Button, Markdown } = ctx.ui
  const { round, act } = ctx
  if (!round) return null
  const chapters = chaptersOf(ctx.plan, round)
  const index = Math.min(Math.max(0, ctx.view.chapter), chapters.length - 1)
  const chapter = chapters[index]!
  const prev = chapters[index - 1]
  const next = chapters[index + 1]
  const focusable = chapter.focus.filter(
    id => round.nodes.some(n => n.id === id) || round.diagrams.some(d => d.id === id),
  )

  return (
    <Box flexDirection="column">
      {Section(ctx, 'Story', `chapter ${index + 1} of ${chapters.length}`)}
      <Box flexDirection="row" flexWrap="wrap" columnGap={1}>
        {chapters.map((_, i) => (
          <Button key={`ch:${i}`} plain onPress={() => act.setChapter(i)}>
            <Text color={i === index ? ctx.theme.accent : undefined} dimColor={i > index} bold={i === index}>
              {i === index ? '●' : i < index ? '◉' : '○'}
            </Text>
          </Button>
        ))}
      </Box>
      <Box marginTop={1}>
        <Text bold color={ctx.theme.accent}>
          {chapter.title}
        </Text>
      </Box>
      <Markdown key={`ch-text:${chapter.id}`} text={chapter.narrative} />

      {focusable.length > 0 && (
        <Box flexDirection="row" flexWrap="wrap" columnGap={1} marginTop={1}>
          <Text dimColor>Open:</Text>
          {focusable.map(id => {
            const isDiagram = round.diagrams.some(d => d.id === id)
            return (
              <Button
                key={`open:${id}`}
                label={`${isDiagram ? '◆ ' : ''}${labelOf(round, id)}`}
                onPress={() => (isDiagram ? act.openDiagram(id) : act.openNode(id))}
              />
            )
          })}
        </Box>
      )}

      <Box flexDirection="row" flexWrap="wrap" columnGap={1} marginTop={1}>
        <Button
          key="prev"
          hotkey="p"
          label="◀ Previous"
          dimColor={!prev}
          onPress={() => prev && act.setChapter(index - 1)}
        />
        {next ? (
          <Button
            key="next"
            hotkey="n"
            variant="primary"
            label={`Next: ${next.title} ▶`}
            onPress={() => act.setChapter(index + 1)}
          />
        ) : (
          <Text dimColor>
            {' '}
            End of the story.
            {ctx.plan.phase === 'review' && !ctx.isReadOnly ? ' Review the files, then submit or approve.' : ''}
          </Text>
        )}
      </Box>

      {FilesSection(ctx, chapter.focus)}
      {ActionBar(ctx)}
      {Hints(ctx, [
        'p/n chapters',
        round.nodes.length > 0 ? `t ${ctx.view.filesAs === 'tree' ? 'change map' : 'file tree'}` : '',
        'click a file to open its draft',
      ])}
    </Box>
  )
}
