// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-parent-root-trace (OpenAI / GPT-6; self-reported)

/** Synthetic diagnostic only. These identities are not attested root handles. */
export type ParentRootTrace = {
  checkedParent: string;
  openedParent: string;
  childParent: string;
};

export type ParentRootAssessment =
  | { valid: false; authorizesMutation: false }
  | {
      valid: true;
      openedParentMatchesChecked: boolean;
      relativeChildBoundToOpenedParent: boolean;
      trustedRootProven: false;
      authorizesMutation: false;
    };

export function assessParentRootBinding(value: unknown): ParentRootAssessment {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { valid: false, authorizesMutation: false };
  }
  const trace = value as Record<string, unknown>;
  const keys = ['checkedParent', 'openedParent', 'childParent'] as const;
  if (
    Object.keys(trace).length !== keys.length ||
    keys.some(
      (key) =>
        typeof trace[key] !== 'string' ||
        (trace[key] as string).length === 0 ||
        (trace[key] as string).length > 256,
    )
  ) {
    return { valid: false, authorizesMutation: false };
  }
  const { checkedParent, openedParent, childParent } = trace as ParentRootTrace;
  return {
    valid: true,
    openedParentMatchesChecked: openedParent === checkedParent,
    relativeChildBoundToOpenedParent: childParent === openedParent,
    trustedRootProven: false,
    authorizesMutation: false,
  };
}
