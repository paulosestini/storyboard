import { isLocked, nodeLabel } from '../../core/util'
import { type Ctx, pendingNotes } from '../context'
import { type Cell, type Layout, layers, layoutDiagram } from '../layout'
import { ActionBar, Composer, Hints, ICON, LinkRow, NoteRow, Section } from './kit'

const edgeId = (from: string, to: string) => `${from}->${to}`

/** A diagram: layered boxes, as a list where they do not fit; every box and arrow takes a note. */
export function DiagramView(ctx: Ctx) {
  const { Box, Text, Button } = ctx.ui
  const { round, view, act } = ctx
  const d = round?.diagrams.find(x => x.id === view.target)
  if (!round || !d) return <Text dimColor>That diagram is no longer in the plan.</Text>

  const label = (id: string) => nodeLabel(d, id)
  const notes = pendingNotes(ctx).filter(n => n.target.kind === 'diagram' && n.target.diagram === d.id)
  const noted = new Set(notes.map(n => (n.target.kind === 'diagram' ? n.target.element : '')))
  const locked = isLocked(ctx.plan, ctx.isReadOnly, 'review')
  const laid = layoutDiagram(d, ctx.columns - 1)
  const rows = laid ? [] : layers(d)
  // A pick on an earlier or locked board would open no composer: none is shown as picked.
  const picked = locked ? null : view.element
  const pickedLabel =
    !picked || picked === '*'
      ? 'the whole diagram'
      : picked.includes('->')
        ? `arrow ${picked.split('->').map(label).join(' → ')}`
        : `box “${label(picked)}”`
  // An arrow in a list: picked in the accent, noted in blue, else dim.
  const Arrow = (id: string, isPicked: boolean, lead: string, text: string, rest: string) => {
    const color = isPicked ? ctx.theme.accent : noted.has(id) ? ctx.theme.info : undefined
    return LinkRow(ctx, {
      key: `edge:${id}`,
      label: text,
      scope: `edge:${d.id}:${id}`,
      onPress: () => act.pickElement(isPicked ? null : id),
      lead: <Text color={color ?? ctx.theme.accent}>{lead}</Text>,
      link: text,
      linkColor: color,
      linkBold: isPicked,
      linkDim: !color,
      rest: rest ? <Text dimColor>{rest}</Text> : '',
    })
  }
  // Where the drawing does not fit: the full window may give it room.
  const listIntro = ctx.isFull
    ? 'Too wide to draw; as a list:'
    : 'Too wide to draw in the pane: press f for the full window. As a list:'

  return (
    <Box flexDirection="column">
      <Box flexDirection="row" flexWrap="wrap" columnGap={1} marginTop={1}>
        <Button key="back" hotkey="b" label="‹ Story" onPress={() => act.go('story')} />
        <Text dimColor>diagram</Text>
      </Box>
      <Box flexDirection="column" marginTop={1}>
        <Text wrap="wrap">
          <Text color={ctx.theme.accent}>◆ </Text>
          <Text bold>{d.title}</Text>
          {round.changedIds.includes(d.id) && (
            <Text color={ctx.theme.info} italic>
              {' '}
              · changed in round {round.n}
            </Text>
          )}
        </Text>
        {d.caption && <Text dimColor>{d.caption}</Text>}
      </Box>

      {Section(ctx, 'Diagram', locked ? undefined : 'click a box or an arrow to comment')}
      {laid ? (
        <Box flexDirection="column">
          {Drawn(ctx, laid, picked, noted)}
          {Section(ctx, 'Arrows', `${d.edges.length}`)}
          {d.edges.map(e => {
            const id = edgeId(e.from, e.to)
            const isPicked = picked === id
            const mark = laid.markers.get(id)
            return Arrow(
              id,
              isPicked,
              `${isPicked ? '▌' : ' '} ${mark ? `${mark} ` : ''}`,
              `${label(e.from)} → ${label(e.to)}`,
              e.label ? ` · ${e.label}` : '',
            )
          })}
        </Box>
      ) : (
        <Text dimColor wrap="wrap">
          {listIntro}
        </Text>
      )}
      {!laid &&
        rows.map((row, r) => {
          const out = d.edges.filter(e => row.includes(e.from))
          return (
            <Box flexDirection="column">
              <Box flexDirection="row" flexWrap="wrap" columnGap={1}>
                {row.map(id => {
                  const node = d.nodes.find(n => n.id === id)!
                  const isPicked = picked === id
                  return (
                    <Box
                      key={`box:${id}`}
                      borderStyle="round"
                      borderColor={isPicked ? ctx.theme.accent : noted.has(id) ? ctx.theme.info : ctx.theme.muted}
                      paddingX={1}
                      flexDirection="column"
                    >
                      <Button key={`node:${id}`} plain onPress={() => act.pickElement(isPicked ? null : id)}>
                        <Text bold color={isPicked ? ctx.theme.accent : undefined}>
                          {node.label}
                        </Text>
                        {noted.has(id) ? <Text color={ctx.theme.info}> {ICON.note}</Text> : ''}
                      </Button>
                      {node.group && <Text dimColor>{node.group}</Text>}
                    </Box>
                  )
                })}
              </Box>
              {out.map(e => {
                const id = edgeId(e.from, e.to)
                const isPicked = picked === id
                const isBack = rows.findIndex(l => l.includes(e.to)) <= r
                return Arrow(
                  id,
                  isPicked,
                  `${isPicked ? '▌' : ' '} ${isBack ? '↺' : '↓'} `,
                  `${label(e.from)} ─${e.label ? ` ${e.label} ` : ''}─▶ ${label(e.to)}`,
                  '',
                )
              })}
            </Box>
          )
        })}

      {(!locked || notes.length > 0) && Section(ctx, 'Comment')}
      {locked ? null : picked ? (
        Composer(ctx, {
          title: `Note on ${pickedLabel}`,
          target: { kind: 'diagram', diagram: d.id, element: picked, label: pickedLabel },
        })
      ) : (
        <Box flexDirection="column">
          <Text dimColor>Click a box or an arrow above, or:</Text>
          <Button key="whole-diagram" label="+ Note on the whole diagram" onPress={() => act.pickElement('*')} />
        </Box>
      )}
      {notes.map(note => NoteRow(ctx, note, note.target.kind === 'diagram' ? note.target.label : null, 0, !locked))}

      {ActionBar(ctx)}
      {Hints(ctx, ['b story', locked ? '' : 'click again to unpick'])}
    </Box>
  )
}

/** The laid-out diagram, centered: boxes and their labels are buttons, as are arrowheads and arrow labels. */
function Drawn(ctx: Ctx, laid: Layout, picked: string | null, noted: Set<string>) {
  const { Box, Text, Button } = ctx.ui
  const pad = Math.max(0, Math.floor((ctx.columns - laid.width) / 2))
  const pick = (id: string) => ctx.act.pickElement(picked === id ? null : id)
  const edgeColor = (c: Cell) =>
    c.edges?.includes(picked ?? '') ? ctx.theme.accent : c.edges?.some(e => noted.has(e)) ? ctx.theme.info : undefined
  const keyOf = (c: Cell) => `${c.kind}|${c.node ?? ''}|${c.line ?? ''}|${c.edges?.[0] ?? ''}`
  return (
    <Box flexDirection="column" paddingLeft={pad}>
      {laid.grid.map(row => {
        const runs: Cell[][] = []
        for (const c of row) {
          const last = runs[runs.length - 1]
          if (last && keyOf(last[0]!) === keyOf(c)) last.push(c)
          else runs.push([c])
        }
        return (
          <Box flexDirection="row">
            {runs.map(cells => {
              const c = cells[0]!
              const text = cells.map(x => x.ch).join('')
              const node = c.node ?? ''
              const isPicked = node !== '' && picked === node
              if (c.kind === 'space') return <Text>{text}</Text>
              if (c.kind === 'border' || c.kind === 'sub') {
                const color = isPicked
                  ? ctx.theme.accent
                  : noted.has(node)
                    ? ctx.theme.info
                    : c.kind === 'border'
                      ? ctx.theme.muted
                      : undefined
                return (
                  <Text color={color} dimColor={c.kind === 'sub' && !isPicked}>
                    {text}
                  </Text>
                )
              }
              if (c.kind === 'label') {
                return (
                  <Button key={c.line ? `node:${node}:${c.line}` : `node:${node}`} plain onPress={() => pick(node)}>
                    <Text bold color={isPicked ? ctx.theme.accent : undefined}>
                      {text}
                    </Text>
                  </Button>
                )
              }
              const edge = c.edges?.[0] ?? ''
              const color = edgeColor(c)
              if (c.kind === 'edge')
                return (
                  <Text color={color} dimColor={!color}>
                    {text}
                  </Text>
                )
              return (
                <Button key={`${c.kind}:${edge}`} plain onPress={() => pick(edge)}>
                  <Text
                    color={color ?? (c.kind === 'marker' ? ctx.theme.info : undefined)}
                    bold={c.kind !== 'elabel'}
                    dimColor={c.kind === 'elabel' && !color}
                    italic={c.kind === 'elabel'}
                  >
                    {text}
                  </Text>
                </Button>
              )
            })}
          </Box>
        )
      })}
    </Box>
  )
}
