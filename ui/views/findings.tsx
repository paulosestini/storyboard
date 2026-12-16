/**
 * A review's findings, for the user to decide on: one open card at a time (its code
 * at the file's own line numbers, why it matters, what goes wrong, the fix options
 * and the decision), the others as one-line rows; what the agent filtered out; Send.
 */

import { DECISION_LABEL, recommendedOption } from '../../core/plan'
import type { Finding, Severity, TriageDecision } from '../../core/types'
import { isLocked, plural, findingWhere as where } from '../../core/util'
import { type Ctx, SEVERITY_LABEL, severityColor } from '../context'
import type { DecisionPickerProps, LinePickerProps, LineRow, Tone } from '../elements'
import { field } from '../fields'
import { shownFindings } from '../view'
import { wrapRows } from '../rows'
import { Hints, ICON, LinkRow, Section } from './kit'

const DECISION_TONE: Record<TriageDecision, Tone> = {
  fix: 'success',
  dismiss: 'muted',
  later: 'info',
  discuss: 'discuss',
}

const FILTERS: (Severity | 'all')[] = ['all', 'critical', 'important', 'minor']

export function FindingsView(ctx: Ctx) {
  const { Box, Text, Button, Markdown } = ctx.ui
  const { plan, act, triage, view } = ctx
  const r = plan.review
  if (!r) return <Text dimColor>No findings yet.</Text>
  const locked = isLocked(plan, ctx.isReadOnly, 'triage')
  const shown = shownFindings(r, view, triage)
  const openId = shown.some(f => f.id === view.finding) ? view.finding : (shown[0]?.id ?? null)
  const decided = r.findings.filter(f => triage[f.id]?.decision).length
  const count = (s: Severity) => r.findings.filter(f => f.severity === s).length
  const byDecision = (d: TriageDecision) => r.findings.filter(f => triage[f.id]?.decision === d).length

  return (
    <Box flexDirection="column">
      {Section(ctx, 'Review', r.scope || undefined)}
      {r.summary !== '' && <Markdown key="review-summary" text={r.summary} />}
      <Text dimColor wrap="wrap">
        {[
          r.focus ? `Focus: ${r.focus}` : 'General review',
          r.reviewedBy ? `by ${r.reviewedBy}` : '',
          r.n > 1 ? `round ${r.n}` : '',
        ]
          .filter(Boolean)
          .join(' · ')}
      </Text>

      {Section(
        ctx,
        'Findings',
        `${decided} of ${r.findings.length} decided${r.filtered.length ? ` · ${r.filtered.length} filtered out` : ''}`,
      )}
      {/* The filters carry the counts: one row for both. */}
      <Box flexDirection="row" flexWrap="wrap" columnGap={2}>
        {FILTERS.map(f => {
          const isOn = view.severityFilter === f
          return (
            <Button key={`sev:${f}`} plain onPress={() => act.setSeverityFilter(f)}>
              <Text color={isOn ? ctx.theme.accent : undefined} bold={isOn} dimColor={!isOn}>
                {isOn ? '◉' : '○'} {f === 'all' ? 'All' : f[0]!.toUpperCase() + f.slice(1)}{' '}
                <Text color={f === 'all' ? undefined : severityColor(ctx, f)} bold>
                  {f === 'all' ? r.findings.length : count(f)}
                </Text>
              </Text>
            </Button>
          )
        })}
        <Button key="undecided" plain onPress={() => act.toggleUndecided()}>
          <Text color={view.undecidedOnly ? ctx.theme.accent : undefined} dimColor={!view.undecidedOnly}>
            {view.undecidedOnly ? '■' : '□'} Undecided only <Text bold>{r.findings.length - decided}</Text>
          </Text>
        </Button>
      </Box>
      {!locked && decided < r.findings.length && (
        <Box flexDirection="row" flexWrap="wrap" columnGap={1}>
          {r.findings.some(f => f.recommendation !== null && !triage[f.id]?.decision) && (
            <Button key="accept-all" label="Accept all recommendations" onPress={() => act.acceptRecommended()} />
          )}
          {r.findings.some(f => f.severity === 'minor' && !triage[f.id]?.decision) && (
            <Button key="defer-minor" label="Undecided minor → Later" onPress={() => act.deferMinor()} />
          )}
        </Box>
      )}

      {shown.length === 0 && (
        <Box flexDirection="row" flexWrap="wrap" columnGap={1}>
          {view.undecidedOnly && decided === r.findings.length ? (
            <Text color={ctx.theme.success}>
              {ICON.viewed} All {plural(r.findings.length, 'finding')} decided. Send below.
            </Text>
          ) : (
            <Text dimColor italic>
              No {view.severityFilter === 'all' ? '' : `${view.severityFilter} `}findings
              {view.undecidedOnly ? ' left undecided' : ''}.
            </Text>
          )}
          <Button key="show-all" plain label="Show all" onPress={() => act.showAllFindings()}>
            <Text color={ctx.theme.info}>Show all</Text>
          </Button>
        </Box>
      )}
      {shown.map((f, i) => (f.id === openId ? Card(ctx, f, i, shown.length, locked) : Row(ctx, f)))}

      {r.filtered.length > 0 && Filtered(ctx, locked)}

      {Section(ctx, 'Send')}
      {locked ? (
        <Text dimColor italic wrap="wrap">
          {ctx.isReadOnly
            ? 'An earlier review: read only.'
            : plan.phase === 'closed'
              ? 'Review closed: nothing to fix. Your decisions are saved.'
              : plan.isWaiting
                ? 'Decisions sent.'
                : 'Decisions sent. The fixes are drafted under Fixes.'}
        </Text>
      ) : (
        <Box flexDirection="column">
          <Text wrap="wrap">
            {(['fix', 'discuss', 'dismiss', 'later'] as const)
              .filter(d => byDecision(d) > 0)
              .map(d => `${byDecision(d)} ${DECISION_LABEL[d].toLowerCase()}`)
              .join(' · ') || 'Nothing decided yet.'}
            {decided < r.findings.length ? (
              <Text dimColor> · {r.findings.length - decided} undecided count as Later</Text>
            ) : (
              ''
            )}
          </Text>
          <Box flexDirection="row" columnGap={1}>
            <Button
              key="send-decisions"
              variant="primary"
              label={
                byDecision('discuss') > 0
                  ? `Send: discuss ${byDecision('discuss')} first`
                  : byDecision('fix') > 0
                    ? `Send: draft ${byDecision('fix')} fix${byDecision('fix') === 1 ? '' : 'es'}`
                    : 'Close the review (nothing to fix)'
              }
              onPress={() => act.sendDecisions()}
            />
          </Box>
        </Box>
      )}
      {Hints(ctx, [
        'click a finding to open it',
        'j/k next/previous',
        locked ? '' : 'drag over its code to point at lines',
      ])}
    </Box>
  )
}

/** A closed finding: one row to open it. */
function Row(ctx: Ctx, f: Finding) {
  const { Text } = ctx.ui
  const t = ctx.triage[f.id]
  return LinkRow(ctx, {
    key: `finding:${f.id}`,
    label: `${f.id} ${f.title}`,
    scope: `finding:${f.id}`,
    onPress: () => ctx.act.openFinding(f.id),
    lead: (
      <Text>
        {'  '}
        <Text color={severityColor(ctx, f.severity)} bold>
          {SEVERITY_LABEL[f.severity]}
        </Text>
        <Text dimColor> {f.id} </Text>
      </Text>
    ),
    link: f.title,
    rest: (
      <Text>
        <Text dimColor> · {where(f)}</Text>
        {t?.decision ? (
          <Text color={ctx.theme[DECISION_TONE[t.decision]]}>
            {'  '}
            {ICON.viewed} {DECISION_LABEL[t.decision]}
            {t.decision === 'fix' && t.choice ? `: ${t.choice}` : ''}
          </Text>
        ) : (
          ''
        )}
        {f.reply ? <Text color={ctx.theme.accent}> · replied</Text> : ''}
        {t?.text.trim() ? <Text color={ctx.theme.info}> · {ICON.note} comment</Text> : ''}
      </Text>
    ),
  })
}

/**
 * Your comment on a finding: a button to write one, the composer, or the comment you
 * saved with Edit and Remove. It goes to the agent with the decision.
 */
function Comment(ctx: Ctx, f: Finding, locked: boolean) {
  const { Box, Text, Button, Input } = ctx.ui
  const { act, view } = ctx
  const t = ctx.triage[f.id]
  const saved = t?.text.trim() ?? ''
  const isDiscuss = t?.decision === 'discuss'
  if (locked) {
    return saved ? (
      <Box marginTop={1}>
        <Text wrap="wrap">
          <Text color={ctx.theme.info}>{ICON.note} You said: </Text>
          {saved}
        </Text>
      </Box>
    ) : null
  }
  if (view.commentFor === f.id) {
    return (
      <Box flexDirection="column" borderStyle="round" borderColor={ctx.theme.accent} paddingX={1} marginTop={1}>
        <Text bold>{saved ? 'Edit your comment' : isDiscuss ? 'What do you want to discuss?' : 'Your comment'}</Text>
        <Input
          {...field(`comment-text:${f.id}`, view.commentText)}
          placeholder={
            isDiscuss
              ? `Your doubt, or what you want ${ctx.agent.name} to check (Enter saves)`
              : 'Context, or a different fix (Enter saves)'
          }
          onInput={(text: string) => act.setCommentText(text)}
          onSubmit={(text: string) => act.saveComment(text)}
        />
        <Box flexDirection="row" columnGap={1}>
          <Button key="comment-save" variant="primary" label="Save comment" onPress={() => act.saveComment()} />
          <Button key="comment-cancel" label="Cancel" onPress={() => act.cancelComment()} />
        </Box>
      </Box>
    )
  }
  if (saved) {
    return (
      <Box flexDirection="column" marginTop={1}>
        <Text wrap="wrap">
          <Text color={ctx.theme.info}>{ICON.note} Your comment: </Text>
          {saved}
        </Text>
        <Box flexDirection="row" columnGap={1}>
          <Button key={`comment-edit:${f.id}`} label="Edit" onPress={() => act.openComment(f.id)} />
          <Button key={`comment-remove:${f.id}`} label="Remove" onPress={() => act.removeComment(f.id)} />
        </Box>
      </Box>
    )
  }
  return (
    <Box marginTop={1}>
      <Button
        key={`comment:${f.id}`}
        variant={isDiscuss ? 'primary' : undefined}
        label={isDiscuss ? '+ What do you want to discuss?' : '+ Comment'}
        onPress={() => act.openComment(f.id)}
      />
    </Box>
  )
}

/** The open finding: its code, the case for it, and the decision. */
function Card(ctx: Ctx, f: Finding, index: number, total: number, locked: boolean) {
  const { Box, Text, Button, Markdown, LinePicker, DecisionPicker } = ctx.ui
  const { act } = ctx
  const t = ctx.triage[f.id]
  const color = severityColor(ctx, f.severity)
  const recommended = recommendedOption(f)
  const gutter = Math.max(2, ...f.excerpt.map(l => String(l.n).length))
  const isIn = (n: number) => f.line > 0 && n >= f.line && n <= Math.max(f.line, f.endLine)
  const rows: LineRow[] = f.excerpt.map(l => ({
    line: l.n,
    kind: 'code',
    text: l.text,
    no: String(l.n),
    mark: isIn(l.n) ? '▎' : ' ',
    markColor: isIn(l.n) ? color : '',
    tone: '',
    flag: '',
    flagColor: '',
  }))
  const lines: LinePickerProps = {
    // The card's border and padding take 4 columns.
    rows: wrapRows(rows, ctx.columns - 4 - gutter),
    gutter,
    language: null,
    path: f.path,
    sel: t?.quote ?? null,
    isReadOnly: locked,
  }
  const choices: DecisionPickerProps = {
    id: f.id,
    decision: t?.decision ?? null,
    choice: t?.choice ?? null,
    options: f.options.map(o => ({
      label: o.label,
      implication: o.implication ?? '',
      isRecommended: o.label === recommended,
    })),
    isReadOnly: locked,
  }

  return (
    <Box key={`card:${f.id}`} flexDirection="column" borderStyle="round" borderColor={color} paddingX={1} marginTop={1}>
      <Box flexDirection="row" justifyContent="space-between" columnGap={1}>
        <Text wrap="wrap">
          <Text color={color} bold>
            {SEVERITY_LABEL[f.severity]}
          </Text>
          <Text dimColor> {f.id} </Text>
          <Text bold>{f.title}</Text>
        </Text>
        <Text dimColor>
          {index + 1}/{total}
        </Text>
      </Box>
      <Text dimColor wrap="wrap">
        {where(f)}
        {f.category ? ` · ${f.category}` : ''}
        {f.confidence !== 'high' ? ` · ${f.confidence} confidence` : ''}
        {f.isQuickFix ? ' · quick fix' : ''}
        {f.isPromoted ? ' · promoted by you' : ''}
      </Text>

      {f.excerpt.length > 0 ? (
        <Box marginTop={1} flexDirection="column">
          <LinePicker key={`lines:finding:${f.id}`} {...lines} />
        </Box>
      ) : (
        <Text color={ctx.theme.warning} wrap="wrap">
          {ICON.risk} {f.isFileRead ? `Line ${f.line} is not in the file.` : `${f.path} could not be read.`}
        </Text>
      )}
      {t?.quote && (
        <Box flexDirection="row" columnGap={1}>
          <Text color={ctx.theme.info}>
            Pointing at line{t.quote.from === t.quote.to ? ` ${t.quote.from}` : `s ${t.quote.from}–${t.quote.to}`}: your
            comment goes with
            {t.quote.from === t.quote.to ? ' it' : ' them'}.
          </Text>
          {!locked && (
            <Button key={`unquote:${f.id}`} plain onPress={() => act.clearQuote(f.id)}>
              <Text dimColor>✕</Text>
            </Button>
          )}
        </Box>
      )}

      <Box marginTop={1} flexDirection="column">
        <Markdown key={`why:${f.id}`} text={f.explanation} />
        {f.scenario && (
          <Text wrap="wrap">
            <Text color={color}>What goes wrong: </Text>
            {f.scenario}
          </Text>
        )}
        {f.recommendation && !recommended && (
          <Text wrap="wrap">
            <Text color={ctx.theme.accent} bold>
              {ctx.agent.name} suggests:{' '}
            </Text>
            {f.recommendation}
          </Text>
        )}
      </Box>

      {f.reply && (
        <Box borderStyle="round" borderColor={ctx.theme.accent} paddingX={1} marginTop={1} flexDirection="column">
          <Text color={ctx.theme.accent} bold>
            {ctx.agent.name}'s answer
          </Text>
          <Markdown key={`reply:${f.id}`} text={f.reply} />
        </Box>
      )}

      <Box marginTop={1} flexDirection="column">
        <DecisionPicker key="choices" {...choices} />
      </Box>
      {Comment(ctx, f, locked)}
      <Box flexDirection="row" columnGap={1} marginTop={1}>
        <Button
          key="finding-prev"
          hotkey="k"
          label="◀ Previous"
          dimColor={index === 0}
          onPress={() => act.moveFinding(-1)}
        />
        {/* On a decided finding kept only because you were on it, Next goes on to the undecided ones. */}
        {ctx.view.undecidedOnly && t?.decision ? (
          <Button
            key="finding-next"
            hotkey="j"
            variant={total > 1 ? 'primary' : undefined}
            dimColor={total === 1}
            label={total > 1 ? 'Next undecided ▶' : 'All decided'}
            onPress={() => act.moveFinding(1)}
          />
        ) : (
          <Button
            key="finding-next"
            hotkey="j"
            variant={index < total - 1 ? 'primary' : undefined}
            dimColor={index === total - 1}
            label="Next ▶"
            onPress={() => act.moveFinding(1)}
          />
        )}
      </Box>
    </Box>
  )
}

/** What the agent left out, folded; each can be promoted into the findings. */
function Filtered(ctx: Ctx, locked: boolean) {
  const { Box, Text, Button } = ctx.ui
  const r = ctx.plan.review!
  const isOpen = ctx.view.showFiltered
  const bySeverity = (['critical', 'important', 'minor'] as const)
    .map(s => [s, r.filtered.filter(x => x.severity === s).length] as const)
    .filter(([, n]) => n > 0)
    .map(([s, n]) => `${n} ${s}`)
    .join(', ')
  return (
    <Box flexDirection="column">
      {Section(ctx, 'Filtered out', `${r.filtered.length}`)}
      <Button key="filtered-toggle" plain onPress={() => ctx.act.toggleFiltered()}>
        <Text color={ctx.theme.info}>
          {isOpen ? '▾' : '▸'} {isOpen ? 'Hide' : 'Show'} what {ctx.agent.name} left out ({bySeverity})
        </Text>
      </Button>
      {isOpen &&
        r.filtered.map(x => (
          <Box flexDirection="row" columnGap={1}>
            <Box flexGrow={1} flexShrink={1}>
              <Text wrap="wrap">
                <Text color={severityColor(ctx, x.severity)}>{SEVERITY_LABEL[x.severity]}</Text>
                <Text dimColor> {x.id} </Text>
                {x.title}
                {x.path ? <Text dimColor> · {where(x)}</Text> : ''}
                <Text dimColor italic>
                  {' '}
                  — {x.reason}
                </Text>
              </Text>
            </Box>
            {!locked && <Button key={`promote:${x.id}`} label="Promote" onPress={() => ctx.act.promote(x.id)} />}
          </Box>
        ))}
    </Box>
  )
}
