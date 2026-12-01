import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { requestOpenCompanionChat } from '../../chatHandoff';
import { AuiTaggableComposer } from '../AuiTaggableComposer';
import { ComposerSendWithRefs } from '../ComposerSendWithRefs';
import { CHAT_MESSAGE_LENGTH_HINT } from '../../messageLength';

const state = vi.hoisted(() => ({
  thread: null as string | null,
  ready: false,
  running: false,
  workspaceId: 'ws-1',
  principalId: 'u-1',
  text: '',
  setText: vi.fn(),
  send: vi.fn(),
}));
const composer = { setText: state.setText, send: state.send, getState: () => ({ text: state.text }) };
const aui = { composer: () => composer };
const speech = vi.hoisted(() => ({
  enabled: false,
  stop: vi.fn(),
  registerSubmit: vi.fn(),
  registerTextarea: vi.fn(),
}));
vi.mock('@assistant-ui/react', () => ({
  useAui: () => aui,
  useAuiState: (selector: (s: { composer: { text: string; canSend: boolean } }) => unknown) =>
    selector({ composer: { text: state.text, canSend: Boolean(state.text.trim()) } }),
}));
vi.mock('../../AIChatSurface', () => ({
  useChatActivity: () => ({ activeThreadId: state.thread, composerReady: state.ready, isRunning: state.running }),
}));
vi.mock('../../../../context/AuthContext', () => ({ useAuthOptional: () => ({ user: { id: state.principalId } }) }));
vi.mock('../../../../context/ScopeContext', () => ({ useScope: () => ({ scope: { workspaceId: state.workspaceId } }) }));
vi.mock('../../../../context/ChatEntityRefsContext', () => ({
  useChatEntityRefsOptional: () => null,
}));
vi.mock('../../../speech/ComposerDictationContext', () => ({
  useComposerDictationActions: () => speech.enabled ? {
    ...speech,
    isListening: () => true,
  } : null,
}));
vi.mock('../../../../components/chat/TaggableComposer', () => ({
  TaggableComposer: ({ value, onChange, onSubmit, ...props }: {
    value: string; onChange: (value: string) => void; onSubmit?: () => void;
    'aria-invalid'?: boolean; 'aria-describedby'?: string;
  }) =>
    <textarea aria-label="Message input" aria-invalid={props['aria-invalid']} aria-describedby={props['aria-describedby']}
      value={value} onChange={event => onChange(event.target.value)}
      onKeyDown={event => { if (event.key === 'Enter') onSubmit?.(); }} />,
}));

beforeEach(() => {
  vi.useFakeTimers();
  sessionStorage.clear();
  state.thread = null;
  state.ready = false;
  state.running = false;
  state.workspaceId = 'ws-1';
  state.principalId = 'u-1';
  state.text = '';
  speech.enabled = false;
  vi.clearAllMocks();
});
afterEach(() => vi.useRealTimers());

describe('contextual composer draft handoff', () => {
  it('submits the visible review reply when an earlier turn clears the runtime composer', async () => {
    state.ready = true;
    state.thread = 'thread';
    const reply = vi.fn().mockResolvedValue({ handled: true, message: 'Rejected.' });
    render(<AuiTaggableComposer reviewedProposalId="current" onReviewReply={reply} />);
    const input = screen.getByLabelText('Message input');
    fireEvent.change(input, { target: { value: 'No' } });
    state.text = '';
    await act(async () => { fireEvent.keyDown(input, { key: 'Enter' }); });
    expect(reply).toHaveBeenCalledWith('current', 'No');
    expect(state.send).not.toHaveBeenCalled();
  });

  it('keeps a pre-existing draft out of the normal message and decision paths', async () => {
    state.ready = true;
    state.thread = 'thread';
    state.text = 'Not yet';
    const reply = vi.fn();
    const view = render(<AuiTaggableComposer onReviewReply={reply} />);
    view.rerender(<AuiTaggableComposer reviewedProposalId="new" onReviewReply={reply} />);
    await act(async () => fireEvent.keyDown(screen.getByLabelText('Message input'), { key: 'Enter' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Clear it and type your reply');
    expect(state.send).not.toHaveBeenCalled();
    expect(reply).not.toHaveBeenCalled();
  });

  it('submits a direct reply for the proposal displayed when the draft began', async () => {
    state.ready = true;
    state.thread = 'thread';
    const reply = vi.fn().mockResolvedValue({ handled: true, message: 'The proposal was approved and applied.' });
    const view = render(<AuiTaggableComposer reviewedProposalId="first" onReviewReply={reply} />);
    const input = screen.getByLabelText('Message input');
    fireEvent.change(input, { target: { value: 'Y' } });
    state.text = 'Y';
    view.rerender(<AuiTaggableComposer reviewedProposalId="second" onReviewReply={reply} />);
    fireEvent.change(input, { target: { value: 'Yes' } });
    state.text = 'Yes';
    await act(async () => { fireEvent.keyDown(input, { key: 'Enter' }); });
    expect(reply).toHaveBeenCalledWith('first', 'Yes');
    expect(state.send).not.toHaveBeenCalled();
    expect(screen.queryByText('The proposal was approved and applied.')).not.toBeInTheDocument();
    expect(state.setText).toHaveBeenLastCalledWith('');
  });

  it('shows actionable feedback when the review decision cannot be verified', async () => {
    state.thread = 'thread';
    const message = 'I could not verify the decision. Check the proposal’s current status.';
    const reply = vi.fn().mockResolvedValue({ handled: true, message, error_code: 'decision_unverified' });
    render(<AuiTaggableComposer reviewedProposalId="current" onReviewReply={reply} />);
    const input = screen.getByLabelText('Message input');
    fireEvent.change(input, { target: { value: 'Yes' } });
    await act(async () => { fireEvent.keyDown(input, { key: 'Enter' }); });
    expect(screen.getByRole('alert')).toHaveTextContent(message);
    expect(state.send).not.toHaveBeenCalled();
  });

  it('checks the final dictated text before sending', async () => {
    state.ready = true;
    state.text = 'A short draft';
    speech.enabled = true;
    speech.stop.mockImplementationOnce(async () => { state.text = 'x'.repeat(8001); });
    const view = render(<AuiTaggableComposer />);
    act(() => vi.runOnlyPendingTimers());
    await act(async () => { fireEvent.keyDown(screen.getByLabelText('Message input'), { key: 'Enter' }); });
    expect(speech.stop).toHaveBeenCalledWith('submit');
    expect(state.send).not.toHaveBeenCalled();
    view.rerender(<AuiTaggableComposer />);
    expect(screen.getByLabelText('Message input')).toHaveValue('x'.repeat(8001));
    expect(screen.getByRole('alert')).toHaveTextContent(CHAT_MESSAGE_LENGTH_HINT);
  });

  it.each([true, false])('preserves an oversized draft and blocks keyboard and button submission (handoff=%s)', acceptHandoff => {
    state.ready = true;
    state.text = 'x'.repeat(8001);
    const view = render(<><AuiTaggableComposer acceptHandoff={acceptHandoff} /><ComposerSendWithRefs /></>);
    act(() => vi.runOnlyPendingTimers());
    const input = screen.getByLabelText('Message input');
    expect(input).toHaveValue(state.text);
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription(CHAT_MESSAGE_LENGTH_HINT);
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
    expect(state.send).not.toHaveBeenCalled();
    expect(input).toHaveValue('x'.repeat(8001));

    // Python's max_length counts code points. An allowed emoji draft must not
    // be rejected because JavaScript represents it as twice as many units.
    state.text = '😀'.repeat(8000);
    view.rerender(<><AuiTaggableComposer acceptHandoff={acceptHandoff} /><ComposerSendWithRefs /></>);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send message' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
    expect(state.send).toHaveBeenCalledTimes(1);
  });

  it('keeps an oversized deferred submission available for editing without sending', () => {
    state.ready = true;
    const draft = 'x'.repeat(8001);
    requestOpenCompanionChat({ draftText: draft, submit: true, workspaceId: 'ws-1', principalId: 'u-1' });
    render(<AuiTaggableComposer />);
    act(() => vi.runOnlyPendingTimers());
    expect(state.send).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Message input')).toHaveValue(draft);
    expect(screen.getByRole('alert')).toHaveTextContent(CHAT_MESSAGE_LENGTH_HINT);
  });

  it('preserves a model-review draft through reload and inserts it without sending', () => {
    const draft = 'Review the open Bug Board view and its existing model. Show the diff. Do not publish until I approve.';
    requestOpenCompanionChat({ draftText: draft });
    const firstMount = render(<AuiTaggableComposer />);
    act(() => vi.advanceTimersByTime(5000));
    expect(state.setText).not.toHaveBeenCalled();
    firstMount.unmount();

    state.thread = 'restored-thread';
    state.ready = true;
    render(<AuiTaggableComposer />);
    act(() => vi.runOnlyPendingTimers());
    expect(screen.getByLabelText('Message input')).toHaveValue(draft);
    expect(state.send).not.toHaveBeenCalled();
  });

  it('retains the draft while selection takes longer than one second, then applies after reset', () => {
    requestOpenCompanionChat({ draftText: 'Help me explore my idea.' });
    const view = render(<AuiTaggableComposer />);
    act(() => vi.advanceTimersByTime(5000));
    expect(state.setText).not.toHaveBeenCalled();
    state.thread = 'restored-thread';
    state.ready = true;
    view.rerender(<AuiTaggableComposer />);
    expect(state.setText).toHaveBeenLastCalledWith('');
    act(() => vi.runOnlyPendingTimers());
    expect(screen.getByLabelText('Message input')).toHaveValue('Help me explore my idea.');
    expect(state.setText).toHaveBeenLastCalledWith('Help me explore my idea.');
    expect(state.send).not.toHaveBeenCalled();
  });

  it('reschedules an open-event draft across a thread change and consumes it only once', () => {
    state.ready = true;
    const view = render(<AuiTaggableComposer />);
    act(() => vi.runOnlyPendingTimers());
    act(() => requestOpenCompanionChat({ draftText: 'Find an idea with me.' }));
    state.thread = 'selected-thread';
    view.rerender(<AuiTaggableComposer />);
    act(() => vi.runOnlyPendingTimers());
    expect(screen.getByLabelText('Message input')).toHaveValue('Find an idea with me.');
    fireEvent.change(screen.getByLabelText('Message input'), { target: { value: 'My revised idea' } });
    act(() => requestOpenCompanionChat());
    act(() => vi.runOnlyPendingTimers());
    expect(screen.getByLabelText('Message input')).toHaveValue('My revised idea');
    state.thread = 'another-thread';
    view.rerender(<AuiTaggableComposer />);
    act(() => vi.runOnlyPendingTimers());
    expect(screen.getByLabelText('Message input')).toHaveValue('');
    expect(state.send).not.toHaveBeenCalled();
  });
  it('sends a Home submission once after thread selection is ready', () => {
    requestOpenCompanionChat({ draftText: 'Find my recent records.', submit: true, workspaceId: 'ws-1', principalId: 'u-1' });
    const view = render(<AuiTaggableComposer />);
    act(() => vi.advanceTimersByTime(5000));
    expect(state.send).not.toHaveBeenCalled();
    state.thread = 'restored-thread';
    state.ready = true;
    view.rerender(<AuiTaggableComposer />);
    act(() => vi.runOnlyPendingTimers());
    expect(state.setText).toHaveBeenLastCalledWith('Find my recent records.');
    expect(screen.getByLabelText('Message input')).toHaveValue('');
    expect(state.send).toHaveBeenCalledTimes(1);
    act(() => requestOpenCompanionChat());
    act(() => vi.runOnlyPendingTimers());
    state.thread = 'another-thread';
    view.rerender(<AuiTaggableComposer />);
    act(() => vi.runOnlyPendingTimers());
    expect(state.send).toHaveBeenCalledTimes(1);
  });
  it('waits for a running turn to finish before sending the Home submission', () => {
    state.ready = true;
    state.running = true;
    requestOpenCompanionChat({ draftText: 'Follow up.', submit: true, workspaceId: 'ws-1', principalId: 'u-1' });
    const view = render(<AuiTaggableComposer />);
    act(() => vi.runOnlyPendingTimers());
    expect(state.send).not.toHaveBeenCalled();
    state.running = false;
    view.rerender(<AuiTaggableComposer />);
    act(() => vi.runOnlyPendingTimers());
    expect(state.send).toHaveBeenCalledTimes(1);
  });
  it('does not send a deferred Home submission in another workspace', () => {
    requestOpenCompanionChat({ draftText: 'Private request.', submit: true, workspaceId: 'ws-1', principalId: 'u-1' });
    const view = render(<AuiTaggableComposer />);
    state.workspaceId = 'ws-2';
    state.ready = true;
    view.rerender(<AuiTaggableComposer />);
    act(() => vi.runOnlyPendingTimers());
    expect(state.send).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Message input')).toHaveValue('');
  });

  it('does not submit another user’s saved Home request after an account switch', () => {
    requestOpenCompanionChat({ draftText: 'Private request.', submit: true, workspaceId: 'ws-1', principalId: 'u-1' });
    state.principalId = 'u-2';
    state.ready = true;
    render(<AuiTaggableComposer />);
    act(() => vi.runOnlyPendingTimers());
    expect(state.send).not.toHaveBeenCalled();
  });

  it('lets Home keep its composer independent while the dock consumes a contextual draft', () => {
    state.ready = true;
    requestOpenCompanionChat({draftText: 'Review this record.'});
    const home = render(<AuiTaggableComposer acceptHandoff={false} />);
    act(() => vi.runOnlyPendingTimers());
    expect(screen.getByLabelText('Message input')).toHaveValue('');
    home.unmount();
    render(<AuiTaggableComposer />);
    act(() => vi.runOnlyPendingTimers());
    expect(screen.getByLabelText('Message input')).toHaveValue('Review this record.');
    expect(state.send).not.toHaveBeenCalled();
  });

});
