/**
 * The pane's text fields: the address and the starting text each is drawn with.
 *
 * A field is never drawn with the text being typed. Every keystroke redraws the pane,
 * and a redraw that lands after the next keystroke would put back older text and move
 * the cursor. Drawn with the same `value` each time, the surface keeps what was typed.
 *
 * The surface keeps that text by `key`, even while the field is not drawn. So each
 * opening of a field gets its own key, starting from the text in state: a cancelled
 * text does not come back, and one that was kept does.
 */
export type Field = { key: string; value: string }

let last = new Map<string, Field>()
let now = new Map<string, Field>()
let openings = 0

/** Starts a drawing of the pane. Nothing may be awaited between this and the last `field`. */
export function startDrawing() {
  last = now
  now = new Map()
}

/**
 * The field `id` in this drawing: as in the last one if it was there, else a new opening
 * holding `text`. An `id` names what the text is about, so moving to another is an opening.
 */
export function field(id: string, text: string): Field {
  const f = last.get(id) ?? { key: `${id}#${++openings}`, value: text }
  now.set(id, f)
  return f
}

/** The pane closed, and the surface dropped what was typed: the next drawing starts from state. */
export function forgetFields() {
  now = new Map()
}
