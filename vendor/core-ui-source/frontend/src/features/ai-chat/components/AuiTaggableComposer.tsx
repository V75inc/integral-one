/**
 * Taggable composer wired to assistant-ui thread composer state.
 */
import { useAui, useAuiState } from "@assistant-ui/react";
import { useCallback, useEffect, useId, useRef, useState } from "react";

import { TaggableComposer } from "../../../components/chat/TaggableComposer";
import { useChatEntityRefsOptional } from "../../../context/ChatEntityRefsContext";
import type { ChatEntityRef } from "../../../types/chatEntityRefs";
import { useChatActivity } from "../AIChatSurface";
import { useComposerDictationActions } from "../../speech/ComposerDictationContext";
import { useAuthOptional } from "../../../context/AuthContext";
import { useScope } from "../../../context/ScopeContext";
import { consumePendingChatInput, OPEN_AI_CHAT_EVENT } from "../chatHandoff";
import { Text } from "../../../ui";
import { CHAT_MESSAGE_LENGTH_HINT, chatMessageTooLong } from "../messageLength";

export type ReviewReplyHandler = (token: string, text: string) => Promise<{ handled: boolean; message?: string; error_code?: string }>;

type AuiTaggableComposerProps = Omit<
  React.TextareaHTMLAttributes<HTMLTextAreaElement>,
  "value" | "onChange"
> & { onReviewReply?: ReviewReplyHandler; reviewedProposalId?: string; acceptHandoff?: boolean; queueWhileRunning?: boolean; onSendAttempt?: () => void };

export function AuiTaggableComposer({
  className,
  style,
  placeholder,
  disabled,
  rows,
  autoFocus,
  "aria-label": ariaLabel,
  acceptHandoff = true,
  queueWhileRunning = false,
  reviewedProposalId,
  onReviewReply,
  onSendAttempt,
}: AuiTaggableComposerProps) {
  const aui = useAui();
  const { scope } = useScope();
  const auth = useAuthOptional();
  const principalId = auth?.user?.id ?? null;
  const { activeThreadId, composerReady, isRunning, steeringRunning, queueFollowUp } = useChatActivity();
  const composerText = useAuiState((s) => s.composer.text ?? "");
  const [localValue, setLocalValue] = useState(composerText);
  const draftReview = useRef<{ token: string; text: string }>();
  const [reviewError, setReviewError] = useState("");
  const lengthHintId = useId();
  const messageTooLong = chatMessageTooLong(localValue);
  // The composer is one box for the whole surface. Switching chats (including
  // New conversation, and the thread created by the first send) must drop the
  // previous draft, or the next message is glued onto it.
  const seenThread = useRef(activeThreadId);
  const [entityRefs, setEntityRefs] = useState<ChatEntityRef[]>([]);
  const submitAfterDictationRef = useRef(false);
  const entityRefsCtx = useChatEntityRefsOptional();
  const dictation = useComposerDictationActions();
  // Read at send time: a send that waits for dictation to finish must see the
  // refs as they are after the last dictated words, not when Enter was hit.
  const entityRefsRef = useRef(entityRefs);
  entityRefsRef.current = entityRefs;

  useEffect(() => {
    // An ordinary turn can clear its runtime composer after the next review
    // appears. Keep the user's in-progress, proposal-bound reply visible.
    if (!draftReview.current) setLocalValue(composerText);
  }, [composerText]);

  useEffect(() => {
    if (seenThread.current === activeThreadId) return;
    seenThread.current = activeThreadId;
    draftReview.current = undefined;
    setReviewError("");
    setLocalValue("");
    setEntityRefs([]);
    entityRefsCtx?.setPendingEntityRefs([]);
    aui.composer().setText("");
  }, [activeThreadId, aui, entityRefsCtx]);

  useEffect(() => {
    if (!acceptHandoff || !composerReady || isRunning || disabled) return;
    let timer: number | null = null;
    const applyPendingDraft = () => {
      if (timer != null) window.clearTimeout(timer);
      // Apply after the runtime has committed its selected-thread reset.
      // Keep the storage handoff intact while scope/thread selection loads;
      // a slow thread list must not silently consume the user's draft.
      timer = window.setTimeout(() => {
        timer = null;
        const input = consumePendingChatInput();
        if (!input) return;
        // A Home submission belongs to the workspace in which it was clicked.
        // Never send a deferred handoff after the user switches workspace.
        if (input.submit && (!input.workspaceId || input.workspaceId !== scope?.workspaceId || !input.principalId || input.principalId !== principalId)) return;
        draftReview.current = undefined;
        setLocalValue(input.text);
        aui.composer().setText(input.text);
        if (input.submit && !chatMessageTooLong(input.text)) {
          setEntityRefs([]);
          entityRefsCtx?.setPendingEntityRefs([]);
          entityRefsCtx?.flushPendingEntityRefs();
          void aui.composer().send();
          // Sending resets runtime text synchronously; its value may remain
          // unchanged (empty), so the local controlled value must reset too.
          setLocalValue("");
        }
      }, 0);
    };
    applyPendingDraft();
    window.addEventListener(OPEN_AI_CHAT_EVENT, applyPendingDraft);
    return () => {
      window.removeEventListener(OPEN_AI_CHAT_EVENT, applyPendingDraft);
      if (timer != null) window.clearTimeout(timer);
    };
  }, [acceptHandoff, activeThreadId, aui, composerReady, isRunning, disabled, scope?.workspaceId, principalId, entityRefsCtx]);

  useEffect(() => {
    entityRefsCtx?.registerComposerEntityRefsReset(() => setEntityRefs([]));
    return () => entityRefsCtx?.registerComposerEntityRefsReset(null);
  }, [entityRefsCtx]);

  const handleChange = useCallback(
    (next: string) => {
      const composer = aui.composer();
      // Bind a new draft to the review actually displayed when typing began.
      // A review replacement while the caller is typing must not retarget it.
      const token = localValue.trim() ? draftReview.current?.token : reviewedProposalId;
      draftReview.current = token && next.trim() ? { token, text: next } : undefined;
      setReviewError("");
      setLocalValue(next);
      composer.setText(next);
    },
    [aui, localValue, reviewedProposalId],
  );

  const handleEntityRefsChange = useCallback(
    (refs: ChatEntityRef[]) => {
      setEntityRefs(refs);
      entityRefsCtx?.setPendingEntityRefs(refs);
    },
    [entityRefsCtx],
  );

  const queueSubmittingRef = useRef(false);
  const unconfirmedQueueDraftRef = useRef<string | null>(null);
  const sendNow = useCallback(async () => {
    // Dictation can add words after submit was requested. Validate the live
    // composer before consuming references or clearing any draft state.
    const composer = aui.composer();
    const { text: runtimeText, attachments } = composer.getState();
    const draft = draftReview.current;
    const text = draft?.text ?? runtimeText;
    if (chatMessageTooLong(text)) return;
    if (queueSubmittingRef.current) return;
    const refs = entityRefsRef.current;
    const target = draft?.token;
    if (reviewedProposalId && !target && text.trim()) {
      setReviewError("This draft started before the current review. Clear it and type your reply to this proposal.");
      return;
    }
    if (activeThreadId && target && onReviewReply && !refs.length && !attachments?.length && text.trim()) {
      queueSubmittingRef.current = true;
      try {
        const result = await onReviewReply(target, text);
        if (seenThread.current !== activeThreadId || draftReview.current !== draft) return;
        if (result.handled) {
          draftReview.current = undefined;
          setReviewError(result.error_code ? result.message || "Check the current proposal before replying." : "");
          setLocalValue("");
          composer.setText("");
          return;
        }
        // Only this unhandled, unchanged reply can continue as ordinary chat.
        draftReview.current = undefined;
        composer.setText(text);
      } catch {
        setReviewError("I couldn’t verify the result. Check the proposal before trying again.");
        return;
      } finally {
        queueSubmittingRef.current = false;
      }
    }
    const draftKey = JSON.stringify([activeThreadId, text.trim(), refs]);
    const retryQueue = unconfirmedQueueDraftRef.current === draftKey;
    if (queueFollowUp && ((queueWhileRunning && steeringRunning) || retryQueue)) {
      if (attachments.length || !text.trim()) return;
      queueSubmittingRef.current = true;
      unconfirmedQueueDraftRef.current = draftKey;
      try {
        if (!await queueFollowUp(text.trim(), refs)) return;
        unconfirmedQueueDraftRef.current = null;
      } finally {
        queueSubmittingRef.current = false;
      }
      // An acceptance can arrive after the user starts writing another draft.
      if (composer.getState().text !== text || entityRefsRef.current !== refs) return;
      setLocalValue("");
      composer.setText("");
      setEntityRefs([]);
      entityRefsCtx?.setPendingEntityRefs([]);
      return;
    }
    entityRefsCtx?.setPendingEntityRefs(entityRefsRef.current);
    entityRefsCtx?.flushPendingEntityRefs();
    onSendAttempt?.();
    void aui.composer().send();
  }, [activeThreadId, aui, entityRefsCtx, onSendAttempt, onReviewReply, reviewedProposalId, queueFollowUp, queueWhileRunning, steeringRunning]);

  const handleSubmit = useCallback(() => {
    // Finish dictation first so the last words land before the message goes.
    // Stopping for a submit never auto-sends, so this sends exactly once.
    if (dictation?.isListening()) {
      if (submitAfterDictationRef.current) return;
      submitAfterDictationRef.current = true;
      void dictation
        .stop("submit")
        .then(sendNow)
        .finally(() => {
          submitAfterDictationRef.current = false;
        });
      return;
    }
    void sendNow();
  }, [dictation, sendNow]);

  useEffect(() => {
    dictation?.registerSubmit(handleSubmit);
    return () => dictation?.registerSubmit(null);
  }, [dictation, handleSubmit]);

  return (
    <>
    <TaggableComposer
      ref={dictation?.registerTextarea}
      value={localValue}
      onChange={handleChange}
      entityRefs={entityRefs}
      onEntityRefsChange={handleEntityRefsChange}
      onSubmit={handleSubmit}
      className={className}
      style={style}
      placeholder={placeholder}
      disabled={disabled}
      rows={rows}
      autoFocus={autoFocus}
      aria-label={ariaLabel}
      aria-invalid={messageTooLong || undefined}
      aria-describedby={messageTooLong ? lengthHintId : undefined}
    />
    {reviewError && <Text as="p" role="alert" variant="meta">{reviewError}</Text>}
    {messageTooLong && <div id={lengthHintId} role="alert">
      <Text as="p" variant="meta" tone="danger">{CHAT_MESSAGE_LENGTH_HINT}</Text>
    </div>}
    </>
  );
}
