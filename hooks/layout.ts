/**
 * Diagram layout: a layered graph drawing (Sugiyama-style) on a grid of terminal
 * cells, shared by the terminal (box-drawing characters) and the desktop (SVG).
 *
 * 1. Layers: each box one layer below the deepest box pointing at it; an arrow
 *    that skips layers passes through a placeholder in each layer it crosses, and
 *    one pointing back up is laid out reversed and drawn with its head up.
 * 2. Order within layers: barycenter sweeps, to cut crossings.
 * 3. Columns: each box centered under the boxes it connects to, without overlap;
 *    the whole drawing is centered by the view.
 * 4. Arrows: from a port on the source's bottom border, down into the gap, along
 *    a channel row of their own when they must move sideways, and down onto the
 *    target's top border, as connected lines with rounded corners and junctions.
 * 5. Labels: beside the arrow where they fit, else a letter the legend explains.
 */
import type { Diagram } from '../types'
import { layers } from './plan'

export type CellKind = 'space' | 'border' | 'label' | 'sub' | 'edge' | 'arrow' | 'elabel' | 'marker'

export type Cell = {
  ch: string
  kind: CellKind
  /** The box a border, label or sub cell belongs to. */
  node?: string
  /** Which label line of the box. */
  line?: number
  /** The arrows (`from->to`) that pass through an edge, arrow, label or marker cell. */
  edges?: string[]
}

export type LaidBox = { id: string; x: number; y: number; w: number; h: number; lines: string[]; sub: string | null }

/** One drawn run of an arrow, border to border, in cell coordinates. */
export type EdgePath = { edge: string; points: [number, number][]; arrowStart: boolean; arrowEnd: boolean }

export type Layout = {
  width: number
  height: number
  grid: Cell[][]
  boxes: LaidBox[]
  paths: EdgePath[]
  labels: { edge: string; x: number; y: number; text: string }[]
  /** Arrows whose label did not fit beside them: the letter drawn in its place. */
  markers: Map<string, string>
}

type Opts = { label: number; gap: number }

const N = 1
const S = 2
const E = 4
const W = 8
const LINE: Record<number, string> = {
  [N]: '│',
  [S]: '│',
  [N | S]: '│',
  [E]: '─',
  [W]: '─',
  [E | W]: '─',
  [S | E]: '╭',
  [S | W]: '╮',
  [N | E]: '╰',
  [N | W]: '╯',
  [N | S | E]: '├',
  [N | S | W]: '┤',
  [S | E | W]: '┬',
  [N | E | W]: '┴',
  [N | S | E | W]: '┼',
}

/** Lays the diagram out within `maxWidth` columns, narrowing boxes as needed; null if it cannot fit. */
export function layoutDiagram(d: Diagram, maxWidth: number): Layout | null {
  for (const opts of [
    { label: 34, gap: 4 },
    { label: 26, gap: 4 },
    { label: 20, gap: 3 },
    { label: 14, gap: 2 },
  ]) {
    const laid = build(d, opts, maxWidth)
    if (laid) return laid
  }
  return null
}

const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length

function wrap(text: string, width: number): string[] {
  const out: string[] = []
  let line = ''
  for (const word of text.split(/\s+/).filter(Boolean)) {
    for (let w = word; w.length > 0; ) {
      const room = line ? width - line.length - 1 : width
      if (w.length <= room) {
        line = line ? `${line} ${w}` : w
        w = ''
      } else if (!line && w.length > width) {
        out.push(w.slice(0, width))
        w = w.slice(width)
      } else {
        out.push(line)
        line = ''
      }
    }
  }
  if (line) out.push(line)
  if (out.length === 0) out.push('')
  if (out.length > 3) return [...out.slice(0, 2), clip(out.slice(2).join(' '), width)]
  return out
}

const clip = (text: string, width: number) => (text.length <= width ? text : `${text.slice(0, Math.max(0, width - 1))}…`)

type Item = { id: string; real: boolean; w: number; h: number; x: number; lines: string[]; sub: string | null; edge: string }
type Link = { edge: string; top: string; bottom: string; arrowDown: boolean; arrowUp: boolean }
type Seg = { edge: string; p: string; q: string; px: number; qx: number; ch: number; arrowDown: boolean; arrowUp: boolean; same: boolean }

function build(d: Diagram, o: Opts, maxWidth: number): Layout | null {
  const known = new Set(d.nodes.map(n => n.id))
  const seen = new Set<string>()
  const edges = d.edges.filter(e => {
    const id = `${e.from}->${e.to}`
    if (!known.has(e.from) || !known.has(e.to) || e.from === e.to || seen.has(id)) return false
    seen.add(id)
    return true
  })
  const order = layers(d).map(l => [...l])
  const layerOf = new Map<string, number>()
  order.forEach((ids, i) => ids.forEach(id => layerOf.set(id, i)))

  const items = new Map<string, Item>()
  for (const n of d.nodes) {
    const lines = wrap(n.label, o.label)
    const inner = Math.max(...lines.map(l => l.length), n.group ? Math.min(n.group.length, o.label) : 0, 1)
    const sub = n.group ? clip(n.group, inner) : null
    items.set(n.id, { id: n.id, real: true, w: inner + 4, h: lines.length + (sub ? 1 : 0) + 2, x: 0, lines, sub, edge: '' })
  }

  // Arrows become links between consecutive layers, through placeholders.
  const links: Link[] = []
  const same: { edge: string; from: string; to: string }[] = []
  edges.forEach((e, k) => {
    const id = `${e.from}->${e.to}`
    const a = layerOf.get(e.from)!
    const b = layerOf.get(e.to)!
    if (a === b) {
      same.push({ edge: id, from: e.from, to: e.to })
      return
    }
    const isDown = b > a
    const top = isDown ? e.from : e.to
    const bottom = isDown ? e.to : e.from
    const lt = Math.min(a, b)
    const lb = Math.max(a, b)
    let prev = top
    for (let L = lt + 1; L <= lb; L++) {
      const cur = L === lb ? bottom : `~${k}:${L}`
      if (L < lb) {
        items.set(cur, { id: cur, real: false, w: 1, h: 0, x: 0, lines: [], sub: null, edge: id })
        order[L]!.push(cur)
        layerOf.set(cur, L)
      }
      links.push({ edge: id, top: prev, bottom: cur, arrowDown: isDown && L === lb, arrowUp: !isDown && L === lt + 1 })
      prev = cur
    }
  })

  const ups = new Map<string, string[]>()
  const downs = new Map<string, string[]>()
  for (const l of links) {
    ups.set(l.bottom, [...(ups.get(l.bottom) ?? []), l.top])
    downs.set(l.top, [...(downs.get(l.top) ?? []), l.bottom])
  }
  const n = order.length
  const item = (id: string) => items.get(id)!

  // Order within layers: barycenter sweeps, down then up.
  for (let sweep = 0; sweep < 8; sweep++) {
    const isDown = sweep % 2 === 0
    const range = isDown ? [...Array(n).keys()].slice(1) : [...Array(n).keys()].reverse().slice(1)
    for (const L of range) {
      const pos = new Map<string, number>()
      order.forEach(layer => layer.forEach((id, i) => pos.set(id, i)))
      const ref = isDown ? ups : downs
      const bary = new Map(
        order[L]!.map((id, i) => {
          const ns = ref.get(id) ?? []
          return [id, ns.length ? avg(ns.map(x => pos.get(x)!)) : i] as const
        }),
      )
      order[L]!.sort((p, q) => bary.get(p)! - bary.get(q)!)
    }
  }

  // Columns: packed and centered, then pulled under their neighbours.
  const gapOf = (p: Item, q: Item) => (p.real && q.real ? o.gap : 2)
  const widthOf = (layer: string[]) =>
    layer.reduce((sum, id, i) => sum + item(id).w + (i > 0 ? gapOf(item(layer[i - 1]!), item(id)) : 0), 0)
  const axis = Math.max(...order.map(widthOf)) / 2
  for (const layer of order) {
    let x = Math.round(axis - widthOf(layer) / 2)
    layer.forEach((id, i) => {
      if (i > 0) x += gapOf(item(layer[i - 1]!), item(id))
      item(id).x = x
      x += item(id).w
    })
  }
  const center = (it: Item) => it.x + (it.w - 1) / 2
  for (let it = 0; it < 12; it++) {
    const isDown = it % 2 === 0
    const range = isDown ? [...Array(n).keys()].slice(1) : [...Array(n).keys()].reverse().slice(1)
    for (const L of range) {
      const layer = order[L]!
      const ref = isDown ? ups : downs
      const want = layer.map(id => {
        const ns = ref.get(id) ?? []
        return ns.length ? avg(ns.map(x => center(item(x)))) : center(item(id))
      })
      const left = layer.map((id, i) => Math.round(want[i]! - (item(id).w - 1) / 2))
      const xs = [...left]
      for (let i = 1; i < xs.length; i++) {
        xs[i] = Math.max(xs[i]!, xs[i - 1]! + item(layer[i - 1]!).w + gapOf(item(layer[i - 1]!), item(layer[i]!)))
      }
      const shift = Math.round(avg(xs.map((x, i) => left[i]! - x)))
      layer.forEach((id, i) => (item(id).x = xs[i]! + shift))
    }
  }
  const minX = Math.min(...[...items.values()].map(i => i.x))
  for (const i of items.values()) i.x -= minX
  const width = Math.max(...[...items.values()].map(i => i.x + i.w))
  if (width > maxWidth) return null

  // Ports and channels, gap by gap.
  const gaps: Seg[][] = Array.from({ length: n }, () => [])
  for (const l of links) {
    gaps[layerOf.get(l.top)!]!.push({ edge: l.edge, p: l.top, q: l.bottom, px: 0, qx: 0, ch: -1, arrowDown: l.arrowDown, arrowUp: l.arrowUp, same: false })
  }
  for (const s of same) {
    gaps[layerOf.get(s.from)!]!.push({ edge: s.edge, p: s.from, q: s.to, px: 0, qx: 0, ch: -1, arrowDown: false, arrowUp: true, same: true })
  }
  const spread = (it: Item, k: number, j: number) => {
    if (!it.real) return it.x
    if (k === 1) return Math.round(center(it))
    const lo = it.x + 2
    const hi = it.x + it.w - 3
    return hi <= lo ? Math.round(center(it)) : lo + Math.round((j * (hi - lo)) / (k - 1))
  }
  const inner = (it: Item): [number, number] => (it.real ? [it.x + 2, it.x + it.w - 3] : [it.x, it.x])
  const chCount: number[] = []
  for (const segs of gaps) {
    // Bottom ports of the upper layer (and both ends of a same-layer arrow).
    const bottom = new Map<string, { seg: Seg; end: 'p' | 'q'; toward: number }[]>()
    for (const s of segs) {
      bottom.set(s.p, [...(bottom.get(s.p) ?? []), { seg: s, end: 'p', toward: center(item(s.q)) }])
      if (s.same) bottom.set(s.q, [...(bottom.get(s.q) ?? []), { seg: s, end: 'q', toward: center(item(s.p)) }])
    }
    for (const [id, ends] of bottom) {
      ends.sort((a, b) => a.toward - b.toward)
      ends.forEach((e, j) => (e.seg[e.end === 'p' ? 'px' : 'qx'] = spread(item(id), ends.length, j)))
    }
    // Top ports of the lower layer.
    const top = new Map<string, Seg[]>()
    for (const s of segs) if (!s.same) top.set(s.q, [...(top.get(s.q) ?? []), s])
    for (const [id, list] of top) {
      list.sort((a, b) => a.px - b.px)
      list.forEach((s, j) => (s.qx = spread(item(id), list.length, j)))
    }
    // Straighten an arrow whose two ends can meet in one column.
    for (const s of segs) {
      if (s.same) continue
      const p = item(s.p)
      const q = item(s.q)
      const pOnly = !p.real || bottom.get(s.p)!.length === 1
      const qOnly = !q.real || top.get(s.q)!.length === 1
      if (!pOnly || !qOnly) continue
      const [plo, phi] = inner(p)
      const [qlo, qhi] = inner(q)
      const lo = Math.max(plo, qlo)
      const hi = Math.min(phi, qhi)
      if (lo > hi) continue
      const x = Math.min(hi, Math.max(lo, s.px))
      s.px = x
      s.qx = x
    }
    // A channel row per sideways run, shared where runs do not overlap. Stacked so a
    // drop never cuts another run: rightward runs from the rightmost start down,
    // leftward runs from the leftmost start down.
    const rows: [number, number][][] = []
    const sideways = segs.filter(x => x.same || x.px !== x.qx)
    const rightward = sideways.filter(x => x.qx > x.px).sort((a, b) => b.px - a.px)
    const leftward = sideways.filter(x => x.qx <= x.px).sort((a, b) => a.px - b.px)
    for (const s of [...rightward, ...leftward]) {
      const lo = Math.min(s.px, s.qx)
      const hi = Math.max(s.px, s.qx)
      let c = rows.findIndex(row => row.every(([a, b]) => b < lo - 1 || a > hi + 1))
      if (c === -1) c = rows.push([]) - 1
      rows[c]!.push([lo, hi])
      s.ch = c
    }
    const ends = rows
    chCount.push(ends.length)
  }

  const layerH = order.map(l => Math.max(3, ...l.map(id => item(id).h)))
  const gapRows = gaps.map((segs, g) => (g < n - 1 || segs.length > 0 ? 2 + chCount[g]! : 0))
  const tops: number[] = []
  let y = 0
  for (let g = 0; g < n; g++) {
    tops.push(y)
    y += layerH[g]! + gapRows[g]!
  }
  const height = y
  const exitRow = (id: string) => {
    const L = layerOf.get(id)!
    return item(id).real ? tops[L]! + item(id).h - 1 : tops[L]! + layerH[L]! - 1
  }
  const entryRow = (id: string) => tops[layerOf.get(id)!]!

  // The grid: lines first (as direction bits), then boxes, glyphs and labels.
  const cols = maxWidth
  const bits = Array.from({ length: height }, () => new Array<number>(cols).fill(0))
  const owners = Array.from({ length: height }, () => Array.from({ length: cols }, () => [] as string[]))
  const glyph = new Map<string, { ch: string; kind: CellKind; edge?: string }>()
  const at = (x: number, yy: number) => `${x},${yy}`
  const own = (x: number, yy: number, edge: string) => {
    if (!owners[yy]![x]!.includes(edge)) owners[yy]![x]!.push(edge)
  }
  const run = (x1: number, y1: number, x2: number, y2: number, edge: string) => {
    own(x1, y1, edge)
    while (x1 !== x2 || y1 !== y2) {
      const dx = Math.sign(x2 - x1)
      const dy = dx === 0 ? Math.sign(y2 - y1) : 0
      bits[y1]![x1]! |= dx > 0 ? E : dx < 0 ? W : dy > 0 ? S : N
      x1 += dx
      y1 += dy
      bits[y1]![x1]! |= dx > 0 ? W : dx < 0 ? E : dy > 0 ? N : S
      own(x1, y1, edge)
    }
  }
  const paths: EdgePath[] = []
  for (const i of items.values()) {
    if (i.real) continue
    const L = layerOf.get(i.id)!
    run(i.x, tops[L]!, i.x, tops[L]! + layerH[L]! - 1, i.edge)
    bits[tops[L]!]![i.x]! |= N
    bits[tops[L]! + layerH[L]! - 1]![i.x]! |= S
    paths.push({ edge: i.edge, points: [[i.x, tops[L]!], [i.x, tops[L]! + layerH[L]! - 1]], arrowStart: false, arrowEnd: false })
  }
  gaps.forEach((segs, g) => {
    const gapTop = tops[g]! + layerH[g]!
    for (const s of segs) {
      const p = item(s.p)
      const q = item(s.q)
      const sy = exitRow(s.p) + 1
      const ey = s.same ? exitRow(s.q) + 1 : entryRow(s.q) - 1
      const chy = gapTop + 1 + Math.max(0, s.ch)
      if (s.ch >= 0) {
        run(s.px, sy, s.px, chy, s.edge)
        run(s.px, chy, s.qx, chy, s.edge)
        run(s.qx, chy, s.qx, ey, s.edge)
      } else {
        run(s.px, sy, s.qx, ey, s.edge)
      }
      // Join the line to the borders and placeholders it meets.
      if (!s.arrowUp || s.same) bits[sy]![s.px]! |= N
      if (!s.arrowDown) bits[ey]![s.qx]! |= s.same ? N : S
      if (p.real && !(s.arrowUp && !s.same)) glyph.set(at(s.px, exitRow(s.p)), { ch: '┬', kind: 'border' })
      if (!s.same && q.real && !s.arrowDown) glyph.set(at(s.qx, entryRow(s.q)), { ch: '┴', kind: 'border' })
      if (s.arrowDown) glyph.set(at(s.qx, ey), { ch: '▼', kind: 'arrow', edge: s.edge })
      if (s.arrowUp && !s.same) glyph.set(at(s.px, sy), { ch: '▲', kind: 'arrow', edge: s.edge })
      if (s.same) glyph.set(at(s.qx, ey), { ch: '▲', kind: 'arrow', edge: s.edge })
      const from: [number, number] = [s.px, exitRow(s.p)]
      const to: [number, number] = [s.qx, s.same ? exitRow(s.q) : entryRow(s.q)]
      const points: [number, number][] =
        s.ch >= 0 ? [from, [s.px, chy], [s.qx, chy], to] : [from, to]
      paths.push({ edge: s.edge, points, arrowStart: s.arrowUp && !s.same, arrowEnd: s.arrowDown || s.same })
    }
  })

  const grid: Cell[][] = Array.from({ length: height }, (_, yy) =>
    Array.from({ length: cols }, (_, x) => {
      const b = bits[yy]![x]!
      return b ? { ch: LINE[b] ?? '┼', kind: 'edge' as const, edges: owners[yy]![x]! } : { ch: ' ', kind: 'space' as const }
    }),
  )
  const boxes: LaidBox[] = []
  for (const i of items.values()) {
    if (!i.real) continue
    const top = entryRow(i.id)
    const { x, w, h } = i
    boxes.push({ id: i.id, x, y: top, w, h, lines: i.lines, sub: i.sub })
    for (let yy = top; yy < top + h; yy++) {
      for (let xx = x; xx < x + w; xx++) {
        const isTop = yy === top
        const isBottom = yy === top + h - 1
        const isSide = xx === x || xx === x + w - 1
        let ch = ' '
        let kind: CellKind = 'border'
        let line: number | undefined
        if (isTop || isBottom) {
          ch = xx === x ? (isTop ? '╭' : '╰') : xx === x + w - 1 ? (isTop ? '╮' : '╯') : '─'
        } else if (isSide) {
          ch = '│'
        } else {
          const k = yy - top - 1
          const text = k < i.lines.length ? i.lines[k]! : (i.sub ?? '')
          kind = k < i.lines.length ? 'label' : 'sub'
          line = k < i.lines.length ? k : undefined
          const room = w - 2
          const pad = Math.floor((room - text.length) / 2)
          ch = text[xx - x - 1 - pad] ?? ' '
        }
        grid[yy]![xx] = { ch, kind, node: i.id, line }
      }
    }
  }
  for (const [key, g] of glyph) {
    const [x, yy] = key.split(',').map(Number) as [number, number]
    const cell = grid[yy]![x]!
    grid[yy]![x] = { ...cell, ch: g.ch, kind: g.kind === 'border' ? cell.kind : g.kind, edges: g.edge ? [g.edge] : cell.edges }
  }

  // Labels beside the arrowhead's line where they fit; else a letter.
  const labels: Layout['labels'] = []
  const markers = new Map<string, string>()
  const isFree = (x: number, yy: number) => x >= 0 && x < cols && yy >= 0 && yy < height && grid[yy]![x]!.kind === 'space'
  /** Free cells in a row from `x` going `dir` (±1), keeping a blank cell before. */
  const freeRun = (x: number, yy: number, dir: 1 | -1) => {
    if (!isFree(x - dir, yy)) return 0
    let k = 0
    while (isFree(x + dir * k, yy)) k++
    return k
  }
  const head = new Map<string, { x: number; rows: number[] }>()
  gaps.forEach((segs, g) => {
    const gapTop = tops[g]! + layerH[g]!
    const last = gapTop + gapRows[g]! - 1
    for (const s of segs) {
      if (s.arrowDown || s.same) head.set(s.edge, { x: s.qx, rows: [...Array(gapRows[g]).keys()].map(k => last - k) })
      else if (s.arrowUp) head.set(s.edge, { x: s.px, rows: [...Array(gapRows[g]).keys()].map(k => gapTop + k) })
    }
  })
  for (const e of edges) {
    if (!e.label) continue
    const id = `${e.from}->${e.to}`
    const spot = head.get(id)
    if (!spot) continue
    // The best spot beside the line: the whole label if it fits anywhere, else the longest cut.
    let best: { x: number; y: number; text: string } | null = null
    // Only beside the arrow's own line: rows where it runs through that column.
    const rowsHere = spot.rows.filter(yy => grid[yy]![spot.x]!.edges?.includes(id))
    for (const yy of rowsHere) {
      const right = freeRun(spot.x + 2, yy, 1)
      const leftRun = freeRun(spot.x - 2, yy, -1)
      for (const [room, side] of [
        [right, 1],
        [leftRun, -1],
      ] as const) {
        // One blank cell after the text, unless it reaches the edge.
        const fit = Math.min(e.label.length, Math.max(0, room - 1))
        if (fit < Math.min(8, e.label.length)) continue
        const text: string = fit === e.label.length ? e.label : `${e.label.slice(0, fit - 1)}…`
        if (best && best.text.length >= text.length) continue
        best = { x: side === 1 ? spot.x + 2 : spot.x - 1 - text.length, y: yy, text }
      }
      if (best && best.text === e.label) break
    }
    const placed = best !== null
    if (best) {
      for (let k = 0; k < best.text.length; k++) grid[best.y]![best.x + k] = { ch: best.text[k]!, kind: 'elabel', edges: [id] }
      labels.push({ edge: id, ...best })
    }
    if (!placed) {
      const letter = String.fromCharCode(97 + (markers.size % 26))
      markers.set(id, letter)
      for (const yy of rowsHere) {
        const x = [spot.x + 1, spot.x - 1].find(xx => isFree(xx, yy))
        if (x !== undefined) {
          grid[yy]![x] = { ch: letter, kind: 'marker', edges: [id] }
          break
        }
      }
    }
  }

  const used = Math.max(width, ...grid.map(row => row.reduce((m, c, x) => (c.kind === 'space' ? m : x + 1), 0)))
  return { width: used, height, grid: grid.map(row => row.slice(0, used)), boxes, paths, labels, markers }
}

/** The same layout as SVG, for the desktop app. */
export function diagramSvg(d: Diagram): string {
  const laid = layoutDiagram(d, 240)
  if (!laid) return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"/>'
  const CW = 8
  const CH = 18
  const px = (x: number) => (x + 0.5) * CW
  const py = (y: number) => (y + 0.5) * CH
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  const w = laid.width * CW
  const h = laid.height * CH
  const parts = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" font-family="system-ui, sans-serif" font-size="12">`,
    `<defs><marker id="a" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#8b93a7"/></marker></defs>`,
  ]
  for (const p of laid.paths) {
    const dpath = p.points.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${px(x)},${py(y)}`).join(' ')
    parts.push(
      `<path d="${dpath}" fill="none" stroke="#8b93a7" stroke-width="1.4" stroke-linejoin="round"${p.arrowEnd ? ' marker-end="url(#a)"' : ''}${p.arrowStart ? ' marker-start="url(#a)"' : ''}/>`,
    )
  }
  for (const b of laid.boxes) {
    parts.push(`<rect x="${px(b.x)}" y="${py(b.y)}" width="${(b.w - 1) * CW}" height="${(b.h - 1) * CH}" rx="8" fill="#5b8def22" stroke="#5b8def" stroke-width="1.4"/>`)
    const cx = px(b.x) + ((b.w - 1) * CW) / 2
    b.lines.forEach((line, i) =>
      parts.push(`<text x="${cx}" y="${py(b.y + 1 + i) + 4}" text-anchor="middle" fill="#7f9ff0" font-weight="600">${esc(line)}</text>`),
    )
    if (b.sub) parts.push(`<text x="${cx}" y="${py(b.y + 1 + b.lines.length) + 4}" text-anchor="middle" fill="#8b93a7" font-size="10">${esc(b.sub)}</text>`)
  }
  for (const l of laid.labels) parts.push(`<text x="${l.x * CW}" y="${py(l.y) + 4}" fill="#8b93a7" font-size="11">${esc(l.text)}</text>`)
  for (const [edge, letter] of laid.markers) {
    const p = laid.paths.find(x => x.edge === edge && (x.arrowEnd || x.arrowStart))
    const pt = p && (p.arrowEnd ? p.points[p.points.length - 1] : p.points[0])
    if (pt) parts.push(`<text x="${px(pt[0]) + 6}" y="${py(pt[1]) - 4}" fill="#e0a050" font-size="11" font-weight="600">${letter}</text>`)
  }
  parts.push('</svg>')
  return parts.join('')
}
