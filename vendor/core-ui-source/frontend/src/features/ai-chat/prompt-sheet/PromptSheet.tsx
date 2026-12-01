import { ExpandableChatError } from "../components/ExpandableChatError";
import { useState, type ReactNode } from 'react';
import { ApprovalRequestContent } from '../staging/ApprovalRequestContent';
import { EditEntryProposal } from '../staging/EditEntryProposal';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';

import { Button } from '../../../components/ui';
import JsonViewer from '../../../components/ui/JsonViewer';
import { IconButton, Input, Text } from '../../../ui';
import { useCallReview } from "../voiceReviewPresentation";
import { usePromptQueue } from './usePromptQueue';
import type { PromptQuestionItem, PromptStagedWriteItem } from './types';

/** The queue owns the proposal. Its presentation lives in the conversation. */
export function PromptSheetHost({
  children,
}: {
  children: (state: {
    composerLocked: boolean;
    canReplyInChat: boolean;
    reviewedProposalId?: string;
    replyToReview: ReturnType<typeof usePromptQueue>["replyToReview"];
    sheet: ReactNode;
  }) => ReactNode;
}) {
  const sheet = usePromptQueue();
  const voice = useCallReview();
  const item = sheet.current;
  const canDecide = sheet.open && item?.kind === 'staged_write' && item.status === 'pending'
    && (!item.staged_state || item.staged_state === 'pending') && !item.last_error
    && sheet.items.filter(candidate => candidate.status === 'pending').length === 1;
  const inCall = !!voice && voice.threadId === sheet.threadId;
  const node = sheet.open && item && (item.kind === 'staged_write' ? (
    <InlineReview key={JSON.stringify([sheet.threadId, item.token, inCall])}
      sheet={sheet} item={item} canDecide={canDecide} />
  ) : <PromptSheetView sheet={sheet} />);
  return (
    <>
      {children({
        composerLocked: sheet.open,
        replyToReview: sheet.replyToReview,
        reviewedProposalId: canDecide ? item.token : undefined,
        canReplyInChat: sheet.open && sheet.current?.kind === 'staged_write',
        sheet: node,
      })}
    </>
  );
}

function InlineReview({ sheet, item, canDecide }: {
  sheet: ReturnType<typeof usePromptQueue>;
  item: PromptStagedWriteItem;
  canDecide: boolean;
}) {
  const [showDetails, setExpanded] = useState(false);
  const expanded = showDetails || sheet.strongReviewToken === item.token;
  const diff = item.diff_machine;
  return <section aria-label="Proposed change" className="space-y-2 border-l-2 border-[var(--brand-accent)] pl-4">
    {!expanded && <ApprovalRequestContent staged={{
      kind: item.write_kind ?? '', summary: item.summary ?? '',
      diff_human: '', diff_machine: diff && typeof diff === 'object' && !Array.isArray(diff)
        ? diff as Record<string, unknown> : {},
    }} />}
    <div className="space-y-1">
      <Text as="p" variant="body" weight="medium" role="status">
        {item.last_error || sheet.error ? 'This change needs attention.' : canDecide
          ? 'Would you like to proceed with this change?'
          : 'View details to check the status and available actions.'}
      </Text>
      {canDecide && <Text as="p" variant="body-sm" tone="muted">You can say yes, suggest a change, ask a question, or say no or not yet.</Text>}
      <button type="button" className="underline underline-offset-2" aria-expanded={expanded}
        onClick={() => { if (sheet.strongReviewToken === item.token) sheet.cancelStrongReview(); setExpanded(!expanded); }}><Text variant="body-sm" tone="muted">{expanded ? 'Hide details' : 'View details'}</Text></button>
    </div>
    {expanded && <PromptSheetView sheet={sheet} />}
  </section>;
}

function PromptSheetView({
  sheet,
}: {
  sheet: ReturnType<typeof usePromptQueue>;
}) {
  if (!sheet.current) return null;

  return (
    <div
      role="region"
      aria-label={sheet.current.kind === 'question' ? 'Agent prompts' : 'Approve a change'}
      data-prompt-sheet="open"
      className="w-full"
    >
      <div className="space-y-2">
        {sheet.page.total > 1 || sheet.current.kind === 'question' || sheet.current.status !== 'pending' ? <div className="mb-3 flex items-center justify-between gap-2">
        <Text variant="label" tone="muted">
          {sheet.page.total > 1
            ? `Prompt ${sheet.page.index + 1} of ${sheet.page.total}`
            : sheet.current.kind === 'question'
              ? 'Question'
              : 'Your approval is needed'}
          {sheet.current.status !== 'pending'
            ? ` · ${sheet.current.status}`
            : ''}
        </Text>
        {sheet.page.total > 1 ? (
          <div className="flex items-center gap-0.5">
            <IconButton
              label="Previous prompt"
              disabled={!sheet.page.canPrev}
              onClick={sheet.page.prev}
            >
              <ChevronLeft size={14} aria-hidden />
            </IconButton>
            <IconButton
              label="Next prompt"
              disabled={!sheet.page.canNext}
              onClick={sheet.page.next}
            >
              <ChevronRight size={14} aria-hidden />
            </IconButton>
          </div>
        ) : null}
      </div> : null}

      {/* keyed by item id: without it React reuses the page component across
          Prev/Next, so a selection made for one prompt stayed picked — and
          submittable — on the next one. */}
      {sheet.current.kind === 'question' ? (
        <QuestionPage
          key={sheet.current.id}
          item={sheet.current}
          busy={sheet.busy}
          onAnswer={sheet.answerQuestion}
          onSkip={sheet.skipQuestion}
        />
      ) : (
        <WritePage
          key={sheet.current.id}
          item={sheet.current}
          busy={sheet.busy}
          onApprove={() => sheet.approveWrite()}
          strongReview={sheet.strongReviewToken === sheet.current.token}
          onConfirmImpact={() => sheet.approveWrite(sheet.current?.kind === 'staged_write' ? sheet.current.token : undefined)}
          onCancelImpact={sheet.cancelStrongReview}
          onReject={sheet.rejectWrite}
          onRevised={() => void sheet.refresh()}
          error={sheet.error}
        />
      )}

      {sheet.error && sheet.current.kind === 'question' ? (
        <ExpandableChatError summary={<Text as="span" variant="body-sm" tone="danger">{sheet.error}</Text>} className="mt-2">
          <Text as="p" variant="body-sm" tone="danger">{sheet.error}</Text>
        </ExpandableChatError>
      ) : null}

      {sheet.page.total > 1 || sheet.current.kind === 'question' ? <div className="mt-3 flex items-center justify-between border-t border-[var(--border-subtle)] pt-2.5">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={sheet.busy}
          onClick={() => void sheet.cancelAll()}
        >
          <X size={12} className="mr-1" />
          Cancel all
        </Button>
      </div> : null}
    </div>
    </div>
  );
}

function QuestionPage({
  item,
  busy,
  onAnswer,
  onSkip,
}: {
  item: PromptQuestionItem;
  busy: boolean;
  onAnswer: (choices: string[], freeText?: string) => Promise<void>;
  onSkip: () => Promise<void>;
}) {
  const [picked, setPicked] = useState<string[]>([]);
  const [other, setOther] = useState('');
  const multi = Boolean(item.multi_select);
  const pending = item.status === 'pending';

  const toggle = (label: string) => {
    if (!pending || busy) return;
    if (!multi) {
      void onAnswer([label]);
      return;
    }
    setPicked((prev) =>
      prev.includes(label) ? prev.filter((x) => x !== label) : [...prev, label],
    );
  };

  return (
    <div>
      <Text
        as="p"
        variant="meta"
        tone="muted"
        className="mb-1 uppercase tracking-wide"
      >
        {item.header || 'Question'}
      </Text>
      <Text as="p" variant="body" weight="medium" className="mb-2">
        {item.question}
      </Text>
      <div className="flex flex-col gap-1.5">
        {item.options.map((opt) => {
          const selected = picked.includes(opt.label);
          return (
            <button
              key={opt.label}
              type="button"
              disabled={!pending || busy}
              onClick={() => toggle(opt.label)}
              className={`
                rounded-[var(--radius-input)] border px-3 py-2 text-left
                transition disabled:opacity-50
                ${
                  selected
                    ? 'border-[var(--accent)]'
                    : 'border-[var(--border-subtle)]'
                }
              `}
            >
              <Text as="div" variant="body-sm" weight="medium">
                {opt.label}
              </Text>
              {opt.description ? (
                <Text as="div" variant="meta" tone="muted">
                  {opt.description}
                </Text>
              ) : null}
            </button>
          );
        })}
      </div>
      {pending ? (
        <div className="mt-2 flex gap-2">
          <Input
            value={other}
            onChange={(e) => setOther(e.target.value)}
            placeholder="Other…"
            disabled={busy}
            size="sm"
            className="min-w-0 flex-1"
          />
          <Button
            type="button"
            size="sm"
            disabled={busy || (!other.trim() && !(multi && picked.length))}
            onClick={() =>
              void onAnswer(multi ? picked : [], other.trim() || undefined)
            }
          >
            {multi ? `Send${picked.length ? ` ${picked.length}` : ''}` : 'Send'}
          </Button>
        </div>
      ) : null}
      {pending ? (
        <div className="mt-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={busy}
            onClick={() => void onSkip()}
          >
            Skip
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function WritePage({
  item,
  busy,
  onApprove,
  onReject,
  onRevised,
  strongReview, onConfirmImpact, onCancelImpact,
  error,
}: {
  item: PromptStagedWriteItem;
  busy: boolean;
  onApprove: () => Promise<void>;
  onReject: () => Promise<void>;
  onRevised: () => void;
  strongReview: boolean;
  onConfirmImpact: () => Promise<void>;
  onCancelImpact: () => void;
  error: string | null;
}) {
  const terminal = ['consumed', 'expired', 'revoked'].includes(item.staged_state ?? '');
  const pending = item.status === 'pending' && !terminal;
  const heading = item.staged_state === 'consumed'
    ? 'This change was applied'
    : item.staged_state === 'expired'
      ? 'This proposal expired'
      : item.staged_state === 'revoked' || item.status === 'rejected' || item.status === 'cancelled'
        ? 'This change was cancelled'
        : busy ? 'Applying this change…'
          : item.last_error ? 'This change needs attention'
            : item.staged_state === 'blessed' ? 'Your change is being applied' : 'Allow this change?';
  const errorCode = item.last_error?.error_code;
  const staleProposal = errorCode === 'record_revision_conflict' || errorCode === 'schema_revision_conflict';
  const unmetGoal = errorCode === 'goal_criteria_unmet';
  const needsGoalReview = errorCode === 'goal_closure_required';
  const needsFreshProposal = staleProposal || unmetGoal || needsGoalReview;
  const failureSummary = unmetGoal
    ? 'The goal stayed open. Review the published criteria and supporting Entries before requesting a new closure.'
    : needsGoalReview
      ? 'Complete this goal through a reviewed closure with supporting evidence.'
      : staleProposal
        ? 'This proposal is out of date. Ask Integral to review the current record and propose the change again.'
        : "Your approval was saved, but this change couldn't be finished.";
  const machine = item.diff_machine;
  const operation = machine && typeof machine === 'object' && !Array.isArray(machine)
    ? { kind: item.write_kind ?? '', summary: item.summary ?? '', diff_machine: machine as Record<string, unknown> }
    : null;

  return (
    <div>
      {!item.last_error && !error && <Text
        as="p"
        variant="heading-sm"
        weight="medium"
        className="mb-3"
      >
        {heading}
      </Text>}
      {/* One failure surface owns both the immediate response and durable card.
          Keep distinct diagnostics in disclosure instead of another error banner. */}
      {(item.last_error || error) && (
        <div role="alert" className="mb-2">
          <ExpandableChatError summary={<Text as="span" variant="meta" tone="danger">{item.last_error ? failureSummary : error}</Text>}>
            <Text as="p" variant="meta" tone="danger">
              {item.last_error?.message || error || 'The change could not be applied.'}
              {item.completed_operations ? ` ${item.completed_operations} changes were already saved.${needsFreshProposal ? '' : " Trying again continues with what's left."}` : ''}
            </Text>
            {error && item.last_error && error !== item.last_error.message && (
              <Text as="p" variant="meta" tone="danger">{error}</Text>
            )}
          </ExpandableChatError>
        </div>
      )}
      <div className="mb-4 max-h-[min(50vh,28rem)] overflow-auto overscroll-contain pr-1">
        <ApprovalRequestContent staged={{
          kind: item.write_kind ?? '', summary: item.summary ?? '',
          diff_human: typeof item.diff_human === 'string' ? item.diff_human : '',
          diff_machine: operation?.diff_machine ?? {},
        }} />
        {operation ? <details className="mt-3">
          <summary className="cursor-pointer"><Text variant="meta" tone="subtle" as="span">Technical details</Text></summary>
          <div className="mt-2"><JsonViewer data={operation.diff_machine} defaultExpandDepth={2} maxHeight="40vh" /></div>
        </details> : null}
      </div>
      {pending && strongReview && <div aria-label="Confirm high-impact change" role="group" className="space-y-2">
        <Text as="p" variant="body" weight="medium">Confirm this high-impact change?</Text>
        <Text as="p" variant="body-sm">Review the affected records, access or structure above before confirming {item.summary || 'this change'}.</Text>
        <Button type="button" disabled={busy} onClick={() => void onConfirmImpact()}>Confirm this exact change</Button>
        <Button type="button" variant="ghost" disabled={busy} onClick={onCancelImpact}>Go back</Button>
      </div>}
      {pending && !strongReview ? (
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[var(--border-subtle)] pt-3">
          {item.staged_state !== 'blessed' && (item.can_edit_entries ?? ['create_entry', 'update_entry', 'file_content'].includes(item.write_kind || '')) ? <EditEntryProposal inline token={item.token} disabled={busy} onRevised={onRevised} /> : null}
          {!needsFreshProposal && <Button
            type="button"
            size="sm"
            disabled={busy}
            onClick={() => void onApprove()}
          >
            {busy ? 'Applying…' : item.staged_state === 'blessed' ? item.last_error ? 'Retry application' : 'Finish applying' : 'Approve'}
          </Button>}
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => void onReject()}
          >
            Reject
          </Button>
        </div>
      ) : null}
    </div>
  );
}
