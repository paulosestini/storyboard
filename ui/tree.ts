/** The drafted files where they sit in the project: rows of a folder tree, as an editor lists them. */
import type { DraftNode } from '../core/types'

/** `node` is null on a folder's row; `name` is then the folder, or a chain of them joined with `/`. */
export type TreeRow = { prefix: string; name: string; node: DraftNode | null }

/** Files are a list, not keyed by name: two drafts of one path both get a row. */
type Folder = { folders: Map<string, Folder>; files: { name: string; node: DraftNode }[] }

const emptyFolder = (): Folder => ({ folders: new Map(), files: [] })

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, 'en', { numeric: true })

/** Folders first, then files, both by name. */
export function treeRows(nodes: DraftNode[]): TreeRow[] {
  const root = emptyFolder()
  for (const node of nodes) {
    const parts = node.path.split(/[\\/]+/).filter(p => p !== '' && p !== '.')
    // Not in the project: `/etc/` is a folder apart from the project's `etc/`.
    if (node.path.startsWith('/') && parts.length > 0) parts[0] = `/${parts[0]}`
    const name = parts.pop() ?? node.id
    let folder = root
    for (const part of parts) {
      const inside = folder.folders.get(part) ?? emptyFolder()
      folder.folders.set(part, inside)
      folder = inside
    }
    folder.files.push({ name, node })
  }

  const rows: TreeRow[] = []
  const walk = (folder: Folder, indent: string, isTop: boolean) => {
    const folders = [...folder.folders].map(([name, f]) => joined(name, f)).sort(byName)
    const files = [...folder.files].sort(byName)
    const last = folders.length + files.length - 1
    const prefix = (i: number) => (isTop ? '' : indent + (i === last ? '└─ ' : '├─ '))
    folders.forEach((f, i) => {
      rows.push({ prefix: prefix(i), name: f.name, node: null })
      walk(f.folder, isTop ? '' : indent + (i === last ? '   ' : '│  '), false)
    })
    files.forEach((f, i) => rows.push({ prefix: prefix(folders.length + i), name: f.name, node: f.node }))
  }
  walk(root, '', true)
  return rows
}

/** A folder with one folder in it and nothing else shares that one's row. */
function joined(name: string, folder: Folder): { name: string; folder: Folder } {
  let row = { name, folder }
  while (row.folder.files.length === 0 && row.folder.folders.size === 1) {
    const [child, inside] = [...row.folder.folders][0]!
    row = { name: `${row.name}/${child}`, folder: inside }
  }
  return row
}
