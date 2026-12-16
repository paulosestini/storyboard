import { expect, test } from 'claude-code/testing'

import { cleanInput, oneLine, reveal } from './input'
import { locateLines, parseLine } from './plan'
import type { DraftNode } from './types'

const ch = (...points: number[]) => String.fromCodePoint(...points)

test('hidden characters are written out; ordinary text of any script is not touched', () => {
  expect(reveal(`a${ch(0x202e)}b${ch(0x200b)}c${ch(0xe0041)}${ch(27)}[0m${ch(0)}`)).toBe(
    'a⟨U+202E⟩b⟨U+200B⟩c⟨U+E0041⟩⟨U+001B⟩[0m⟨U+0000⟩',
  )
  expect(reveal(`ad${ch(0x200d)}min`)).toBe('ad⟨U+200D⟩min')
  const family = ch(0x1f468, 0x200d, 0x1f469, 0x200d, 0x1f467)
  const persian = ch(0x645, 0x6cc, 0x200c, 0x62e, 0x648)
  for (const text of ['\tif (a) {\n}', 'ação, größe, 変更', `${ch(0x2764, 0xfe0f)} ${family}`, persian]) {
    expect(reveal(text)).toBe(text)
  }
  expect(oneLine('a\r\n\n  # b\tc')).toBe('a # b c')
})

test('cleaning keeps prose in lines and names in one, and changes nothing else', () => {
  const input = { title: 'a\nb', summary: 'a\nb', n: 1, ok: true, none: null, list: [{ path: 'x\ny' }] }
  expect(cleanInput(input)).toEqual({ ...input, title: 'a b', list: [{ path: 'x y' }] })
})

test('lines are placed at once in a large file, and a line of spaces is read at once', () => {
  const file = Array.from({ length: 200_000 }, (_, i) => (i % 2 ? 'same line' : `line ${i}`)).join('\n')
  const draft = Array.from({ length: 2000 }, (_, i) => (i % 2 ? '  same line' : `  nowhere ${i}`)).join('\n')
  const started = Date.now()
  const locs = locateLines({ change: 'modify', draft } as DraftNode, file)
  parseLine(`${' '.repeat(200_000)}x`)
  expect(locs[1]).toEqual({ n: 2, exact: true })
  expect(Date.now() - started).toBeLessThan(2000)
})
