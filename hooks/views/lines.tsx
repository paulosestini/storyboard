/**
 * A draft's lines, drawn by a `Client` surface module so selecting them is
 * immediate: it runs on the drawing thread and owns the pointer over its rows.
 *
 * - Click a line to select it, click it again to clear it.
 * - Drag across lines to select a range (the region holds the pointer while the
 *   button is down, so the terminal does not select text instead).
 * - Shift-click extends the selection to the line clicked.
 * - With the region focused (after a click): ↑/↓ move, Shift+↑/↓ extend.
 *
 * The selection is shown at once and posted to the hooks module when the pointer
 * comes up (or a key moves it): `{ sel: { from, to } }`, or `{ sel: null }`.
 */
import type { ClientModule, ClientPointerEvent, ClientKeyEvent } from 'claude-code'

/** One drawn row: a draft line (`line` ≥ 1) or a hunk header between them (`line` 0). */
export type LineRow = {
  line: number
  kind: 'code' | 'elided' | 'hunk'
  text: string
  /** The file line number, as drawn in the gutter. */
  no: string
  mark: string
  /** A theme key, or '' for the default colour (props hold no undefined). */
  markColor: string
  /** Added or removed: its sign is marked in the diff colour. '' for context. */
  tone: 'add' | 'remove' | ''
  flag: string
  flagColor: string
}

export type LinesProps = {
  rows: LineRow[]
  gutter: number
  language: string | null
  path: string
  sel: { from: number; to: number } | null
  isReadOnly: boolean
}

type Sel = { from: number; to: number } | null

/**
 * Added and removed lines are marked in the gutter only: its number, flag and sign in
 * the theme's diff colour, a strip down the side. The code keeps the terminal's own
 * background: any tint behind it, full or dimmed, washes out its syntax colours.
 */
const MARKER = { add: 'diffAdded', remove: 'diffRemoved' } as const
type State = { sel: Sel; anchor: number; isDragging: boolean; isToggle: boolean; seen: string }

const Lines: ClientModule<LinesProps, State> = (props, surface) => {
  const { Box, Text, Code } = surface.elements
  const { rows, gutter } = props
  // `seen` is the hooks' selection as last received. Ours stands until that changes
  // (our own post coming back, a note added or cancelled, a file opened), so a click
  // never shows the old selection again while the post is on its way. A change is kept
  // in the state, or the next change back to the old value would revive our old pick.
  const seen = JSON.stringify(props.sel)
  let state: State
  if (surface.state && (surface.state.seen === seen || surface.state.isDragging)) state = surface.state
  else {
    state = { sel: props.sel, anchor: props.sel?.from ?? 0, isDragging: false, isToggle: false, seen }
    // Only on a change of props, so this is no render loop.
    if (surface.state) surface.setState(state)
  }
  const sel = state.sel
  const lines = rows.filter(r => r.line > 0).map(r => r.line)
  const first = lines[0] ?? 0
  const last = lines[lines.length - 1] ?? 0

  /** The draft line under row `y`: the row's own, or the nearest one above it. */
  const lineAt = (y: number) => {
    if (y < 0) return first
    if (y >= rows.length) return last
    for (let k = y; k >= 0; k--) if (rows[k]!.line > 0) return rows[k]!.line
    return first
  }
  const span = (anchor: number, to: number): Sel => ({ from: Math.min(anchor, to), to: Math.max(anchor, to) })
  const commit = (next: State) => {
    surface.setState(next)
    surface.post({ sel: next.sel })
  }

  if (!props.isReadOnly) {
    surface.onPointer((e: ClientPointerEvent) => {
      if (e.type === 'down' && e.button === 'left') {
        if (e.y < 0 || e.y >= rows.length || rows[e.y]!.line === 0) return
        const line = rows[e.y]!.line
        if (e.shift && sel) {
          const anchor = line >= sel.from ? sel.from : sel.to
          surface.setState({ ...state, sel: span(anchor, line), anchor, isDragging: true, isToggle: false })
        } else {
          const isToggle = sel !== null && sel.from === line && sel.to === line
          surface.setState({ ...state, sel: { from: line, to: line }, anchor: line, isDragging: true, isToggle })
        }
      } else if (e.type === 'move' && state.isDragging) {
        const line = lineAt(e.y)
        const next = span(state.anchor, line)
        if (next?.from !== sel?.from || next?.to !== sel?.to) {
          surface.setState({ ...state, sel: next, isToggle: state.isToggle && line === state.anchor })
        }
      } else if (e.type === 'up' && state.isDragging) {
        commit({ ...state, isDragging: false, isToggle: false, sel: state.isToggle ? null : sel })
      }
    })
    surface.onKey((e: ClientKeyEvent) => {
      if (e.key !== 'up' && e.key !== 'down') return
      const step = e.key === 'up' ? -1 : 1
      const index = (line: number) => lines.indexOf(line)
      const move = (line: number) => lines[Math.min(lines.length - 1, Math.max(0, index(line) + step))] ?? line
      if (!sel) {
        commit({ ...state, sel: { from: first, to: first }, anchor: first })
      } else if (e.shift) {
        // Extend (or shrink) at the end away from the anchor.
        const end = sel.from === state.anchor ? sel.to : sel.from
        commit({ ...state, sel: span(state.anchor, move(end)) })
      } else {
        const line = move(step < 0 ? sel.from : sel.to)
        commit({ ...state, sel: { from: line, to: line }, anchor: line })
      }
    })
  }

  return (
    <Box flexDirection="column">
      {rows.map((row, i) => {
        const isSel = sel !== null && row.line > 0 && row.line >= sel.from && row.line <= sel.to
        if (row.kind === 'hunk') {
          return (
            <Box height={1} overflow="hidden">
              <Text color="suggestion" wrap="truncate-end">
                {' '.repeat(gutter + 4)}
                {row.text}
              </Text>
            </Box>
          )
        }
        // Keyed, so the surface lights the row under the pointer itself: no round trip.
        // Under the pointer: an accent tab and number, never an inverted row. Picked: the bar.
        const ro = props.isReadOnly
        const strip = row.tone ? MARKER[row.tone] : undefined
        return (
          <Box key={`r${i}`} flexDirection="row" height={1} overflow="hidden">
            <Text color="claude" hover={ro ? undefined : { backgroundColor: 'claude' }}>
              {isSel ? '▌' : ' '}
            </Text>
            {/* On the strip the text is the plain text colour: dim or coloured text sinks into it. */}
            <Text
              color={isSel ? 'claude' : undefined}
              backgroundColor={strip}
              bold={isSel}
              dimColor={!isSel && !strip}
              hover={ro ? undefined : { color: 'claude', dimColor: false, bold: true }}
            >
              {row.no.padStart(gutter)}
            </Text>
            <Text color={strip ? undefined : row.flagColor || undefined} backgroundColor={strip} bold={!!strip}>
              {row.flag}
            </Text>
            <Text color={row.markColor || undefined} backgroundColor={strip} bold={!!strip}>
              {row.mark}{' '}
            </Text>
            <Text> </Text>
            {row.kind === 'elided' ? (
              <Text dimColor italic wrap="truncate-end">
                {row.text}
              </Text>
            ) : (
              <Box flexGrow={1} flexShrink={1}>
                <Code source={row.text === '' ? ' ' : row.text} language={props.language ?? undefined} path={props.path} wrap="truncate-end" />
              </Box>
            )}
          </Box>
        )
      })}
    </Box>
  )
}

export default Lines
