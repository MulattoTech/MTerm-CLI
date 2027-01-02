// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-acl-admission (OpenAI / GPT-6; self-reported)
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
// Absolute system paths, so a planted executable cannot answer for these.
const PWSH = (process.env.ProgramFiles ?? 'C:\\Program Files') + '\\PowerShell\\7\\pwsh.exe';

const exec = promisify(execFile);
const SID = /^S-1-(?:\d+-)+\d+$/;
const TRUSTED = new Set(['S-1-5-18', 'S-1-5-32-544']);
type Ace = { sid: string; type: string; rights: string; inherited: boolean };
type Descriptor = {
  ownerSid: string;
  aclOwnerSid: string;
  protected: boolean;
  entries: Ace[];
};
export type AclAdmission = {
  admissible: boolean;
  reason:
    'approved' | 'inspection_unavailable' | 'identity_mismatch' | 'unprotected_acl' | 'untrusted_access';
};

/** Conservative source-only ACL assessment; it does not change owner permissions. */
export function assessConsentAcl(value: unknown): AclAdmission {
  const deny = (reason: AclAdmission['reason']): AclAdmission => ({ admissible: false, reason });
  if (!value || typeof value !== 'object') return deny('inspection_unavailable');
  const d = value as Partial<Descriptor>;
  if (
    typeof d.ownerSid !== 'string' ||
    !SID.test(d.ownerSid) ||
    typeof d.aclOwnerSid !== 'string' ||
    !SID.test(d.aclOwnerSid) ||
    typeof d.protected !== 'boolean' ||
    !Array.isArray(d.entries) ||
    d.entries.length === 0 ||
    d.entries.length > 128
  )
    return deny('inspection_unavailable');
  if (d.ownerSid !== d.aclOwnerSid) return deny('identity_mismatch');
  if (!d.protected) return deny('unprotected_acl');
  const allowed = new Set([d.ownerSid, ...TRUSTED]);
  let ownerAllow = false;
  for (const entry of d.entries) {
    if (
      !entry ||
      typeof entry !== 'object' ||
      typeof entry.sid !== 'string' ||
      !SID.test(entry.sid) ||
      entry.type !== 'Allow' ||
      entry.inherited !== false ||
      typeof entry.rights !== 'string' ||
      !entry.rights ||
      !allowed.has(entry.sid)
    )
      return deny('untrusted_access');
    if (entry.sid === d.ownerSid) ownerAllow = true;
  }
  return ownerAllow ? { admissible: true, reason: 'approved' } : deny('untrusted_access');
}

const ACL_SCRIPT = [
  "$ErrorActionPreference='Stop'",
  'try {',
  '$acl=Get-Acl -LiteralPath $env:MTERM_CONSENT_ACL_TARGET',
  '$sid=[System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value',
  '$owner=$acl.GetOwner([System.Security.Principal.SecurityIdentifier]).Value',
  '$entries=@($acl.Access | ForEach-Object {',
  '$entrySid=$_.IdentityReference.Translate([System.Security.Principal.SecurityIdentifier]).Value',
  '[pscustomobject]@{sid=$entrySid;type=$_.AccessControlType.ToString();rights=$_.FileSystemRights.ToString();inherited=$_.IsInherited}',
  '})',
  '[pscustomobject]@{ownerSid=$sid;aclOwnerSid=$owner;protected=$acl.AreAccessRulesProtected;entries=$entries} | ConvertTo-Json -Compress -Depth 5',
  '} catch { Write-Output "{}" }',
].join('; ');

/** Read-only Windows ACL probe for an explicit disposable or trusted local root. */
export async function inspectWindowsConsentAcl(path: string): Promise<AclAdmission> {
  if (process.platform !== 'win32' || typeof path !== 'string' || !path.trim())
    return { admissible: false, reason: 'inspection_unavailable' };
  try {
    const { stdout } = await exec(PWSH, ['-NoProfile', '-NonInteractive', '-Command', ACL_SCRIPT], {
      windowsHide: true,
      timeout: 8000,
      maxBuffer: 65536,
      encoding: 'utf8',
      env: { ...process.env, MTERM_CONSENT_ACL_TARGET: path },
    });
    return assessConsentAcl(JSON.parse(stdout.trim()));
  } catch {
    return { admissible: false, reason: 'inspection_unavailable' };
  }
}
