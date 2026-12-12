[CmdletBinding()]
param(
    [string]$Project = (Get-Location).Path,
    [string]$PackagePath = (Join-Path (Split-Path $PSScriptRoot -Parent) 'artifacts/agentcore-toolkit-0.3.1.tgz'),
    [string]$InstallDirectory = (Join-Path $env:LOCALAPPDATA 'AgentCore/cli'),
    [switch]$Dashboard
)

$ErrorActionPreference = 'Stop'
$node = (Get-Command node.exe -CommandType Application).Source
$npm = (Get-Command npm.cmd -CommandType Application).Source
$nodeVersion = [version](& $node -p 'process.versions.node')
if ($LASTEXITCODE -ne 0 -or $nodeVersion.Major -ne 24 -or $nodeVersion.Minor -lt 15) {
    throw 'AgentCore requires Node.js 24.15.0 or a newer Node.js 24 release.'
}

$archive = (Get-Item -LiteralPath $PackagePath)
if ($archive.PSIsContainer -or $archive.Extension -ne '.tgz') {
    throw 'Select a local AgentCore npm tarball.'
}
$targetProject = Get-Item -LiteralPath $Project
if (-not $targetProject.PSIsContainer) {
    throw 'Select an existing project directory.'
}

$null = New-Item -ItemType Directory -Path $InstallDirectory -Force
$installRoot = (Resolve-Path -LiteralPath $InstallDirectory).Path
& $npm --prefix $installRoot install --ignore-scripts --no-audit --no-fund $archive.FullName
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

$entry = Join-Path $installRoot 'node_modules/agentcore-toolkit/dist/cli/bin.js'
$options = @('setup', '--all', '--project', $targetProject.FullName)
if ($Dashboard) { $options += '--dashboard' }
& $node $entry @options
exit $LASTEXITCODE
