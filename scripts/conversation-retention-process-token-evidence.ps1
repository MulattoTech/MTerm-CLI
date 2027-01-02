# SPDX-License-Identifier: MIT
# AI-Change: 2026-11-16-chat-continuity-process-token-evidence (OpenAI / GPT-6; self-reported)
# Read-only self-token observation. Does not authenticate a remote/client caller.
param()
$denial = @{
    currentProcessTokenObserved = $false
    reason = 'unavailable'
    remoteCallerAuthenticated = $false
    authorizesMutation = $false
}
function Deny { $denial | ConvertTo-Json -Compress; exit 0 }
if ($args.Count -ne 0 -or -not $IsWindows) { Deny }
try {
    $identity = [System.Security.Principal.WindowsIdentity]::GetCurrent()
    if ($null -eq $identity) { Deny }
    try {
        if ($null -eq $identity.User -or [string]::IsNullOrWhiteSpace($identity.User.Value)) { Deny }
        $bytes = [Text.Encoding]::UTF8.GetBytes('mterm-current-process-token:v1:' + $identity.User.Value)
        $fingerprint = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($bytes)).ToLowerInvariant()
        @{
            currentProcessTokenObserved = $true
            principalFingerprint = $fingerprint
            remoteCallerAuthenticated = $false
            authorizesMutation = $false
        } | ConvertTo-Json -Compress
    } finally {
        $identity.Dispose()
    }
} catch {
    Deny
}
