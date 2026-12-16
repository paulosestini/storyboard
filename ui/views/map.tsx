import { type MapRow, mapRows } from '../../core/plan'
import type { DraftNode } from '../../core/types'
import { isApprovedPhase } from '../../core/util'
import { type Ctx, notesOnNode } from '../context'
import { type TreeRow, treeRows } from '../tree'
import type { FilesAs } from '../view'
import { Badge, ICON, LinkRow, Section } from './kit'

const VIEWS: { id: FilesAs; label: string }[] = [
  { id: 'map', label: 'Change map' },
  { id: 'tree', label: 'File tree' },
]

/** The plan's files, after its diagrams: as a map of "this changes because of that", or by folder. */
export function FilesSection(ctx: Ctx, focus: string[]) {
  const { Box, Text } = ctx.ui
  const round = ctx.round
  if (!round) return null
  const isTree = ctx.view.filesAs === 'tree'
  const isFocused = (id: string) => focus.includes(id)
  const changed = new Set(round.changedIds)
  const isApproved = isApprovedPhase(ctx.plan.phase)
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
      {ctx.built.includes(id) && <Text color={ctx.theme.success}> {ICON.done} done</Text>}
      {!isApproved && ctx.visited.includes(id) && <Text dimColor> {ICON.viewed}</Text>}
    </Text>
  )

  const lead = (n: DraftNode, prefix: string, seeAbove = false) => (
    <Text>
      <Text color={ctx.theme.accent}>{isFocused(n.id) ? `${ICON.focus} ` : '  '}</Text>
      <Text dimColor>{prefix}</Text>
      {seeAbove ? <Text dimColor>↳ </Text> : <Text>{Badge(ctx, n.change)} </Text>}
    </Text>
  )

  /** What follows a file's name and marks in both views: what it fixes, then `text`. */
  const details = (n: DraftNode, text: string) => (
    <Text>
      {(n.fixes ?? []).length > 0 ? <Text color={ctx.theme.success}> fixes {n.fixes.join(' ')}</Text> : ''}
      <Text dimColor> · {text}</Text>
    </Text>
  )

  const mapRow = ({ node: n, prefix, edgeLabel, seeAbove }: MapRow, i: number) =>
    // Both rows of a file listed twice light together: one scope per file.
    LinkRow(ctx, {
      key: `n:${n.id}:${i}`,
      label: n.path,
      scope: `file:${n.id}`,
      onPress: () => ctx.act.openNode(n.id),
      lead: lead(n, prefix, seeAbove),
      link: n.path,
      linkBold: isFocused(n.id),
      linkDim: seeAbove,
      marks: seeAbove ? undefined : marks(n.id, notesOnNode(ctx, n.id).length),
      isOneLine: true,
      rest: seeAbove ? <Text dimColor> (see above)</Text> : details(n, edgeLabel ?? n.title),
    })

  const treeRow = ({ node: n, prefix, name }: TreeRow) =>
    n ? (
      LinkRow(ctx, {
        key: `t:${n.id}`,
        label: n.path,
        scope: `file:${n.id}`,
        onPress: () => ctx.act.openNode(n.id),
        lead: lead(n, prefix),
        link: name,
        linkBold: isFocused(n.id),
        marks: marks(n.id, notesOnNode(ctx, n.id).length),
        isOneLine: true,
        rest: details(n, n.title),
      })
    ) : (
      // A pressable row starts one column in, after the place of its pointer bar: so does this one.
      <Box paddingLeft={1}>
        <Text dimColor wrap="truncate-end">{`  ${prefix}${name}/`}</Text>
      </Box>
    )

  return (
    <Box flexDirection="column">
      {Section(ctx, 'Files', meta)}
      {round.nodes.length > 0 && ViewPicker(ctx)}
      <Text dimColor wrap="truncate-end">
        {ICON.focus} in this chapter{isTree ? '' : ' · arrows: change drives change'} · {ICON.note} notes ·{' '}
        {isApproved ? `${ICON.done} done` : `${ICON.viewed} viewed`}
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
          marks: marks(d.id, 0),
          isOneLine: true,
          rest: <Text dimColor> diagram</Text>,
        }),
      )}

      {isTree ? treeRows(round.nodes).map(treeRow) : mapRows(round).map(mapRow)}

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

/** The two views of the files as radio chips. The key is on the one that is off, so it always switches. */
function ViewPicker(ctx: Ctx) {
  const { Box, Text, Button } = ctx.ui
  return (
    <Box flexDirection="row" flexWrap="wrap" columnGap={2}>
      {VIEWS.map(({ id, label }) => {
        const isOn = id === ctx.view.filesAs
        return (
          <Button key={`files:${id}`} plain hotkey={isOn ? undefined : 't'} onPress={() => ctx.act.showFilesAs(id)}>
            <Text color={isOn ? ctx.theme.accent : undefined} bold={isOn} dimColor={!isOn}>
              {isOn ? '◉' : '○'} {label}
            </Text>
          </Button>
        )
      })}
    </Box>
  )
}
