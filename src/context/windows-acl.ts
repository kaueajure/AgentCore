import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

const policy = String.raw`
$ErrorActionPreference = 'Stop'
$request = [Console]::In.ReadToEnd() | ConvertFrom-Json
$identity = [Security.Principal.WindowsIdentity]::GetCurrent().User
$system = [Security.Principal.SecurityIdentifier]::new('S-1-5-18')
$allowed = @($identity.Value, $system.Value)
$inherit = [Security.AccessControl.InheritanceFlags]'ContainerInherit, ObjectInherit'
if ($request.initialize) {
  $acl = [Security.AccessControl.DirectorySecurity]::new()
  $acl.SetOwner($identity)
  $acl.SetAccessRuleProtection($true, $false)
  foreach ($sid in @($identity, $system)) {
    $rule = [Security.AccessControl.FileSystemAccessRule]::new($sid, 'FullControl', $inherit, 'None', 'Allow')
    $acl.AddAccessRule($rule)
  }
  Set-Acl -LiteralPath $request.paths[0] -AclObject $acl
}
foreach ($path in $request.paths) {
  $item = Get-Item -LiteralPath $path -Force
  if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Redirected path' }
  $acl = Get-Acl -LiteralPath $path
  if ($acl.GetOwner([Security.Principal.SecurityIdentifier]).Value -ne $identity.Value) { throw 'Unexpected owner' }
  if ($request.protectedRoot -and $path -eq $request.paths[0] -and !$acl.AreAccessRulesProtected) { throw 'Inherited root ACL' }
  $rules = $acl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier])
  if ($rules.Count -ne 2) { throw 'Unexpected ACL entries' }
  $seen = @()
  foreach ($rule in $rules) {
    $sid = $rule.IdentityReference.Value
    if ($sid -notin $allowed -or $sid -in $seen -or
        $rule.AccessControlType -ne 'Allow' -or $rule.FileSystemRights -ne 'FullControl' -or
        $rule.PropagationFlags -ne 'None' -or
        ($item.PSIsContainer -and $rule.InheritanceFlags -ne $inherit)) { throw 'Unexpected access rule' }
    $seen += $sid
  }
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
  } catch {
    throw new Error('The Windows pilot storage ACL could not be confirmed.');
  }
}

export function protectNewPilotDirectory(directory: string) {
  applyPolicy([directory], true, true);
}

export function verifyPilotAccess(paths: string[], protectedRoot = false) {
  applyPolicy(paths, false, protectedRoot);
}
