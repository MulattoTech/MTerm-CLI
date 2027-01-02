// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-browser-handoff (OpenAI / GPT-6; self-reported)

/**
 * Contract builders only; they do not install extensions, native host registry
 * entries, scripts, executables or browser permissions.
 */
export interface NativeHostOptions {
  extensionId: string;
  executable: string;
}

function validId(extensionId: string): void {
  if (typeof extensionId !== 'string' || !/^[a-p]{32}$/.test(extensionId)) {
    throw new TypeError('A pinned Chromium extension ID (32 letters a-p) is required.');
  }
}

export function buildNativeMessagingManifest({ extensionId, executable }: NativeHostOptions): {
  name: string;
  description: string;
  path: string;
  type: 'stdio';
  allowed_origins: string[];
} {
  validId(extensionId);
  if (
    typeof executable !== 'string' ||
    !/^[A-Za-z]:\\[^\r\n"<>|*?]+\.exe$/i.test(executable) ||
    executable.split('\\').some((part) => part === '.' || part === '..' || !part) ||
    executable.length > 1024
  ) {
    throw new TypeError('The native host must be an absolute local Windows .exe path.');
  }
  return {
    name: 'com.mtechlabs.chatcontinuity',
    description: 'MTechLabs local-only conversation continuity host (not installed)',
    path: executable,
    type: 'stdio',
    allowed_origins: ['chrome-extension://' + extensionId + '/'],
  };
}

export function buildExtensionPermissionManifest({ extensionId }: { extensionId: string }): {
  manifest_version: 3;
  name: string;
  version: string;
  permissions: string[];
  host_permissions: string[];
  background: { service_worker: string };
  content_scripts: { matches: string[]; js: string[] }[];
} {
  validId(extensionId); // must match the pinned native host registration
  return {
    manifest_version: 3,
    name: 'M-TechLabs Chat Continuity (development only)',
    version: '0.0.1',
    permissions: ['nativeMessaging', 'storage'],
    host_permissions: ['https://chatgpt.com/*'],
    background: { service_worker: 'background.js' },
    content_scripts: [{ matches: ['https://chatgpt.com/*'], js: ['capture.js'] }],
  };
}
