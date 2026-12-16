/**
 * The session's state, kept by Claude Code so it outlives a reload and redraws the pane when
 * it changes, behind the slots the core and the UI read and write.
 *
 * Claude Code reads this file's source to list the state it uses, which sets its form: each
 * slot names its atom (no lookup by key), and `stateOf` is a `function` declaration.
 * The contract (types/index.d.ts) may import nothing, so it holds `unknown` values, and
 * this is the one place that says what they are.
 */

import type { EngineInterface } from 'claude-code'
import { atom, read, update } from 'claude-code'

import type { CoreState, Slot } from '../../core/host'
import { EMPTY_PLAN } from '../../core/plan'
import type { Saved } from '../../core/types'
import { EMPTY_VIEW, type UiState, type View } from '../../ui/view'

const planAtom = atom({ plugin: 'storyboard', key: 'plan' } as const, EMPTY_PLAN, { shape: 'plan-3' })
const notesAtom = atom({ plugin: 'storyboard', key: 'notes' } as const, [], { shape: 'notes-1' })
const answersAtom = atom({ plugin: 'storyboard', key: 'answers' } as const, {}, { shape: 'answers-1' })
const triageAtom = atom({ plugin: 'storyboard', key: 'triage' } as const, {}, { shape: 'triage-1' })
const builtAtom = atom({ plugin: 'storyboard', key: 'built' } as const, [], { shape: 'built-1' })
const visitedAtom = atom({ plugin: 'storyboard', key: 'visited' } as const, [], { shape: 'visited-1' })
const agentsAtom = atom({ plugin: 'storyboard', key: 'agents' } as const, [], { shape: 'agents-1' })
const boardsAtom = atom({ plugin: 'storyboard', key: 'boards' } as const, [], { shape: 'boards-1' })
const viewAtom = atom({ plugin: 'storyboard', key: 'view' } as const, EMPTY_VIEW, { shape: 'view-4' })
const viewingAtom = atom({ plugin: 'storyboard', key: 'viewing' } as const, null, { shape: 'viewing-1' })

/** A slot over an atom's read and update. */
function slot<T>(get: () => Promise<unknown>, set: (fn: (value: unknown) => unknown) => Promise<unknown>): Slot<T> {
  return { get: async () => (await get()) as T, update: fn => set(value => fn(value as T)) }
}

type CoreSlots = { [K in keyof CoreState]: Slot<CoreState[K]> }

export function stateOf($: EngineInterface): { core: CoreSlots; ui: UiState } {
  return {
    core: {
      plan: slot(
        () => read($, planAtom),
        fn => update($, planAtom, fn),
      ),
      notes: slot(
        () => read($, notesAtom),
        fn => update($, notesAtom, fn),
      ),
      answers: slot(
        () => read($, answersAtom),
        fn => update($, answersAtom, fn),
      ),
      triage: slot(
        () => read($, triageAtom),
        fn => update($, triageAtom, fn),
      ),
      built: slot(
        () => read($, builtAtom),
        fn => update($, builtAtom, fn),
      ),
      visited: slot(
        () => read($, visitedAtom),
        fn => update($, visitedAtom, fn),
      ),
      agents: slot(
        () => read($, agentsAtom),
        fn => update($, agentsAtom, fn),
      ),
      boards: slot(
        () => read($, boardsAtom),
        fn => update($, boardsAtom, fn),
      ),
    },
    ui: {
      view: slot<View>(
        () => read($, viewAtom),
        fn => update($, viewAtom, fn),
      ),
      viewing: slot<Saved | null>(
        () => read($, viewingAtom),
        fn => update($, viewingAtom, fn),
      ),
    },
  }
}
