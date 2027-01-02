// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-recovery-consent (OpenAI / GPT-6; self-reported)
import type { RecoveryPreview } from './conversation-retention-recovery-preview.js';

export interface RecoveryConsentState {
  stage: 'idle' | 'previewed' | 'selected' | 'copy-ready';
  exportSha256: string | null;
  conversationId: string | null;
  availableCount: number;
  selectedMessageIds: string[];
  consentGeneration: number;
  /** No clipboard, browser, host or network actions are performed by this model. */
  clipboardWritten: false;
  submitted: false;
}
export type RecoveryConsentEvent =
  | { type: 'validated-preview'; preview: RecoveryPreview }
  | { type: 'select-messages'; messageIds: string[] }
  | { type: 'explicit-owner-consent'; exportSha256: string; selectedMessageIds: string[] }
  | { type: 'revoke' }
  | { type: 'reset' };

export function initialRecoveryConsentState(): RecoveryConsentState {
  return {
    stage: 'idle',
    exportSha256: null,
    conversationId: null,
    availableCount: 0,
    selectedMessageIds: [],
    consentGeneration: 0,
    clipboardWritten: false,
    submitted: false,
  };
}
function validSelection(ids: string[]): boolean {
  return (
    Array.isArray(ids) &&
    ids.length > 0 &&
    ids.length <= 8 &&
    ids.every((id) => typeof id === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(id)) &&
    new Set(ids).size === ids.length
  );
}
function sameSelection(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((id, index) => id === b[index]);
}

/** Pure UX model: copy readiness is ephemeral, checksum-bound, and invalidated by any change. */
export function transitionRecoveryConsent(
  current: RecoveryConsentState,
  event: RecoveryConsentEvent,
): RecoveryConsentState {
  if (event.type === 'reset') return initialRecoveryConsentState();
  if (event.type === 'validated-preview') {
    const preview = event.preview;
    if (
      !preview ||
      preview.importPerformed !== false ||
      preview.captureComplete !== false ||
      !/^[a-f0-9]{64}$/.test(preview.sha256) ||
      typeof preview.conversationId !== 'string' ||
      !Number.isSafeInteger(preview.messageCount) ||
      preview.messageCount < 1
    ) {
      throw new Error('Validated incomplete recovery preview required.');
    }
    return {
      ...initialRecoveryConsentState(),
      stage: 'previewed',
      exportSha256: preview.sha256,
      conversationId: preview.conversationId,
      availableCount: preview.messageCount,
      consentGeneration: current.consentGeneration + 1,
    };
  }
  if (event.type === 'revoke') {
    if (current.stage === 'idle') return initialRecoveryConsentState();
    return {
      ...current,
      stage: 'previewed',
      selectedMessageIds: [],
      consentGeneration: current.consentGeneration + 1,
    };
  }
  if (event.type === 'select-messages') {
    if (
      current.stage === 'idle' ||
      !validSelection(event.messageIds) ||
      event.messageIds.length > current.availableCount
    ) {
      throw new Error('A validated preview and bounded selection are required.');
    }
    return {
      ...current,
      stage: 'selected',
      selectedMessageIds: [...event.messageIds],
      consentGeneration: current.consentGeneration + 1,
    };
  }
  if (event.type === 'explicit-owner-consent') {
    if (
      current.stage !== 'selected' ||
      event.exportSha256 !== current.exportSha256 ||
      !sameSelection(event.selectedMessageIds, current.selectedMessageIds)
    ) {
      throw new Error('Fresh owner consent for the exact preview and selection required.');
    }
    return { ...current, stage: 'copy-ready', consentGeneration: current.consentGeneration + 1 };
  }
  throw new Error('Unsupported recovery consent transition.');
}

/** Draft request derived only after consent; does not itself read or copy content. */
export function prepareRecoveryHandoffSelection(state: RecoveryConsentState): {
  expectedSha256: string;
  selectedMessageIds: string[];
  explicitOwnerRequest: true;
  includeObservedMessageContent: true;
} {
  if (state.stage !== 'copy-ready' || !state.exportSha256) {
    throw new Error('Recovery handoff is not copy-ready.');
  }
  return {
    expectedSha256: state.exportSha256,
    selectedMessageIds: [...state.selectedMessageIds],
    explicitOwnerRequest: true,
    includeObservedMessageContent: true,
  };
}
