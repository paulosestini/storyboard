/**
 * What an application gives the core. Everything the core needs from outside goes through
 * here, so connecting another application means implementing this and an `AgentProfile`.
 */
import type { AgentProfile } from './agent'
import type { Board, BoardKind, Note, Plan, Saved, Triage } from './types'

/** One value of the session's state. `update` runs `fn` on the value as it is at that moment. */
export type Slot<T> = {
  get(): Promise<T>
  update(fn: (value: T) => T): Promise<unknown>
}

export type CoreState = {
  plan: Plan
  notes: Note[]
  answers: Saved['answers']
  triage: { [findingId: string]: Triage }
  /** Planned files that differ from what they were on approval, by node id; worked out again on each check. */
  built: string[]
  /** Drafts and diagrams the user opened this round. */
  visited: string[]
  /** Agents started while a review runs. */
  agents: string[]
  /** The session's storyboards, the current one included once saved. */
  boards: Board[]
}

/** What happened to the current board. The UI decides what to show for it. */
export type BoardEvent =
  | { kind: 'started'; board: BoardKind }
  | { kind: 'loaded'; plan: Plan }
  | { kind: 'questions' }
  /** `open`: the finding to open first, when the agent just answered one. */
  | { kind: 'findings'; open: string | null }
  | { kind: 'drafts' }
  /** The user's notes are on their way to the agent. Told before anything is written to disk, as is `approved`. */
  | { kind: 'feedback' }
  | { kind: 'approved' }

export type Timer = { cancel(): void }

export type Host = {
  agent: AgentProfile
  state: { [K in keyof CoreState]: Slot<CoreState[K]> }
  files: {
    /**
     * A file of the user's that the agent named, its path absolute or relative to the project.
     * The agent gets to see parts of it, so this must answer null for a file the agent itself
     * may not read without asking, as it does for one that cannot be read.
     */
    readForAgent(path: string): Promise<string | null>
    /**
     * Something that differs when the file's content does, as one plain line: it is saved with
     * the plan. Null when there is no such file, undefined when that cannot be told (no
     * permission, a disk error). A relative path starts from `root`. Never shown to the agent,
     * so it is not held to what the agent may read. Asked after every tool call that can
     * write, for each planned file: it should be cheap for a file left alone.
     */
    fingerprint(path: string, root: string): Promise<string | null | undefined>
    /** A file under `storageRoot`; null when it cannot be read. */
    read(path: string): Promise<string | null>
    write(path: string, text: string): Promise<void>
    exists(path: string): Promise<boolean>
    /** The names of the folders inside `path`. */
    folders(path: string): Promise<string[]>
  }
  sessionId(): Promise<string>
  /** The project's folder now, absolute. Not the shell's: that one moves with each `cd`. */
  projectRoot(): Promise<string>
  /** Where this session's storyboards are saved; null where nothing is kept. */
  storageRoot(): Promise<string | null>
  /** Sends text to the agent as its next turn. */
  send(text: string): void
  after(ms: number, run: () => void): Timer
  /** Shows the storyboard; `isVisible` is false when there is no room for it yet. */
  open(title: string): Promise<{ isVisible: boolean }>
  changed(event: BoardEvent): Promise<void>
  /** A lasting line on what is going on; null clears it. */
  status(text: string | null): void
  /** A passing notice. */
  notify(text: string): void
}
