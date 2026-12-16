/**
 * What a host supplies to draw the views: the elements, the two pickers, and the colours by
 * their role. Only what the views use is here, so a host knows how much it has to provide.
 */

/** A colour by what it means; the host's theme says which colour that is. */
export type Tone = 'accent' | 'info' | 'success' | 'warning' | 'error' | 'muted' | 'discuss'
export type Theme = Record<Tone, string>

/** An element: a function from props to what the host draws, so it can be a JSX tag. */
export type Element<P> = (props: P & { key?: string; children?: unknown }) => JSX.Element

type Color = string | undefined

export type BoxProps = {
  flexDirection?: 'row' | 'column'
  flexWrap?: 'wrap'
  flexGrow?: number
  flexShrink?: number
  /** In columns. 0 with `flexGrow`: only the room the others leave. */
  width?: number
  justifyContent?: 'space-between'
  columnGap?: number
  marginTop?: number
  marginBottom?: number
  paddingX?: number
  paddingLeft?: number
  borderStyle?: 'round'
  borderColor?: Color
}

/** How text looks while the pointer is over it, or over any text of the same `scope`. Optional to honour. */
export type Hover = { scope?: string; underline?: boolean; dimColor?: boolean }

export type TextProps = {
  color?: Color
  bold?: boolean
  dimColor?: boolean
  italic?: boolean
  /** `wrap`: onto more lines; `truncate-end`: cut to one. */
  wrap?: 'wrap' | 'truncate-end'
  hover?: Hover
}

export type ButtonProps = {
  label?: string
  onPress: () => void
  /** A key that presses it. Optional to honour: every action can also be pressed. */
  hotkey?: string
  /** Drawn as its children alone, with no frame. */
  plain?: boolean
  variant?: 'primary'
  dimColor?: boolean
}

/**
 * `key` addresses the field, and `value` is the text it starts with: while a field keeps its
 * key, the host keeps what was typed in it (see fields.ts).
 */
export type InputProps = {
  value: string
  label?: string
  placeholder?: string
  onInput: (text: string) => void
  onSubmit: (text: string) => void
}

export type CodeProps = { source: string; format?: 'diff'; language?: string; path?: string }

/** One drawn row: a line of code (`line` ≥ 1) or a hunk header between them (`line` 0). */
export type LineRow = {
  line: number
  kind: 'code' | 'elided' | 'hunk'
  text: string
  /** The file line number, as drawn in the gutter. */
  no: string
  mark: string
  /** A colour, or '' for the default one: the props of a picker are plain data. */
  markColor: string
  /** Added or removed: its sign is marked in the diff colour. '' for context. */
  tone: 'add' | 'remove' | ''
  flag: string
  flagColor: string
}

export type LineRange = { from: number; to: number }

/**
 * Lines to pick from, by click, drag or keys. The props are plain data, so a host can draw it
 * elsewhere; it reports a pick to the controller's `pickLines`, with this element's key.
 */
export type LinePickerProps = {
  rows: LineRow[]
  gutter: number
  language: string | null
  path: string
  sel: LineRange | null
  isReadOnly: boolean
}

export type ChoiceOption = { label: string; implication: string; isRecommended: boolean }

/** A finding's decision and its fix options. The host reports a pick to the controller's `pickDecision`. */
export type DecisionPickerProps = {
  id: string
  /** 'fix' | 'dismiss' | 'later' | 'discuss', or null when undecided. */
  decision: string | null
  choice: string | null
  options: ChoiceOption[]
  isReadOnly: boolean
}

export type Elements = {
  Box: Element<BoxProps>
  Text: Element<TextProps>
  Button: Element<ButtonProps>
  /** A row of a list that can be pressed: a link to a file, an option to pick. */
  ListButton: Element<ButtonProps>
  Input: Element<InputProps>
  Markdown: Element<{ text: string }>
  Code: Element<CodeProps>
  LinePicker: Element<LinePickerProps>
  DecisionPicker: Element<DecisionPickerProps>
}
