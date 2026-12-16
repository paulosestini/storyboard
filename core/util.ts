/** Small helpers shared by the plan logic, the protocol and the views. */
import type { Diagram, Phase, Plan } from './types'

/** Approved, and being implemented or done. */
export const isApprovedPhase = (phase: Phase) => phase === 'approved' || phase === 'implemented'

/** Nothing more to do with the board: implemented, being implemented, or a review closed with nothing to fix. */
export const isFinished = (phase: Phase) => isApprovedPhase(phase) || phase === 'closed'

/**
 * The one rule for whether a screen takes input: not an earlier board, not while the agent
 * works, and only in the phase the screen is for (questions, findings, drafts).
 */
export const isLocked = (plan: Plan, isReadOnly: boolean, phase: Phase) =>
  isReadOnly || plan.isWaiting || plan.phase !== phase

/** `3 notes`, `1 note`. */
export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

/** `src/pay.py:4–5`, `src/pay.py:8`, or the path alone. */
export function findingWhere(f: { path: string; line: number; endLine?: number }, dash = '–'): string {
  if (!f.line) return f.path
  return `${f.path}:${f.line}${f.endLine && f.endLine > f.line ? `${dash}${f.endLine}` : ''}`
}

/** A short hash of a text, to tell whether it changed. Not for security. */
export function contentHash(text: string): string {
  let a = 0xdeadbeef
  let b = 0x41c6ce57
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    a = Math.imul(a ^ c, 2654435761)
    b = Math.imul(b ^ c, 1597334677)
  }
  return `${text.length}:${(a >>> 0).toString(16)}:${(b >>> 0).toString(16)}`
}

/** A diagram node's label, or its id. */
export const nodeLabel = (d: Diagram, id: string) => d.nodes.find(n => n.id === id)?.label ?? id
