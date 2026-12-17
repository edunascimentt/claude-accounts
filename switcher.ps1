# Claude account switcher (PowerShell) — edunascimentt.dev
# Thin wrapper; all logic lives in acctinfo.js (Node).
$script:CADir  = Join-Path $HOME '.claude-accounts'
$script:CAReg  = Join-Path $script:CADir 'profiles.json'
$script:CAInfo = Join-Path $script:CADir 'acctinfo.js'
# Which command opens the picker. 'claude' (default) overrides the bare `claude`
# command; anything else (e.g. 'cc') leaves `claude` native. Set by the installer.
$CA_CMD = 'claude'
$script:CACfg = Join-Path $script:CADir 'config.ps1'
if (Test-Path $script:CACfg) { . $script:CACfg }

function _ca_node { [bool](Get-Command node -ErrorAction SilentlyContinue) }

function _ca_launch([string]$dir, $rest) {
    $old = $env:CLAUDE_CONFIG_DIR; $had = Test-Path Env:CLAUDE_CONFIG_DIR
    try {
        if ($dir -eq 'DEFAULT') { if ($had) { Remove-Item Env:CLAUDE_CONFIG_DIR } }
        else { $env:CLAUDE_CONFIG_DIR = $dir }
        & claude.exe @rest
    } finally {
        if ($had) { $env:CLAUDE_CONFIG_DIR = $old }
        elseif (Test-Path Env:CLAUDE_CONFIG_DIR) { Remove-Item Env:CLAUDE_CONFIG_DIR }
    }
}

function _ca_pick {
    if (-not (_ca_node)) { Write-Host '  Node.js required for the account picker. Install: https://nodejs.org' -ForegroundColor Yellow; return }
    $dir = "$(& node $script:CAInfo ui $script:CAReg)".Trim()
    if ($dir) { _ca_launch $dir @() } else { Write-Host "    $([char]27)[38;2;138;138;138mcancelled$([char]27)[0m" }
}

# The primary account's launch dir ('DEFAULT' when there is none, or without node).
function _ca_primary {
    $d = ''
    if (_ca_node) { $d = "$(& node $script:CAInfo primary $script:CAReg 2>$null)".Trim() }
    if ($d) { $d } else { 'DEFAULT' }
}

# Bare command -> picker; command + args -> the primary account (native claude).
function _ca_entry {
    if ($args.Count -gt 0) { _ca_launch (_ca_primary) $args; return }
    _ca_pick
}

# Bind the entry to the configured name. CA_CMD is installer-sanitised.
Invoke-Expression "function global:$CA_CMD { _ca_entry @args }"

function claude-add {
    param([string]$Name)
    if (-not (_ca_node)) { Write-Host '  Node.js required.' -ForegroundColor Yellow; return }
    if (-not $Name) { $Name = Read-Host '  new account name' }
    if (-not $Name) { Write-Host '  cancelled'; return }
    Write-Host '  creating account…' -ForegroundColor DarkGray
    $dir = "$(& node $script:CAInfo add $script:CAReg $Name $HOME)".Trim()
    if (-not $dir) { Write-Host '  failed to create account' -ForegroundColor Red; return }
    Write-Host "  added '$Name'  ->  $dir" -ForegroundColor Green
    Write-Host '  launching (log in with this account)…' -ForegroundColor DarkGray
    _ca_launch $dir @()
}

function claude-acct { if (_ca_node) { & node $script:CAInfo status $script:CAReg } }

function claude-use {
    param([Parameter(Mandatory)][string]$Key)
    $dir = "$(& node $script:CAInfo dir $script:CAReg $Key)".Trim()
    if ($dir) { _ca_launch $dir @($args) } else { Write-Host "  no account: $Key" -ForegroundColor Red }
}

# Remove an account from the list. Any account, the default one included.
# -Purge also deletes its files (the engine does that, with safety checks).
function claude-rm {
    param([Parameter(Mandatory)][string]$Key, [switch]$Purge)
    if (-not (_ca_node)) { Write-Host '  Node.js required.' -ForegroundColor Yellow; return }
    $extra = @(); if ($Purge) { $extra = @('--purge') }
    $dir = "$(& node $script:CAInfo remove $script:CAReg $Key @extra)".Trim()
    if ($LASTEXITCODE -ne 0) { return }
    if (-not $dir) { Write-Host "  no account: $Key" -ForegroundColor Yellow; return }
    if ($Purge) { Write-Host "  removed '$Key' (config dir deleted, its memory is kept in ~/.memory-os)" -ForegroundColor Green }
    else { Write-Host "  removed '$Key' (files kept at $dir)" -ForegroundColor Green }
}

# The account in ~/.claude. It may have been removed from the list.
function claude-personal {
    if ((_ca_node) -and -not ((& node $script:CAInfo list $script:CAReg 2>$null) -split "`n" | Where-Object { $_.Trim() -eq 'DEFAULT' })) {
        Write-Host '  the default account (~/.claude) is not in your list any more.' -ForegroundColor Yellow
        Write-Host '  Use claude-use <name>, or bring it back: run the picker, press s, then restore account.'
        return
    }
    _ca_launch 'DEFAULT' $args
}
function claude-work { claude-use 'work' @args }
Set-Alias cpers claude-personal
Set-Alias cwork claude-work
