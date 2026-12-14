import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { containsPath } from './capture.js';

const policy = String.raw`
$ErrorActionPreference = 'Stop'
$stage = 'read-input'
$index = -1
$ownerClass = 'unchecked'
$clock = [Diagnostics.Stopwatch]::StartNew()
[Console]::Error.WriteLine('AGENTCORE_ACL_PHASE startup 0')
try {
$request = [Console]::In.ReadToEnd() | ConvertFrom-Json
[Console]::Error.WriteLine(('AGENTCORE_ACL_PHASE input {0}' -f $clock.ElapsedMilliseconds))
$stage = 'resolve-token-sids'
$token = [Security.Principal.WindowsIdentity]::GetCurrent()
$identity = $token.User
$system = [Security.Principal.SecurityIdentifier]::new('S-1-5-18')
$allowed = @($identity.Value, $system.Value | Select-Object -Unique)
$inherit = [Security.AccessControl.InheritanceFlags]'ContainerInherit, ObjectInherit'
if ($request.initialize) {
  $index = 0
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
  [Console]::Error.WriteLine(('AGENTCORE_ACL_PHASE root-applied {0}' -f $clock.ElapsedMilliseconds))
}
for ($index = 0; $index -lt $request.paths.Count; $index++) {
  $path = $request.paths[$index]
  $ownerClass = 'unchecked'
  $stage = 'inspect-path'
  $item = Get-Item -LiteralPath $path -Force
  if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Redirected path' }
  $stage = 'read-acl'
  $acl = $item.GetAccessControl([Security.AccessControl.AccessControlSections]'Owner, Access')
  $stage = 'verify-inheritance'
  $isRoot = $request.protectedRoot -and $index -eq 0
  if ($isRoot -and !$acl.AreAccessRulesProtected) { throw 'Inherited root ACL' }
  if ($request.inherited -and !$isRoot -and $acl.AreAccessRulesProtected) { throw 'Protected child ACL' }
  $stage = 'verify-access-rules'
  $rules = $acl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier])
  if ($rules.Count -ne $allowed.Count) { throw 'Unexpected ACL entries' }
  $seen = @()
  foreach ($rule in $rules) {
    $sid = $rule.IdentityReference.Value
    if ($sid -notin $allowed -or $sid -in $seen -or
        $rule.AccessControlType -ne 'Allow' -or $rule.FileSystemRights -ne 'FullControl' -or
        $rule.PropagationFlags -ne 'None' -or ($isRoot -and $rule.IsInherited) -or
        ($request.inherited -and !$isRoot -and !$rule.IsInherited) -or
        ($item.PSIsContainer -and $rule.InheritanceFlags -ne $inherit) -or
        (!$item.PSIsContainer -and $rule.InheritanceFlags -ne 'None')) { throw 'Unexpected access rule' }
    $seen += $sid
  }
  $stage = 'verify-owner'
  $owner = $acl.GetOwner([Security.Principal.SecurityIdentifier])
  if ($owner.Value -ne $identity.Value) {
    $ownerClass = if ($owner.Value -eq $token.Owner.Value) { 'token-default' } else { 'other' }
    if (!$request.seal -or $isRoot -or $ownerClass -ne 'token-default') { throw 'Unexpected owner' }
    $stage = 'set-child-owner'
    $beforeDacl = $acl.GetSecurityDescriptorSddlForm([Security.AccessControl.AccessControlSections]'Access')
    $ownerOnly = $item.GetAccessControl([Security.AccessControl.AccessControlSections]'Owner')
    $ownerOnly.SetOwner($identity)
    $item.SetAccessControl($ownerOnly)
    $stage = 'verify-child-owner'
    $secured = $item.GetAccessControl([Security.AccessControl.AccessControlSections]'Owner, Access')
    if ($secured.GetOwner([Security.Principal.SecurityIdentifier]).Value -ne $identity.Value) { throw 'Owner update did not persist' }
    $stage = 'verify-child-dacl'
    if ($secured.GetSecurityDescriptorSddlForm([Security.AccessControl.AccessControlSections]'Access') -cne $beforeDacl) { throw 'Owner update changed the DACL' }
    if ($request.trace) { [Console]::Out.WriteLine(('owner-normalized object[{0}] token-default' -f $index)) }
  }
}
[Console]::Out.WriteLine(('AGENTCORE_ACL_OK {0}' -f $clock.ElapsedMilliseconds))
} catch {
  $failure = $_.Exception
  while ($failure.InnerException) { $failure = $failure.InnerException }
  [Console]::Error.WriteLine(('AGENTCORE_ACL {0} {1} {2} {3} {4}' -f $index, $stage, $ownerClass, $failure.GetType().FullName, $failure.HResult))
  exit 1
}
`;

const firstTimeoutMs = 15_000;
const totalTimeoutMs = 45_000;

/** Retry only a terminated timeout. A partial execution never confirms an ACL. */
export function confirmWindowsAcl(
  execute: (timeout: number) => Buffer,
  clock = () => performance.now(),
) {
  const started = clock();
  for (const budget of [firstTimeoutMs, totalTimeoutMs - firstTimeoutMs]) {
    const remaining = Math.floor(totalTimeoutMs - (clock() - started));
    if (remaining <= 0) break;
    try {
      const response = execute(Math.min(budget, remaining));
      if (
        !/(?:^|\n)AGENTCORE_ACL_OK \d+\r?\n?$/.test(response.toString('utf8'))
      )
        throw new Error('PowerShell did not confirm the ACL');
      return response;
    } catch (error) {
      const info = error as { code?: string; signal?: string };
      if (
        info.code !== 'ETIMEDOUT' ||
        info.signal !== 'SIGKILL' ||
        budget !== firstTimeoutMs
      )
        throw error;
    }
  }
  throw new Error('Windows ACL deadline expired');
}

function applyPolicy(
  paths: string[],
  options: {
    initialize?: boolean;
    protectedRoot?: boolean;
    inherited?: boolean;
    seal?: boolean;
    trace?: boolean;
  },
) {
  if (process.platform !== 'win32') return;
  try {
    const diagnostics = confirmWindowsAcl((timeout) =>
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
          input: JSON.stringify({ paths, ...options }).replace(
            /[^ -~]/g,
            (character) =>
              '\\u' + character.charCodeAt(0).toString(16).padStart(4, '0'),
          ),
          timeout,
          killSignal: 'SIGKILL',
          maxBuffer: 32768,
          stdio: ['pipe', 'pipe', 'pipe'],
          windowsHide: true,
        },
      ),
    );
    if (options.trace)
      process.stdout.write(
        diagnostics
          .toString('utf8')
          .replace(/^AGENTCORE_ACL_OK \d+\r?\n?/m, ''),
      );
  } catch (error) {
    const info = error as { stderr?: Buffer; code?: string; status?: number };
    const detail =
      /(?:^|\n)AGENTCORE_ACL (-?\d+) ([a-z-]+) ([a-z-]+) ([A-Za-z0-9_.+]+) (-?\d+)\r?(?:\n|$)/.exec(
        info.stderr?.toString('utf8') ?? '',
      );
    const phase = Array.from(
      (info.stderr?.toString('utf8') ?? '').matchAll(
        /(?:^|\n)AGENTCORE_ACL_PHASE (startup|input|root-applied) (\d+)/g,
      ),
    ).at(-1);
    const reason = detail
      ? `${detail[2]} for object[${detail[1]}] (${detail[3]}, ${detail[4]}, HRESULT ${detail[5]})`
      : info.code === 'ETIMEDOUT'
        ? `PowerShell timed out (last phase ${phase ? phase[1] + ' at ' + phase[2] + ' ms' : 'before startup'})`
        : `PowerShell diagnostics unavailable (exit ${info.status ?? 'unknown'})`;
    // The raw process exception can contain command paths and captured streams.
    // eslint-disable-next-line preserve-caught-error
    throw new Error(
      `The Windows pilot storage ACL could not be confirmed at ${reason}.`,
    );
  }
}

export function protectNewPilotDirectory(directory: string) {
  applyPolicy([directory], { initialize: true, protectedRoot: true });
}

export function verifyPilotAccess(paths: string[], protectedRoot = false) {
  checkWindowsLocations(paths);
  applyPolicy(paths, { protectedRoot, inherited: protectedRoot });
}

function checkWindowsLocations(paths: string[], root?: string) {
  if (process.platform !== 'win32') return;
  for (const [index, path] of paths.entries()) {
    let valid = false;
    try {
      valid =
        (!root || index === 0 || (root !== path && containsPath(root, path))) &&
        realpathSync.native(path).toLowerCase() === resolve(path).toLowerCase();
    } catch {
      /* The index identifies the object without revealing its path. */
    }
    if (!valid)
      throw new Error(`Invalid protected location for object[${index}].`);
  }
}

/** Apply ownership only to objects freshly created under an already protected root. */
export function sealNewPilotArtifacts(
  root: string,
  paths: string[],
  trace = false,
) {
  checkWindowsLocations([root, ...paths], root);
  applyPolicy([root, ...paths], {
    protectedRoot: true,
    inherited: true,
    seal: true,
    trace,
  });
}
