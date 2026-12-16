import { expect, test } from 'claude-code/testing'

import type { DraftNode } from '../core/types'
import { treeRows } from './tree'

const draftOf = (path: string, i: number): DraftNode => ({
  id: `n${i}`,
  path,
  change: 'modify',
  title: '',
  summary: '',
  keyDecisions: [],
  risks: [],
  language: null,
  draft: '',
  fixes: [],
})

/** The tree of `paths`, one line per row. */
const tree = (...paths: string[]) => treeRows(paths.map(draftOf)).map(r => `${r.prefix}${r.name}${r.node ? '' : '/'}`)

test('folders come first, then files, both by name', () => {
  expect(tree('ui/view.ts', 'README.md', 'ui/views/map.tsx', 'ui/app.tsx')).toEqual([
    'ui/',
    '├─ views/',
    '│  └─ map.tsx',
    '├─ app.tsx',
    '└─ view.ts',
    'README.md',
  ])
})

test('a chain of folders with nothing else in them is one row', () => {
  expect(tree('src/main/app/a.ts', 'src/main/app/b.ts')).toEqual(['src/main/app/', '├─ a.ts', '└─ b.ts'])
  // A folder that holds a file keeps its own row.
  expect(tree('src/a.ts', 'src/main/app/b.ts')).toEqual(['src/', '├─ main/app/', '│  └─ b.ts', '└─ a.ts'])
})

test('odd paths still give every file a row', () => {
  expect(tree('./a.ts', 'x//b.ts', 'x\\c.ts')).toEqual(['x/', '├─ b.ts', '└─ c.ts', 'a.ts'])
  // The same path twice, and a path that is a file in one draft and a folder in another.
  expect(tree('a.ts', 'a.ts')).toEqual(['a.ts', 'a.ts'])
  expect(tree('x', 'x/y.ts')).toEqual(['x/', '└─ y.ts', 'x'])
  // A path from the root of the disk is not in the project.
  expect(tree('/etc/hosts', 'etc/app.conf')).toEqual(['/etc/', '└─ hosts', 'etc/', '└─ app.conf'])
  // Nothing to name the file by: its id.
  expect(tree('')).toEqual(['n0'])
})
