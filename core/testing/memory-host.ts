/**
 * A whole host in memory: what the core's tests run on, and the smallest example of what an
 * application has to provide. Its agent is made up, with none of Claude Code's features, so
 * anything of Claude's that slips into the core shows up in a test.
 */
import type { AgentProfile } from '../agent'
import type { BoardEvent, Host, Slot } from '../host'
import { EMPTY_PLAN } from '../plan'
import { contentHash } from '../util'

/** The project's folder, unless a test moves it. */
const PROJECT = '/project'

export const ROBO: AgentProfile = {
  name: 'Robo',
  command: 'plan',
  tool: name => `sb.${name}`,
  loadTools: null,
  loadTool: null,
  subagents: null,
  skillExample: null,
}

function slot<T>(initial: T): Slot<T> {
  let value = initial
  return {
    get: async () => value,
    update: async fn => {
      value = fn(value)
    },
  }
}

/** `files` is the disk: pass the one of an earlier host to start again on it. */
export function memoryHost(files = new Map<string, string>(), agent: AgentProfile = ROBO) {
  /** What the agent was sent, oldest first. */
  const sent: string[] = []
  const events: BoardEvent[] = []
  const notices: string[] = []
  /** Files the agent may not read. */
  const blocked = new Set<string>()
  let timers: { at: number; run: () => void }[] = []
  let now = 0

  const host: Host = {
    agent,
    state: {
      plan: slot(EMPTY_PLAN),
      notes: slot([]),
      answers: slot({}),
      triage: slot({}),
      built: slot([]),
      visited: slot([]),
      agents: slot([]),
      boards: slot([]),
    },
    files: {
      readForAgent: async path => (blocked.has(path) ? null : (files.get(path) ?? null)),
      read: async path => files.get(path) ?? null,
      // The project's files are kept by their path alone; those of any other folder by their whole path.
      fingerprint: async (path, root) => {
        if (blocked.has(path)) return undefined
        const text = files.get(root === PROJECT ? path : `${root}/${path}`)
        return text === undefined ? null : contentHash(text)
      },
      write: async (path, text) => {
        files.set(path, text)
      },
      exists: async path => files.has(path) || [...files.keys()].some(k => k.startsWith(`${path}/`)),
      folders: async path => {
        const inside = [...files.keys()].filter(k => k.startsWith(`${path}/`)).map(k => k.slice(path.length + 1))
        return [...new Set(inside.filter(k => k.includes('/')).map(k => k.split('/')[0]!))]
      },
    },
    sessionId: async () => 'session',
    projectRoot: async () => PROJECT,
    storageRoot: async () => '/boards',
    send: text => {
      sent.push(text)
    },
    after: (ms, run) => {
      const timer = { at: now + ms, run }
      timers.push(timer)
      return {
        cancel: () => {
          timers = timers.filter(t => t !== timer)
        },
      }
    },
    open: async () => ({ isVisible: true }),
    changed: async event => {
      events.push(event)
    },
    status: () => {},
    notify: text => {
      notices.push(text)
    },
  }

  /** Lets `ms` pass, running the timers that come due. */
  const advance = (ms: number) => {
    now += ms
    const due = timers.filter(t => t.at <= now)
    timers = timers.filter(t => t.at > now)
    for (const t of due) t.run()
  }

  return { host, files, blocked, sent, events, notices, advance }
}
