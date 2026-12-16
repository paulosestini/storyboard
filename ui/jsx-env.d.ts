/**
 * What JSX compiles against: a global `h` that each host provides. Claude Code has its own,
 * so only `ui/tsconfig.json`, which checks this layer without a host, reads this file.
 */
declare function h(type: unknown, props: Record<string, unknown> | null, ...children: unknown[]): unknown

declare namespace JSX {
  type Element = unknown
  type ElementType = (props: never) => unknown
  // JSX looks this name up, and there are no built-in tags.
  interface IntrinsicElements {}
  interface ElementChildrenAttribute {
    children: unknown
  }
  interface IntrinsicAttributes {
    key?: string
  }
}
