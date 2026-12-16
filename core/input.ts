/**
 * What the agent sends, and what a saved board holds, made safe to show and to send on. The
 * agent may be repeating text from a page or a repository that wants to mislead the user, so:
 * nothing is invisible, a title stays on one line, an id names one thing, and sizes have a limit.
 */

/** The input cannot be used; the message says why, for the agent to correct it. */
export class InputError extends Error {}

/** The most of each thing a board takes. A sketch is far below these; far above, drawing it stalls. */
export const LIMITS = {
  /** Characters in one call, all its texts together. */
  characters: 1_000_000,
  listItems: 1000,
  points: 100,
  findings: 300,
  nodes: 200,
  edges: 1000,
  diagrams: 30,
  diagramNodes: 100,
  diagramEdges: 300,
  draftLines: 2000,
  lineLength: 2000,
}

/** Control characters (tab and newline aside), and those drawn as nothing or that reorder the text around them. */
const HIDDEN =
  /[\0-\x08\x0b-\x1f\x7f-\x9f\xad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180e\u200b\u200e\u200f\u2028-\u202e\u2060-\u206f\u3164\ufe00-\ufe0e\ufeff\uffa0\ufff9-\ufffb\u{e0000}-\u{e0fff}\p{Cs}]/gu

/** Joiners shape some scripts and emoji; between anything else they only hide. */
const LONE_JOINER =
  /(?<!(?![a-z])[\p{L}\p{M}\p{Extended_Pictographic}\p{Emoji_Modifier}\ufe0f])[\u200c\u200d]|[\u200c\u200d](?!(?![a-z])[\p{L}\p{Extended_Pictographic}])/giu

const named = (ch: string) => `⟨U+${ch.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}⟩`

/** The text with every hidden character written out (`⟨U+202E⟩`), and plain newlines. */
export const reveal = (text: string): string =>
  text.replace(/\r\n?/g, '\n').replace(HIDDEN, named).replace(LONE_JOINER, named)

/** The text on one line, so it cannot pass for a heading or a list item of the message it goes in. */
export const oneLine = (text: string): string =>
  text
    .replace(/\s*[\r\n]\s*/g, ' ')
    .replace(/\t/g, ' ')
    .replace(HIDDEN, named)
    .replace(LONE_JOINER, named)

/** The fields written as several lines. Every other text is a name, a label or a path: one line. */
const SEVERAL_LINES = new Set([
  'draft',
  'narrative',
  'summary',
  'changes',
  'context',
  'explanation',
  'scenario',
  'reply',
  'question',
  'why',
  'reason',
  'note',
  'request',
])

/** A copy of `input` with its texts made visible and in one line where they should be. */
export function cleanInput<T>(input: T): T {
  let characters = 0
  const clean = (value: unknown, key: string, depth: number): unknown => {
    if (depth > 12) throw new InputError('The input is nested too deeply.')
    if (typeof value === 'string') {
      characters += value.length
      if (characters > LIMITS.characters) {
        throw new InputError(
          `The input is too long: at most ${LIMITS.characters} characters. Send sketches, not files.`,
        )
      }
      return SEVERAL_LINES.has(key) ? reveal(value) : oneLine(value)
    }
    if (Array.isArray(value)) {
      atMost(LIMITS.listItems, `items in "${key}"`, value)
      return value.map(v => clean(v, key, depth + 1))
    }
    if (typeof value === 'object' && value !== null) {
      return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, clean(v, k, depth + 1)]))
    }
    return value
  }
  return clean(input, 'input', 0) as T
}

export function atMost(limit: number, what: string, list: unknown[]) {
  if (list.length > limit) throw new InputError(`Too many ${what}: ${list.length}, at most ${limit}.`)
}

/** A name every object already has (`constructor`): decisions and answers are kept by id, so it cannot be one. */
export const isReservedId = (id: string) => id in {}

/**
 * Each id names one thing. With two drafts under one id the user would read one and
 * approve the other.
 */
export function checkIds(what: string, list: { id: string }[]) {
  const seen = new Set<string>()
  for (const { id } of list) {
    if (id.trim() === '') throw new InputError(`Every ${what} needs an id.`)
    if (isReservedId(id)) throw new InputError(`"${id}" cannot be the id of a ${what}: choose another.`)
    if (seen.has(id)) throw new InputError(`Two ${what}s have the id "${id}": give each its own.`)
    seen.add(id)
  }
}
