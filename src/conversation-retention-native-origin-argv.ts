// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-native-origin-argv (OpenAI / GPT-6; self-reported)

/** Parsed Chromium native messaging launch arguments; never an OS identity attestation. */
export interface NativeOriginArgvReview {
  status: 'invalid' | 'candidate-review-only';
  claimedExtensionId: string | null;
  browserAuthenticated: false;
  osCallerAuthenticated: false;
  permitsRecording: false;
  permitsAclMutation: false;
}

const deny = (): NativeOriginArgvReview => ({
  status: 'invalid',
  claimedExtensionId: null,
  browserAuthenticated: false,
  osCallerAuthenticated: false,
  permitsRecording: false,
  permitsAclMutation: false,
});

/**
 * Chromium/Edge document the extension origin as the native host's first argument,
 * with an optional Windows --parent-window decimal argument. Callers must pass
 * the actual host argument vector, not process.argv with executable/script slots.
 * Argument strings alone are trivially forgeable by launching a binary manually.
 */
export function reviewNativeOriginArgv(args: unknown, expectedExtensionId: string): NativeOriginArgvReview {
  if (
    !Array.isArray(args) ||
    args.length < 1 ||
    args.length > 2 ||
    !/^[a-p]{32}$/.test(expectedExtensionId) ||
    typeof args[0] !== 'string'
  )
    return deny();
  const match = /^chrome-extension:\/\/([a-p]{32})\/$/.exec(args[0]);
  if (!match || match[1] !== expectedExtensionId) return deny();
  if (
    args.length === 2 &&
    (typeof args[1] !== 'string' || !/^--parent-window=(0|[1-9][0-9]{0,19})$/.test(args[1]))
  )
    return deny();
  return {
    status: 'candidate-review-only',
    claimedExtensionId: match[1],
    browserAuthenticated: false,
    osCallerAuthenticated: false,
    permitsRecording: false,
    permitsAclMutation: false,
  };
}
