/**
 * A finding's decision, drawn by a `Client` surface module so clicks land at once
 * (no wait to tell a double click, no text selected by a quick second click).
 *
 * - The first row holds the decisions: Fix, Not a bug, Later, Discuss. Clicking the
 *   one picked clears it.
 * - Below, the fix options; clicking one means "fix it this way".
 * - After a click the region has the keys: ↑/↓ pick a fix option, j/k go to the
 *   next/previous finding. (No letter decides: f and l are the pane's full window and list.)
 *
 * The choice is drawn at once and posted to the hooks module:
 * `{ id, decision, choice }`, or `{ move: 1 | -1 }`.
 */
import type { ClientKeyEvent, ClientModule, ClientPointerEvent } from 'claude-code'

export type ChoiceOption = { label: string; implication: string; isRecommended: boolean }

export type ChoicesProps = {
  id: string
  /** 'fix' | 'dismiss' | 'later' | 'discuss', or null when undecided. */
  decision: string | null
  choice: string | null
  options: ChoiceOption[]
  isReadOnly: boolean
}

type State = { decision: string | null; choice: string | null; seen: string }

const DECISIONS = [
  { value: 'fix', label: 'Fix', color: 'success' },
  { value: 'dismiss', label: 'Not a bug', color: 'inactive' },
  { value: 'later', label: 'Later', color: 'suggestion' },
  { value: 'discuss', label: 'Discuss', color: 'permission' },
] as const

const GAP = 3

type Row = { kind: 'chips' } | { kind: 'label' } | { kind: 'option'; index: number } | { kind: 'impl'; index: number; text: string }

/** Plain word wrap to `width` columns. */
function wrap(text: string, width: number): string[] {
  const out: string[] = []
  let line = ''
  for (const word of text.split(/\s+/).filter(Boolean)) {
    if (line && line.length + 1 + word.length > width) {
      out.push(line)
      line = ''
    }
    line = line ? `${line} ${word}` : word.length > width ? word.slice(0, width) : word
  }
  if (line) out.push(line)
  return out
}

const Choices: ClientModule<ChoicesProps, State> = (props, surface) => {
  const { Box, Text } = surface.elements
  // `seen` is what the hooks last said; ours stands until that changes, so a click never
  // flickers back. A change is kept in the state, as in lines.tsx.
  const seen = JSON.stringify([props.id, props.decision, props.choice])
  let state: State
  if (surface.state && surface.state.seen === seen) state = surface.state
  else {
    state = { decision: props.decision, choice: props.choice, seen }
    if (surface.state) surface.setState(state)
  }
  const { decision, choice } = state
  const width = Math.max(20, surface.columns || 60)

  const rows: Row[] = [{ kind: 'chips' }]
  if (props.options.length > 0) {
    rows.push({ kind: 'label' })
    props.options.forEach((o, index) => {
      rows.push({ kind: 'option', index })
      if (o.implication) for (const text of wrap(o.implication, width - 6)) rows.push({ kind: 'impl', index, text })
    })
  }

  // Where each decision sits on the first row.
  const chipText = (d: (typeof DECISIONS)[number]) => `${decision === d.value ? '◉' : '○'} ${d.label}`
  const spans: { value: string; from: number; to: number }[] = []
  let x = 0
  for (const d of DECISIONS) {
    const w = chipText(d).length
    spans.push({ value: d.value, from: x, to: x + w })
    x += w + GAP
  }

  const set = (nextDecision: string | null, nextChoice: string | null) => {
    surface.setState({ decision: nextDecision, choice: nextChoice, seen })
    surface.post({ id: props.id, decision: nextDecision, choice: nextChoice })
  }
  const pickDecision = (value: string) => (decision === value ? set(null, null) : set(value, value === 'fix' ? choice : null))
  const pickOption = (index: number) => {
    const label = props.options[index]?.label ?? null
    if (decision === 'fix' && choice === label) set('fix', null)
    else set('fix', label)
  }

  if (!props.isReadOnly) {
    surface.onPointer((e: ClientPointerEvent) => {
      if (e.type !== 'down' || e.button !== 'left') return
      const row = rows[e.y]
      if (!row) return
      if (row.kind === 'chips') {
        const hit = spans.find(s => e.x >= s.from && e.x < s.to + 1)
        if (hit) pickDecision(hit.value)
      } else if (row.kind === 'option' || row.kind === 'impl') {
        pickOption(row.index)
      }
    })
    surface.onKey((e: ClientKeyEvent) => {
      const k = e.key
      if (k === 'j') return surface.post({ move: 1 })
      if (k === 'k') return surface.post({ move: -1 })
      if ((k === 'up' || k === 'down') && props.options.length > 0) {
        const at = props.options.findIndex(o => o.label === choice)
        const step = k === 'up' ? -1 : 1
        const next = at < 0 ? (step > 0 ? 0 : props.options.length - 1) : Math.min(props.options.length - 1, Math.max(0, at + step))
        pickOption(next)
      }
    })
  }

  const hover = props.isReadOnly ? undefined : { underline: true, dimColor: false }
  return (
    <Box flexDirection="column">
      {rows.map((row, i) => {
        if (row.kind === 'chips') {
          return (
            <Box flexDirection="row" height={1} columnGap={GAP}>
              {DECISIONS.map(d => {
                const isOn = decision === d.value
                return (
                  <Box key={`d-${d.value}`}>
                    <Text color={isOn ? d.color : undefined} bold={isOn} dimColor={!isOn && decision !== null} hover={hover}>
                      {chipText(d)}
                    </Text>
                  </Box>
                )
              })}
            </Box>
          )
        }
        if (row.kind === 'label') {
          return (
            <Box height={1}>
              <Text dimColor>Fix it by:</Text>
            </Box>
          )
        }
        const o = props.options[row.index]!
        const isOn = decision === 'fix' && choice === o.label
        const isDefault = decision === 'fix' && choice === null && o.isRecommended
        if (row.kind === 'impl') {
          return (
            <Box key={`i-${i}`} height={1} overflow="hidden">
              <Text dimColor wrap="truncate-end">
                {'      '}
                {row.text}
              </Text>
            </Box>
          )
        }
        return (
          <Box key={`o-${row.index}`} height={1} overflow="hidden" flexDirection="row">
            <Text color={isOn || isDefault ? 'claude' : undefined} bold={isOn} hover={hover} wrap="truncate-end">
              {'  '}
              {isOn ? '◉' : isDefault ? '◎' : '○'} {o.label}
            </Text>
            {o.isRecommended ? <Text color="claude"> · recommended</Text> : null}
          </Box>
        )
      })}
    </Box>
  )
}

export default Choices
