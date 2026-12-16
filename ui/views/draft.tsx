import {
  draftLines,
  fileSpan,
  type LineKind,
  labelOf,
  parseLine,
  reanchor,
  unifiedDiff,
  unplacedLines,
} from '../../core/plan'
import type { Note, NoteResponse } from '../../core/types'
import { isLocked } from '../../core/util'
import { type Ctx, notesOnNode } from '../context'
import type { LineRow, Tone } from '../elements'
import { wrapRows } from '../rows'
import { ActionBar, Badge, Bullet, Composer, Hints, ICON, NoteRow, Section } from './kit'

const MARK: Record<LineKind, string> = { add: '+', remove: '-', context: ' ', elided: '⋯', plain: ' ', hunk: '@' }
/** The sign's colour. Added and removed lines are tinted instead, their sign bold in the text colour. */
const MARK_TONE: Record<LineKind, Tone | undefined> = {
  add: undefined,
  remove: undefined,
  context: undefined,
  elided: 'muted',
  plain: undefined,
  hunk: 'info',
}
const STATUS: Record<NoteResponse['status'], { label: string; tone: Tone }> = {
  addressed: { label: '✓ addressed', tone: 'success' },
  declined: { label: '✗ declined', tone: 'info' },
  'needs-discussion': { label: '? needs discussion', tone: 'discuss' },
}

/** One file's draft: why it changes, its decisions and risks, and lines you can comment on. */
export function DraftView(ctx: Ctx) {
  const { Box, Text, Button, ListButton, Code, LinePicker } = ctx.ui
  const { round, view, act } = ctx
  const node = round?.nodes.find(n => n.id === view.target)
  if (!round || !node) return <Text dimColor>That file is no longer in the plan.</Text>

  const index = round.nodes.indexOf(node)
  const prevNode = round.nodes[index - 1]
  const nextNode = round.nodes[index + 1]
  const before = ctx.prevRound?.nodes.find(n => n.id === node.id)
  const diff = before && view.showDiff ? unifiedDiff(before.draft, node.draft) : null
  const causes = round.edges.filter(e => e.to === node.id)
  const effects = round.edges.filter(e => e.from === node.id)
  const notes = notesOnNode(ctx, node.id)
  // Notes go on the drafts under review: not an earlier board's, not while the agent revises, not once approved.
  const locked = isLocked(ctx.plan, ctx.isReadOnly, 'review')
  const lines = draftLines(node)
  const sel = view.selFrom !== null && view.selTo !== null ? { from: view.selFrom, to: view.selTo } : null
  const isElaborating = notes.some(n => n.target.kind === 'node' && n.kind === 'elaborate')
  const todos = lines.filter(l => /TODO\(draft\)/.test(l)).length

  const earlier = ctx.notes.filter(
    n => n.round < round.n && (n.target.kind === 'lines' || n.target.kind === 'node') && n.target.node === node.id,
  )
  const replyTo = (note: Note) => round.responses.find(r => r.noteId === note.id)

  // The gutter shows where each line goes in the file (drafts saved before this existed: their own numbers).
  const locs = node.fileLines
  const lineNo = (i: number): string => {
    if (!locs) return String(i + 1)
    const loc = locs[i]
    // A line not found in the file as written has no number: a guess would mislead.
    return loc?.exact ? String(loc.n) : ''
  }
  const gutter = Math.max(2, ...lines.map((_, i) => lineNo(i).length))
  const span = (from: number, to: number) =>
    fileSpan(node, from, to) ?? (from === to ? `draft line ${from}` : `draft lines ${from}–${to}`)
  // An elision between two placed lines says how much of the file it skips.
  const gapAt = (i: number): string => {
    if (!locs || node.change === 'add') return ''
    let before: number | null = null
    for (let k = i - 1; k >= 0 && before === null; k--) {
      if (parseLine(lines[k]!).kind === 'elided') break
      if (locs[k]) before = locs[k]!.n
    }
    let after: number | null = null
    for (let k = i + 1; k < lines.length && after === null; k++) {
      const kind = parseLine(lines[k]!).kind
      if (kind === 'elided') break
      if (kind === 'hunk') after = parseLine(lines[k]!).at ?? null
      else if (locs[k]) after = locs[k]!.n
    }
    if (before === null && after === null) return ''
    if (before === null) return after! > 1 ? `lines 1–${after! - 1} unchanged` : ''
    if (after === null) return `the rest of the file, after line ${before}`
    return after > before + 1 ? `lines ${before + 1}–${after - 1} unchanged` : ''
  }
  const placed = (locs ?? []).flatMap(l => (l?.exact ? [l.n] : []))
  const where =
    node.change !== 'add' && placed.length > 0
      ? `at lines ${Math.min(...placed)}–${Math.max(...placed)} of the file`
      : ''
  const unplaced = unplacedLines(node)
  const rows = lines.flatMap((raw, i): LineRow[] => {
    const n = i + 1
    const { kind, text, at } = parseLine(raw)
    if (kind === 'hunk') {
      return [
        {
          line: 0,
          kind: 'hunk',
          text: `@@ ${locs ? `line ${at}` : `${at}`}${text ? ` · ${text}` : ''}`,
          no: '',
          mark: '',
          markColor: '',
          tone: '',
          flag: '',
          flagColor: '',
        },
      ]
    }
    const hasNote = notes.some(x => x.target.kind === 'lines' && n >= x.target.from && n <= x.target.to)
    const isTodo = /TODO\(draft\)/.test(text)
    const tone = MARK_TONE[kind]
    const row: LineRow = {
      line: n,
      kind: kind === 'elided' ? 'elided' : 'code',
      text: kind === 'elided' ? `${text || '…'}${gapAt(i) ? ` (${gapAt(i)})` : ''}` : text,
      no: lineNo(i),
      mark: MARK[kind],
      markColor: tone ? ctx.theme[tone] : '',
      tone: kind === 'add' ? 'add' : kind === 'remove' ? 'remove' : '',
      flag: hasNote ? ` ${ICON.note}` : isTodo ? ` ${ICON.todo}` : '  ',
      flagColor: hasNote ? ctx.theme.info : isTodo ? ctx.theme.accent : '',
    }
    return [row]
  })

  return (
    <Box flexDirection="column">
      {/* Navigation: back to the story, and through the files in order. */}
      <Box flexDirection="row" flexWrap="wrap" columnGap={1} marginTop={1}>
        <Button key="back" hotkey="b" label="‹ Story" onPress={() => act.go('story')} />
        <Button
          key="prev-file"
          hotkey="p"
          label="◀"
          dimColor={!prevNode}
          onPress={() => prevNode && act.openNode(prevNode.id)}
        />
        <Text dimColor>
          file {index + 1} of {round.nodes.length}
        </Text>
        <Button
          key="next-file"
          hotkey="n"
          label="▶"
          dimColor={!nextNode}
          onPress={() => nextNode && act.openNode(nextNode.id)}
        />
      </Box>

      {/* Identity: badge, path, what changes. */}
      <Box flexDirection="column" marginTop={1}>
        <Text wrap="wrap">
          {Badge(ctx, node.change)} <Text bold>{node.path}</Text>
          {round.changedIds.includes(node.id) && (
            <Text color={ctx.theme.info} italic>
              {' '}
              · changed in round {round.n}
            </Text>
          )}
        </Text>
        <Text italic>{node.title}</Text>
        {node.summary !== '' && <Text dimColor>{node.summary}</Text>}
      </Box>
      {(node.fixes ?? []).map(id => {
        const f = ctx.plan.review?.findings.find(x => x.id === id)
        return (
          <ListButton key={`fixes:${id}`} plain onPress={() => act.openFinding(id)}>
            <Text wrap="truncate-end">
              <Text color={ctx.theme.success}>✓ fixes {id}</Text>
              {f ? <Text dimColor> · {f.title}</Text> : ''}
            </Text>
          </ListButton>
        )
      })}

      {(causes.length > 0 || effects.length > 0) && Section(ctx, 'How it connects')}
      {causes.map(e => (
        <ListButton key={`cause:${e.from}`} plain onPress={() => act.openNode(e.from)}>
          <Text wrap="truncate-end">
            <Text dimColor>{ICON.cause} because of </Text>
            <Text color={ctx.theme.accent}>{labelOf(round, e.from)}</Text>
            {e.label ? <Text dimColor> · {e.label}</Text> : ''}
          </Text>
        </ListButton>
      ))}
      {effects.map(e => (
        <ListButton key={`effect:${e.to}`} plain onPress={() => act.openNode(e.to)}>
          <Text wrap="truncate-end">
            <Text dimColor>{ICON.effect} drives </Text>
            <Text color={ctx.theme.accent}>{labelOf(round, e.to)}</Text>
            {e.label ? <Text dimColor> · {e.label}</Text> : ''}
          </Text>
        </ListButton>
      ))}

      {(node.keyDecisions.length > 0 || node.risks.length > 0) && Section(ctx, 'Decisions & risks')}
      {node.keyDecisions.map((k, i) => Bullet(ctx, `dec:${node.id}:${i}`, ICON.decision, undefined, k))}
      {node.risks.map((k, i) => Bullet(ctx, `risk:${node.id}:${i}`, ICON.risk, ctx.theme.warning, k))}

      {earlier.length > 0 && Section(ctx, `Your notes from round ${round.n - 1}`, `${earlier.length}`)}
      {earlier.map(note => {
        const reply = replyTo(note)
        const at = reanchor(note, node)
        const where =
          note.target.kind === 'lines'
            ? at !== null
              ? `now ${span(at, at)}`
              : `was ${span(note.target.from, note.target.to)}, line changed`
            : 'whole file'
        return (
          <Box flexDirection="column" marginBottom={1}>
            <Text dimColor wrap="wrap">
              #{note.id} {note.kind} · {where} — {note.text || '(no text)'}
            </Text>
            <Text wrap="wrap">
              {'  '}
              {reply ? (
                <Text>
                  <Text color={ctx.theme[STATUS[reply.status].tone]}>{STATUS[reply.status].label}</Text>
                  <Text> {reply.reply}</Text>
                </Text>
              ) : (
                <Text dimColor>no reply from {ctx.agent.name}</Text>
              )}
            </Text>
          </Box>
        )
      })}

      {Section(
        ctx,
        diff ? `Changes since round ${round.n - 1}` : 'Draft',
        diff
          ? undefined
          : [`${lines.length} lines`, where, todos ? `${todos} open ${ICON.todo}` : ''].filter(Boolean).join(' · '),
      )}
      {!diff && node.change !== 'add' && node.isFileRead === false && (
        <Text color={ctx.theme.warning} wrap="wrap">
          {ICON.risk} {node.path} could not be read, so the line numbers are only {ctx.agent.name}'s.
        </Text>
      )}
      {!diff && unplaced > 0 && (
        <Text color={ctx.theme.warning} wrap="wrap">
          {ICON.risk}{' '}
          {unplaced === 1 ? `1 line ${ctx.agent.name} quoted is` : `${unplaced} lines ${ctx.agent.name} quoted are`} not
          in the file word for word (maybe paraphrased), so {unplaced === 1 ? 'it has' : 'they have'} no line number.
        </Text>
      )}
      {before && (
        <Box flexDirection="row" columnGap={1}>
          <Button key="diff" hotkey="d" plain onPress={() => act.toggleDiff()}>
            <Text color={ctx.theme.accent}>
              {view.showDiff ? '◉' : '○'} Show changes since round {round.n - 1}
            </Text>
          </Button>
        </Box>
      )}
      {diff ? (
        <Code source={diff} format="diff" language={node.language ?? undefined} path={node.path} />
      ) : view.showDiff && before ? (
        <Text dimColor>No change since round {round.n - 1}.</Text>
      ) : (
        <LinePicker
          key={`lines:${node.id}`}
          rows={wrapRows(rows, ctx.columns - gutter)}
          gutter={gutter}
          language={node.language}
          path={node.path}
          sel={sel}
          isReadOnly={locked}
        />
      )}

      {(!locked || notes.length > 0) && Section(ctx, 'Comment')}
      {locked ? null : sel ? (
        Composer(ctx, {
          title: `Note on ${span(sel.from, sel.to)}`,
          target: {
            kind: 'lines',
            node: node.id,
            from: sel.from,
            to: sel.to,
            quote: lines.slice(sel.from - 1, sel.to).join('\n'),
          },
        })
      ) : view.composeWhole ? (
        Composer(ctx, { title: `Note on the whole file`, target: { kind: 'node', node: node.id } })
      ) : (
        <Box flexDirection="column">
          <Text dimColor>Click a line to comment on it (drag or Shift-click for several), or:</Text>
          <Box flexDirection="row" flexWrap="wrap" columnGap={1}>
            <Button key="whole-note" label="+ Note on the whole file" onPress={() => act.openWholeNote()} />
            <Button
              key="elaborate"
              hotkey="e"
              label={isElaborating ? '⤢ Elaborate requested · undo' : `⤢ Ask ${ctx.agent.name} to elaborate`}
              onPress={() => act.toggleElaborate(node.id)}
            />
          </Box>
        </Box>
      )}
      {notes.map(note =>
        NoteRow(
          ctx,
          note,
          note.target.kind === 'lines' ? span(note.target.from, note.target.to) : 'whole file',
          0,
          !locked,
        ),
      )}

      {ActionBar(ctx)}
      {Hints(ctx, ['b story', 'p/n files', before ? 'd changes' : '', locked ? '' : 'e elaborate'])}
    </Box>
  )
}
