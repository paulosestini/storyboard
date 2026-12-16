/** Long lines of code over several rows: what is approved has to be there to read, not cut off at the edge. */
import type { LineRow } from './elements'

/** Drawn two columns wide: East Asian text and emoji. */
const WIDE =
  /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6\u{1f000}-\u{3ffff}]/u

function split(text: string, width: number): string[] {
  if (text.length * 2 <= width) return [text]
  const out: string[] = []
  let part = ''
  let used = 0
  for (const ch of text) {
    const w = WIDE.test(ch) ? 2 : 1
    if (used + w > width) {
      out.push(part)
      part = ''
      used = 0
    }
    part += ch
    used += w
  }
  return [...out, part]
}

/**
 * `rows` with each text too long for its row carried on in rows below, which belong to the
 * same line. `columns` is what the row has after the line number; a tab, the flag, the sign
 * and the spaces around them come out of it.
 */
export function wrapRows(rows: LineRow[], columns: number): LineRow[] {
  return rows.flatMap(row => {
    const width = Math.max(10, columns - 4 - row.flag.length)
    return split(row.text, width).map((text, i) =>
      i === 0 ? { ...row, text } : { ...row, text, no: '', mark: ' ', flag: ' '.repeat(row.flag.length) },
    )
  })
}
