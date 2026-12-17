# claude-accounts installer for Windows.
#   irm https://raw.githubusercontent.com/edunascimentt/claude-accounts/main/install.ps1 | iex
#   pwsh -File install.ps1        (from a checkout or an unpacked release)
$ErrorActionPreference = 'Stop'
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Host 'Node.js 16+ is required. Install from https://nodejs.org then re-run.' -ForegroundColor Yellow
  exit 1
}
$here = if ($PSScriptRoot) { $PSScriptRoot } else { '' }
if ($here -and (Test-Path (Join-Path $here 'setup.js'))) {
  & node (Join-Path $here 'setup.js') install @args
  exit $LASTEXITCODE
}
$url = if ($env:CLAUDE_ACCOUNTS_TARBALL_URL) { $env:CLAUDE_ACCOUNTS_TARBALL_URL } else { 'https://github.com/edunascimentt/claude-accounts/releases/latest/download/claude-accounts.tgz' }
$share = Join-Path $env:LOCALAPPDATA 'claude-accounts'
$tmp = Join-Path ([IO.Path]::GetTempPath()) ("claude-accounts-" + [guid]::NewGuid())
New-Item -ItemType Directory -Path $tmp | Out-Null
try {
  Invoke-WebRequest -Uri $url -OutFile (Join-Path $tmp 'pkg.tgz')
  New-Item -ItemType Directory -Path (Join-Path $tmp 'new') | Out-Null
  tar -xzf (Join-Path $tmp 'pkg.tgz') -C (Join-Path $tmp 'new') --strip-components=1
  if (-not (Test-Path (Join-Path $tmp 'new\setup.js'))) { throw 'the download does not look like claude-accounts' }
  if (Test-Path $share) { Remove-Item -Recurse -Force $share }
  Move-Item (Join-Path $tmp 'new') $share
} finally { Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue }
& node (Join-Path $share 'setup.js') install @args
