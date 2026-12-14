import type { Diagram } from '../../types'
import { diagramSvg, layoutDiagram, type Cell, type Layout } from '../layout'
import { layers } from '../plan'
import { isLocked, nodeLabel } from '../util'
import { pendingNotes, type Ctx } from './common'
import { ActionBar, Composer, Hints, ICON, LinkRow, NoteRow, Section } from './kit'

const edgeId = (from: string, to: string) => `${from}->${to}`

/** A diagram: layered boxes on the terminal, SVG elsewhere; every box and arrow takes a note. */
export function DiagramView(ctx: Ctx) {
  const { Box, Text, Button } = ctx.ui
  const { round, view, act } = ctx
  const d = round?.diagrams.find(x => x.id === view.target)
  if (!round || !d) return <Text dimColor>That diagram is no longer in the plan.</Text>

  const label = (id: string) => nodeLabel(d, id)
  const notes = pendingNotes(ctx).filter(n => n.target.kind === 'diagram' && n.target.diagram === d.id)
  const noted = new Set(notes.map(n => (n.target.kind === 'diagram' ? n.target.element : '')))
  const locked = isLocked(ctx.plan, ctx.isReadOnly, 'review')
  const laid = ctx.surface === 'terminal' ? layoutDiagram(d, ctx.columns - 1) : null
  const rows = laid ? [] : layers(d)
  const Svg = ctx.ui.Svg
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
    const color = isPicked ? 'claude' : noted.has(id) ? 'suggestion' : undefined
    return LinkRow(ctx, {
      key: `edge:${id}`,
      label: text,
      scope: `edge:${d.id}:${id}`,
      onPress: () => act.pickElement(isPicked ? null : id),
      lead: <Text color={color ?? 'claude'}>{lead}</Text>,
      link: text,
      linkColor: color,
      linkBold: isPicked,
      linkDim: !color,
      rest: rest ? <Text dimColor>{rest}</Text> : '',
    })
  }
  // Where the drawing does not fit: the terminal can widen; elsewhere the SVG is above.
  const listIntro =
    ctx.surface !== 'terminal'
      ? locked
        ? 'Its boxes and arrows:'
        : 'Click a box or an arrow below to comment:'
      : ctx.isFull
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
          <Text color="claude">◆ </Text>
          <Text bold>{d.title}</Text>
          {round.changedIds.includes(d.id) && <Text color="suggestion" italic> · changed in round {round.n}</Text>}
        </Text>
        {d.caption && <Text dimColor>{d.caption}</Text>}
      </Box>

      {Section(ctx, 'Diagram', locked ? undefined : 'click a box or an arrow to comment')}
      {ctx.surface === 'desktop' && Svg ? <Svg source={diagramSvg(d)} alt={altText(d)} /> : null}
      {laid ? (
        <Box flexDirection="column">
          {Drawn(ctx, laid, picked, noted)}
          {Section(ctx, 'Arrows', `${d.edges.length}`)}
          {d.edges.map(e => {
            const id = edgeId(e.from, e.to)
            const isPicked = picked === id
            const mark = laid.markers.get(id)
            return Arrow(id, isPicked, `${isPicked ? '▌' : ' '} ${mark ? `${mark} ` : ''}`, `${label(e.from)} → ${label(e.to)}`, e.label ? ` · ${e.label}` : '')
          })}
        </Box>
      ) : (
        <Text dimColor wrap="wrap">{listIntro}</Text>
      )}
      {!laid && rows.map((row, r) => {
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
                    borderColor={isPicked ? 'claude' : noted.has(id) ? 'suggestion' : 'inactive'}
                    paddingX={1}
                    flexDirection="column"
                  >
                    <Button key={`node:${id}`} plain onPress={() => act.pickElement(isPicked ? null : id)}>
                      <Text bold color={isPicked ? 'claude' : undefined}>
                        {node.label}
                      </Text>
                      {noted.has(id) ? <Text color="suggestion"> {ICON.note}</Text> : ''}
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
              return Arrow(id, isPicked, `${isPicked ? '▌' : ' '} ${isBack ? '↺' : '↓'} `, `${label(e.from)} ─${e.label ? ` ${e.label} ` : ''}─▶ ${label(e.to)}`, '')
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

function altText(d: Diagram): string {
  return `${d.title}: ${d.edges.map(e => `${nodeLabel(d, e.from)} to ${nodeLabel(d, e.to)}`).join('; ') || d.nodes.map(n => n.label).join(', ')}`
}

/** The laid-out diagram, centered: boxes and their labels are buttons, as are arrowheads and arrow labels. */
function Drawn(ctx: Ctx, laid: Layout, picked: string | null, noted: Set<string>) {
  const { Box, Text, Button } = ctx.ui
  const pad = Math.max(0, Math.floor((ctx.columns - laid.width) / 2))
  const pick = (id: string) => ctx.act.pickElement(picked === id ? null : id)
  const edgeColor = (c: Cell) =>
    c.edges?.includes(picked ?? '') ? 'claude' : c.edges?.some(e => noted.has(e)) ? 'suggestion' : undefined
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
                const color = isPicked ? 'claude' : noted.has(node) ? 'suggestion' : c.kind === 'border' ? 'inactive' : undefined
                return <Text color={color} dimColor={c.kind === 'sub' && !isPicked}>{text}</Text>
              }
              if (c.kind === 'label') {
                return (
                  <Button key={c.line ? `node:${node}:${c.line}` : `node:${node}`} plain onPress={() => pick(node)}>
                    <Text bold color={isPicked ? 'claude' : undefined}>{text}</Text>
                  </Button>
                )
              }
              const edge = c.edges?.[0] ?? ''
              const color = edgeColor(c)
              if (c.kind === 'edge') return <Text color={color} dimColor={!color}>{text}</Text>
              return (
                <Button key={`${c.kind}:${edge}`} plain onPress={() => pick(edge)}>
                  <Text color={color ?? (c.kind === 'marker' ? 'suggestion' : undefined)} bold={c.kind !== 'elabel'} dimColor={c.kind === 'elabel' && !color} italic={c.kind === 'elabel'}>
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
