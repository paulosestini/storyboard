import { mapRows } from '../../core/plan'
import { type Ctx, notesOnNode } from '../context'
import { Badge, ICON, LinkRow, Section } from './kit'

/** The change map: diagrams, then files as a tree of "this changes because of that". */
export function ChangeMap(ctx: Ctx, focus: string[]) {
  const { Box, Text } = ctx.ui
  const round = ctx.round
  if (!round) return null
  const isFocused = (id: string) => focus.includes(id)
  const changed = new Set(round.changedIds)
  const meta = `${round.nodes.length} file${round.nodes.length === 1 ? '' : 's'}${round.diagrams.length ? ` · ${round.diagrams.length} diagram${round.diagrams.length === 1 ? '' : 's'}` : ''}`

  const marks = (id: string, notes: number) => (
    <Text>
      {notes > 0 && (
        <Text color={ctx.theme.info}>
          {' '}
          {ICON.note}
          {notes}
        </Text>
      )}
      {changed.has(id) && (
        <Text color={ctx.theme.info} italic>
          {' '}
          changed
        </Text>
      )}
      {ctx.built.includes(id) && <Text color={ctx.theme.success}> built</Text>}
      {ctx.visited.includes(id) && <Text dimColor> {ICON.viewed}</Text>}
    </Text>
  )

  return (
    <Box flexDirection="column">
      {Section(ctx, 'Change map', meta)}
      <Text dimColor wrap="truncate-end">
        {ICON.focus} in this chapter · arrows: change drives change · {ICON.note} notes · {ICON.viewed} viewed
      </Text>

      {round.diagrams.map(d =>
        LinkRow(ctx, {
          key: `d:${d.id}`,
          label: d.title,
          scope: `diagram:${d.id}`,
          onPress: () => ctx.act.openDiagram(d.id),
          lead: <Text color={ctx.theme.accent}>{isFocused(d.id) ? `${ICON.focus} ` : '  '}◆ </Text>,
          link: d.title,
          linkBold: isFocused(d.id),
          rest: (
            <Text>
              <Text dimColor> diagram</Text>
              {marks(d.id, 0)}
            </Text>
          ),
        }),
      )}

      {mapRows(round).map((row, i) => {
        const n = row.node
        const isOn = isFocused(n.id)
        // Both rows of a file listed twice light together: one scope per file.
        return LinkRow(ctx, {
          key: `n:${n.id}:${i}`,
          label: n.path,
          scope: `file:${n.id}`,
          onPress: () => ctx.act.openNode(n.id),
          lead: (
            <Text>
              <Text color={ctx.theme.accent}>{isOn ? `${ICON.focus} ` : '  '}</Text>
              <Text dimColor>{row.prefix}</Text>
              {row.seeAbove ? <Text dimColor>↳ </Text> : <Text>{Badge(ctx, n.change)} </Text>}
            </Text>
          ),
          link: n.path,
          linkBold: isOn,
          linkDim: row.seeAbove,
          rest: row.seeAbove ? (
            <Text dimColor> (see above)</Text>
          ) : (
            <Text>
              {(n.fixes ?? []).length > 0 ? <Text color={ctx.theme.success}> fixes {n.fixes.join(' ')}</Text> : ''}
              {marks(n.id, notesOnNode(ctx, n.id).length)}
              <Text dimColor> · {row.edgeLabel ?? n.title}</Text>
            </Text>
          ),
        })
      })}

      {(round.quickFixes ?? []).length > 0 && Section(ctx, 'Quick fixes', `${round.quickFixes.length} · no draft`)}
      {(round.quickFixes ?? []).map(q => (
        <Text wrap="wrap">
          <Text color={ctx.theme.success}>
            {'  '}
            {q.finding}
          </Text>{' '}
          <Text bold>{q.path}</Text>
          <Text dimColor> · {q.description}</Text>
        </Text>
      ))}
    </Box>
  )
}
