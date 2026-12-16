/** The core's `Host` over Claude Code's engine interface, made anew in each hook from its `$`. */
import type { EngineInterface } from 'claude-code'

import type { Host } from '../../core/host'
import { contentHash } from '../../core/util'
import { onBoardEvent, type UiRuntime } from '../../ui/controller'
import { CLAUDE } from './profile'
import { stateOf } from './state'

export const PANE = 'storyboard'

/**
 * Storyboards live with the session, not in the project: in the folder Claude Code
 * keeps beside the session's transcript (`~/.claude/projects/<project>/<session id>/`,
 * where `tool-results/` and `subagents/` also go), under `storyboard/`. Nothing is
 * written into the project, so there is nothing to add to its .gitignore.
 */
let rootCache: { sessionId: string; root: string | null } | null = null

async function sessionRoot($: EngineInterface): Promise<string | null> {
  const sessionId = await $.session.id()
  if (rootCache?.sessionId === sessionId) return rootCache.root
  const { transcriptPath, scratchpadDir } = await $.session.info()
  const root = transcriptPath
    ? `${transcriptPath.replace(/\.jsonl$/, '')}/storyboard`
    : scratchpadDir
      ? `${scratchpadDir}/storyboard`
      : null
  rootCache = { sessionId, root }
  return root
}

/**
 * Opens (or retitles) the pane. Docked beside the transcript it is at most 45% of the
 * terminal wide, a cap the person's drag cannot pass either; `full` asks for the whole
 * window, which only the person's own command or press can earn (Escape leaves it).
 */
export function openPane($: EngineInterface, title: string, full = false) {
  // Transparent: the terminal's own background shows through, as it does behind the transcript.
  return $.ui.open({
    id: PANE,
    title: title ? `Storyboard · ${title}` : 'Storyboard',
    columns: 96,
    backgroundColor: 'transparent',
    ...(full ? { placement: 'full' as const } : {}),
  })
}

/** Whether Claude may read `path` now without anyone being asked. Any doubt is a no. */
async function mayRead($: EngineInterface, path: string): Promise<boolean> {
  try {
    const file_path = path.startsWith('/') ? path : `${await $.session.cwd()}/${path}`
    return (await $.tool.check({ tool: 'Read', input: { file_path } })).decision === 'allow'
  } catch {
    return false
  }
}

async function readText($: EngineInterface, path: string): Promise<string | null> {
  const text = await $.fs.read(path).catch(() => null)
  return typeof text === 'string' ? text : null
}

/** Each file's last hash, and the size and time it had then: it is read again only when those differ. */
const hashes = new Map<string, { stamp: string; hash: string }>()

async function fingerprint($: EngineInterface, path: string, root: string): Promise<string | null | undefined> {
  try {
    const full = path.startsWith('/') ? path : `${root}/${path}`
    const stat = await $.fs.stat(full)
    if (stat.kind !== 'file') return stat.kind
    const stamp = `${stat.size}:${stat.mtimeMs}:${stat.version ?? ''}`
    const last = hashes.get(full)
    if (last?.stamp === stamp) return last.hash
    const text = await readText($, full)
    // Too large to read (4 MiB): its size and time have to do.
    const hash = text === null ? `${stat.size}:${stat.mtimeMs}` : contentHash(text)
    hashes.set(full, { stamp, hash })
    return hash
  } catch (error) {
    return / failed: (ENOENT|ENOTDIR)$/.test(String(error)) ? null : undefined
  }
}

export function hostOf($: EngineInterface, uiRuntime: UiRuntime): Host {
  const { core, ui } = stateOf($)
  return {
    agent: CLAUDE,
    state: core,
    files: {
      // `$.fs` reads whatever the plugin asks for, so the user's rules are asked first, as if
      // Claude had called Read: without this, a path in a tool call reads what Claude may not.
      readForAgent: async path => ((await mayRead($, path)) ? readText($, path) : null),
      read: path => readText($, path),
      fingerprint: (path, root) => fingerprint($, path, root),
      write: async (path, text) => {
        await $.fs.write(path, text)
      },
      exists: path => $.fs.exists(path),
      folders: async path => (await $.fs.list(path)).filter(entry => entry.kind === 'dir').map(entry => entry.name),
    },
    sessionId: () => $.session.id(),
    projectRoot: () => $.session.root(),
    storageRoot: () => sessionRoot($),
    // Sent from a timer, so it runs after the hook that asked has returned: a `command.run`
    // hook may not submit a prompt itself, since the prompt would wait on the command's own run.
    send: text => {
      $.clock.after(50, () => {
        $.prompt.submit({ text }).catch(error => $.ui.toast(`Storyboard could not send: ${String(error)}`))
      })
    },
    after: (ms, run) => $.clock.after(ms, run),
    open: async title => ({ isVisible: (await openPane($, title)).isPlaced }),
    changed: event => onBoardEvent(ui, uiRuntime, event),
    status: text => {
      $.ui.status(text ?? undefined)
    },
    notify: text => {
      $.ui.toast(text)
    },
  }
}
