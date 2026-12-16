/** Claude Code's terminal elements as the `Elements` the views are drawn with. */
import type { ButtonProps, ClientProps, ElementChildren, ElementConstructor } from 'claude-code'

import type { DecisionPickerProps, Elements, LinePickerProps } from '../../ui/elements'

/** The surface's element table, as `$.ui.resolve(e)` returns it. */
// Each surface has a table of its own; `Elements` types what is used.
export type Native = Record<string, any>

type Keyed<P> = P & { key?: string; children?: unknown }

/**
 * The two pickers are `Client` regions: modules that run on the drawing thread, so a pick
 * shows at once. Claude Code reads each module's path off the source of the file that draws
 * it, so the views cannot name them. What they post arrives at `ui.message` (register.tsx).
 */
export function elementsOf(native: Native): Elements {
  const Client: ElementConstructor<ClientProps> = native.Client
  const LinePicker = ({ key = 'lines', children: _children, ...props }: Keyed<LinePickerProps>) => (
    <Client key={key} module="./regions/lines.tsx" props={props} />
  )
  const DecisionPicker = ({ key = 'choices', children: _children, ...props }: Keyed<DecisionPickerProps>) => (
    <Client key={key} module="./regions/choices.tsx" props={props} />
  )
  return { ...withListButton(native), LinePicker, DecisionPicker } as unknown as Elements
}

type El = { type: string; props?: Record<string, unknown>; hover?: Record<string, unknown>; children?: unknown[] }

const flat = (c: unknown): unknown[] =>
  Array.isArray(c) ? c.flatMap(flat) : c === null || c === undefined || c === false || c === true ? [] : [c]
const textOf = (c: unknown): string =>
  flat(c)
    .map(x => (typeof x === 'string' || typeof x === 'number' ? String(x) : textOf((x as El).children ?? [])))
    .join('')

/**
 * `ListButton`: a row of a vertical list (a link to a file, an option to pick).
 * On the terminal it is drawn as a card, so the row under the pointer gets a bar at its
 * left and its text underlines, instead of the terminal inverting every colour in it.
 * Bracketed buttons and chips stay the engine's own `Button`.
 */
function withListButton(ui: Native): Native {
  const { Box, Text, Button: Native } = ui
  const ListButton = (p: ButtonProps & ElementChildren) => {
    const kids = flat(p.children) as (string | El)[]
    const { children: _children, dimColor, hover, ...rest } = p
    const scope = `b:${p.key ?? p.label ?? textOf(kids)}`.slice(0, 64)
    const lit = { underline: true, dimColor: false, ...hover, scope }
    const content: El =
      kids.length === 1 && typeof kids[0] === 'object'
        ? {
            ...kids[0],
            props: { ...(dimColor ? { dimColor: true } : {}), ...kids[0].props },
            hover: { ...lit, ...kids[0].hover, scope },
          }
        : Text({ dimColor, hover: lit, children: kids.length > 0 ? kids : (p.label ?? '') })
    return Native({
      ...rest,
      label: p.label ?? (textOf(kids) || ' '),
      plain: true,
      children: Box({ flexDirection: 'column', children: [content] }),
    })
  }
  return { ...ui, ListButton }
}
