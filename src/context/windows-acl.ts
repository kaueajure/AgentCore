import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

const policy = String.raw`
$ErrorActionPreference = 'Stop'
$stage = 'read-input'
try {
$request = [Console]::In.ReadToEnd() | ConvertFrom-Json
$stage = 'resolve-token-sids'
$identity = [Security.Principal.WindowsIdentity]::GetCurrent().User
$system = [Security.Principal.SecurityIdentifier]::new('S-1-5-18')
$allowed = @($identity.Value, $system.Value | Select-Object -Unique)
$inherit = [Security.AccessControl.InheritanceFlags]'ContainerInherit, ObjectInherit'
if ($request.initialize) {
  $stage = 'inspect-new-root'
  $root = Get-Item -LiteralPath $request.paths[0] -Force
  if (!$root.PSIsContainer -or ($root.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Unusable root' }
  $stage = 'build-root-acl'
  $acl = [Security.AccessControl.DirectorySecurity]::new()
  $existingOwner = $root.GetAccessControl([Security.AccessControl.AccessControlSections]'Owner').GetOwner([Security.Principal.SecurityIdentifier])
  if ($existingOwner.Value -ne $identity.Value) { $acl.SetOwner($identity) }
  $acl.SetAccessRuleProtection($true, $false)
  foreach ($sid in $allowed) {
    $sid = [Security.Principal.SecurityIdentifier]::new($sid)
    $rule = [Security.AccessControl.FileSystemAccessRule]::new($sid, 'FullControl', $inherit, 'None', 'Allow')
    $acl.AddAccessRule($rule)
  }
  $stage = 'apply-root-acl'
  $root.SetAccessControl($acl)
}
foreach ($path in $request.paths) {
  $stage = 'inspect-path'
  $item = Get-Item -LiteralPath $path -Force
  if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Redirected path' }
  $stage = 'read-acl'
  $acl = $item.GetAccessControl([Security.AccessControl.AccessControlSections]'Owner, Access')
  $stage = 'verify-owner'
  if ($acl.GetOwner([Security.Principal.SecurityIdentifier]).Value -ne $identity.Value) { throw 'Unexpected owner' }
  $stage = 'verify-inheritance'
  $isRoot = $request.protectedRoot -and $path -eq $request.paths[0]
  if ($isRoot -and !$acl.AreAccessRulesProtected) { throw 'Inherited root ACL' }
  $stage = 'verify-access-rules'
  $rules = $acl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier])
  if ($rules.Count -ne $allowed.Count) { throw 'Unexpected ACL entries' }
  $seen = @()
  foreach ($rule in $rules) {
    $sid = $rule.IdentityReference.Value
    if ($sid -notin $allowed -or $sid -in $seen -or
        $rule.AccessControlType -ne 'Allow' -or $rule.FileSystemRights -ne 'FullControl' -or
        $rule.PropagationFlags -ne 'None' -or ($isRoot -and $rule.IsInherited) -or
        ($item.PSIsContainer -and $rule.InheritanceFlags -ne $inherit)) { throw 'Unexpected access rule' }
    $seen += $sid
  }
}
} catch {
  $failure = $_.Exception
  while ($failure.InnerException) { $failure = $failure.InnerException }
  [Console]::Error.WriteLine(('AGENTCORE_ACL {0} {1} {2}' -f $stage, $failure.GetType().FullName, $failure.HResult))
  exit 1
}
`;

function applyPolicy(
  paths: string[],
  initialize = false,
  protectedRoot = false,
) {
  if (process.platform !== 'win32') return;
  try {
    execFileSync(
      join(
        process.env.SystemRoot ?? 'C:\\Windows',
        'System32',
        'WindowsPowerShell',
        'v1.0',
        'powershell.exe',
      ),
      [
        '-NoProfile',
        '-NonInteractive',
        '-EncodedCommand',
        Buffer.from(policy, 'utf16le').toString('base64'),
      ],
      {
        input: JSON.stringify({ paths, initialize, protectedRoot }).replace(
          /[^ -~]/g,
          (character) =>
            '\\u' + character.charCodeAt(0).toString(16).padStart(4, '0'),
        ),
        timeout: 15000,
        maxBuffer: 32768,
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      },
    );
  } catch (error) {
    const info = error as { stderr?: Buffer; code?: string; status?: number };
    const detail =
      /(?:^|\n)AGENTCORE_ACL ([a-z-]+) ([A-Za-z0-9_.+]+) (-?\d+)\r?(?:\n|$)/.exec(
        info.stderr?.toString('utf8') ?? '',
      );
    const reason = detail
      ? `${detail[1]} (${detail[2]}, HRESULT ${detail[3]})`
      : info.code === 'ETIMEDOUT'
        ? 'PowerShell timed out'
        : `PowerShell diagnostics unavailable (exit ${info.status ?? 'unknown'})`;
    // The raw process exception can contain command paths and captured streams.
    // eslint-disable-next-line preserve-caught-error
    throw new Error(
      `The Windows pilot storage ACL could not be confirmed at ${reason}.`,
    );
  }
}

export function protectNewPilotDirectory(directory: string) {
  applyPolicy([directory], true, true);
}

export function verifyPilotAccess(paths: string[], protectedRoot = false) {
  applyPolicy(paths, false, protectedRoot);
}
