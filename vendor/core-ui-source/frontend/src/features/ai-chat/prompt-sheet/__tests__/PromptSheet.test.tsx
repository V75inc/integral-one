import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { presentCallReview, clearCallReview } from "../../voiceReviewPresentation";
import { PromptSheetHost } from '../PromptSheet';
import { usePromptQueue } from '../usePromptQueue';
import type { PromptStagedWriteItem } from '../types';
import { ToastProvider } from '../../../../context/ToastContext';

vi.mock('../usePromptQueue', () => ({
  usePromptQueue: vi.fn(),
}));
vi.mock('../../../../components/entries/relations/RelationValue', () => ({
  RelationValue: ({ value }: { value: string }) => <a href={`/entries/${value}`}>Selected record</a>,
}));

const approveWrite = vi.fn(async () => undefined);

function renderPendingWrite(failed = false, extra: Partial<PromptStagedWriteItem> = {}, busy = false, error: string | null = null, openDetails = true, strongReviewToken?: string) {
  vi.mocked(usePromptQueue).mockReturnValue({
    threadId: "thread-1",
    open: true,
    items: [{ id: "write-1", kind: "staged_write", status: "pending", token: "token-1" }],
    current: {
      id: 'write-1',
      kind: 'staged_write',
      status: 'pending',
      token: 'token-1',
      write_kind: 'create_entry',
      summary: 'Create entry “Sample Widget”',
      ...(failed ? {staged_state: 'blessed', last_error: {message: 'Validation failed'}, completed_operations: 2} : {}),
      ...extra,
    },
    page: {
      total: 1,
      index: 0,
      canPrev: false,
      canNext: false,
      prev: vi.fn(),
      next: vi.fn(),
    },
    busy,
    error,
    strongReviewToken,
    cancelStrongReview: vi.fn(),
    approveWrite,
    rejectWrite: vi.fn(async () => undefined),
    cancelAll: vi.fn(async () => undefined),
  } as never);

  render(
    <ToastProvider><PromptSheetHost>
      {({ sheet }) => <>{sheet}</>}
    </PromptSheetHost></ToastProvider>,
  );
  if (openDetails) fireEvent.click(screen.getByRole("button", { name: "View details" }));
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('PromptSheet staged-write approval', () => {
  it('offers one-shot approval without a standing auto-allow control', () => {
    renderPendingWrite();

    expect(screen.getByRole('button', { name: 'Approve' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Reject' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Auto-allow kind' })).toBeNull();
  });

  it('routes approval through the one-shot decision callback', () => {
    renderPendingWrite();
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));

    expect(approveWrite).toHaveBeenCalledOnce();
  });

  it('does not flash a failure message while an approved change is applying', () => {
    renderPendingWrite(false, {staged_state:'blessed'}, true);
    expect(screen.getByText('Applying this change…')).toBeVisible();
    expect(screen.getByRole('button', {name:'Applying…'})).toBeDisabled();
    expect(screen.queryByText('This change needs attention')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', {name:'Retry application'})).not.toBeInTheDocument();
  });

  it('reviews the literal batch inputs in the active chat approval sheet', () => {
    const child = (entry: string, value: number) => ({ kind: 'call_workspace_tool', summary: 'Apply selected change',
      diff_machine: { op: 'call_workspace_tool', input: { entry_id: entry, value } },
    });
    renderPendingWrite(false, { write_kind: 'batch', diff_human: 'Narrated value 999',
      diff_machine: { operations: [child('n.Entry.first', 12), child('n.Entry.second', 27)] },
    });
    expect(screen.getByText('12')).toBeVisible();
    expect(screen.getByText('27')).toBeVisible();
    expect(screen.getAllByRole('link', { name: 'Selected record' })).toHaveLength(2);
    expect(approveWrite).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    expect(approveWrite).toHaveBeenCalledOnce();
  });

  it('ignores malformed command inputs without blocking the approval controls', () => {
    renderPendingWrite(false, { write_kind: 'batch', diff_machine: [] });
    expect(screen.queryByText('Review change details')).toBeNull();
    expect(screen.getByRole('button', { name: 'Approve' })).toBeEnabled();
  });
});

it('retains execution failure and partial progress in the review card', () => {
  renderPendingWrite(true);
  const summary = screen.getByRole('button', { name: "Your approval was saved, but this change couldn't be finished." });
  expect(summary).toHaveAttribute('aria-expanded', 'false');
  expect(screen.queryByText(/Validation failed/)).not.toBeInTheDocument();
  fireEvent.click(summary);
  expect(summary).toHaveAttribute('aria-expanded', 'true');
  expect(screen.getByRole('alert')).toHaveTextContent('Validation failed');
  expect(screen.getByRole('alert')).toHaveTextContent("2 changes were already saved. Trying again continues with what's left.");
  expect(screen.getByRole('button', { name: 'Retry application' })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
});

it.each(['record_revision_conflict', 'schema_revision_conflict'])(
  'asks for a fresh proposal after %s',
  (error_code) => {
    renderPendingWrite(true, { last_error: { error_code, message: 'Entry changed' } });
    const guidance = screen.getByRole('button', {
      name: 'This proposal is out of date. Ask Integral to review the current record and propose the change again.',
    });
    fireEvent.click(guidance);
    expect(screen.getByRole('alert')).toHaveTextContent('2 changes were already saved.');
    expect(screen.getByRole('alert')).not.toHaveTextContent('Trying again');
    expect(screen.queryByRole('button', { name: 'Retry application' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Reject' })).toBeEnabled();
  },
);

it.each([
  ['goal_criteria_unmet', 'The goal stayed open. Review the published criteria and supporting Entries before requesting a new closure.'],
  ['goal_closure_required', 'Complete this goal through a reviewed closure with supporting evidence.'],
])('explains how to recover from %s without offering the same approval', (error_code, message) => {
  renderPendingWrite(true, { last_error: { error_code } });
  expect(screen.getByRole('button', { name: message })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Retry application' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Reject' })).toBeEnabled();
});


it.each([
  ['consumed', 'This change was applied'],
  ['expired', 'This proposal expired'],
  ['revoked', 'This change was cancelled'],
])('shows authoritative terminal state %s without allowing another write', (staged_state, heading) => {
  renderPendingWrite(false, { staged_state });
  expect(screen.getByText(heading)).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Reject' })).toBeNull();
  expect(screen.queryByText('Allow this change?')).toBeNull();
});


it('shows one failure surface when the refreshed card and local execution both fail', () => {
  renderPendingWrite(true, {}, false, 'The change was approved but the write was refused.');
  expect(screen.getAllByRole('alert')).toHaveLength(1);
  expect(screen.queryByText('This change needs attention')).toBeNull();
  expect(screen.queryByText('The change was approved but the write was refused.')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: "Your approval was saved, but this change couldn't be finished." }));
  expect(screen.getByRole('alert')).toHaveTextContent('Validation failed');
});

it('keeps a local failure visible before a durable failure arrives', () => {
  renderPendingWrite(false, {}, false, 'Approval failed.');
  expect(screen.getAllByRole('alert')).toHaveLength(1);
  expect(screen.getByRole('alert')).toHaveTextContent('Approval failed.');
  expect(screen.queryByText('Allow this change?')).toBeNull();
});

it("keeps approval inline before, during and after calls and opens details only on request", () => {
  const owner = Symbol();
  renderPendingWrite(false, {}, false, null, false);
  const toggle = () => fireEvent.click(screen.getByRole("button", { name: "View details" }));
  const collapsed = () => {
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("button", {name: "Approve"})).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent("Would you like to proceed with this change?");
  };
  try {
    collapsed();
    toggle();
    expect(screen.getByRole("button", {name: "Approve"})).toBeVisible();
    act(() => presentCallReview(owner, "thread-1", "token-1", true));
    collapsed();
    toggle();
    fireEvent.click(screen.getByRole("button", {name: "Hide details"}));
    collapsed();
    act(() => clearCallReview(owner));
    collapsed();
    expect(approveWrite).not.toHaveBeenCalled();
  } finally {
    act(() => clearCallReview(owner));
  }
});

it('renders required additional confirmation within the same proposal', () => {
  renderPendingWrite(false, {}, false, null, false, 'token-1');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.getByRole('group', {name: 'Confirm high-impact change'})).toBeVisible();
  expect(approveWrite).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', {name: 'Confirm this exact change'}));
  expect(approveWrite).toHaveBeenCalledWith('token-1');
});
