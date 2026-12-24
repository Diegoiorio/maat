# End-to-end tests of Maat Studio in a REAL VS Code, with fake agents and a throwaway profile (see extension/test-e2e/README.md).
# Usage: powershell -NoProfile -ExecutionPolicy Bypass -File tools/e2e.ps1 [-Work <dir>] [-Code <Code.exe>] [-Only <regex>] [-TimeoutSec 600]
#        add -Panel to also build the level-2 fixtures and the static panel pages (no VS Code window for that part).
#        -PrivateCopy <dir>: run a private copy of the installed VS Code, made in <dir> the first time (about 1 GB). Needed
#        while the installed VS Code has an update waiting («Code is currently being updated»): the copy uses its own
#        update mutex name. The installation itself is never changed.
# Needs Python 3 (the console relay of the fake agents, test-e2e/agents/relay.py), like tools/build-vsix.py.
# Exit code: number of failed tests (0 = all green); 90+ = the harness itself could not run.
param(
  [string]$Work = '',
  [string]$Code = '',
  [string]$Only = '',
  [int]$TimeoutSec = 600,
  [int]$StepMs = 1200,
  [string]$PrivateCopy = '',
  [string]$Python = '',
  [switch]$Panel,
  [switch]$Keep
)
$ErrorActionPreference = 'Stop'
$ext = (Resolve-Path (Join-Path $PSScriptRoot '..\extension')).Path
if (-not $Code) { $Code = Join-Path $env:LOCALAPPDATA 'Programs\Microsoft VS Code\Code.exe' }
if (-not (Test-Path $Code)) { Write-Host "VS Code not found: $Code (use -Code)"; exit 91 }
if ($PrivateCopy) {
  $copyExe = Join-Path $PrivateCopy 'Code.exe'
  if (-not (Test-Path $copyExe)) {
    $inst = Split-Path $Code
    $cli = Get-Content -Raw (Join-Path $inst 'bin\code.cmd')
    $m = [regex]::Match($cli, '\\([0-9a-f]{10})\\resources\\app\\out\\cli\.js')
    if (-not $m.Success) { Write-Host "Cannot find the version folder in $inst\bin\code.cmd"; exit 94 }
    $ver = $m.Groups[1].Value
    Write-Host "Making a private copy of VS Code ($ver) in $PrivateCopy"
    New-Item -ItemType Directory -Force $PrivateCopy | Out-Null
    Copy-Item (Join-Path $inst 'Code.exe') $PrivateCopy
    & robocopy.exe (Join-Path $inst $ver) (Join-Path $PrivateCopy $ver) /E /NFL /NDL /NJH /NJS /NP /MT:8 | Out-Null
    if ($LASTEXITCODE -ge 8) { Write-Host "robocopy failed ($LASTEXITCODE)"; exit 94 }
    $prod = Join-Path $PrivateCopy "$ver\resources\app\product.json"
    $txt = [IO.File]::ReadAllText($prod)
    $txt = $txt.Replace('"win32MutexName": "vscode"', '"win32MutexName": "vscodee2e"')
    [IO.File]::WriteAllText($prod, $txt, (New-Object Text.UTF8Encoding($false)))
  }
  $Code = $copyExe
}
if (-not $Python) { $Python = (& python -c "import sys; print(sys.executable)" | Out-String).Trim() }
if (-not $Python -or -not (Test-Path $Python)) { Write-Host "Python 3 not found (use -Python)"; exit 95 }
if (-not $Work) { $Work = Join-Path $env:TEMP ('maat-e2e-' + (Get-Date -Format 'yyyyMMdd-HHmmss')) }
if (Test-Path (Join-Path $Work 'results.json')) { Write-Host "Work folder already used: $Work (choose a new one)"; exit 92 }
New-Item -ItemType Directory -Force $Work | Out-Null
$Work = (Resolve-Path $Work).Path
$home2 = Join-Path $Work 'home'; $bin = Join-Path $Work 'bin'; $udd = Join-Path $Work 'user-data'; $exts = Join-Path $Work 'extensions'; $repos = Join-Path $Work 'repos'
foreach ($d in @($home2, $bin, (Join-Path $udd 'User'), $exts, $repos)) { New-Item -ItemType Directory -Force $d | Out-Null }

# Code.exe as Node (ELECTRON_RUN_AS_NODE): no separate Node installation is needed on Windows.
function Invoke-Node([string[]]$a) {
  $old = $env:ELECTRON_RUN_AS_NODE; $env:ELECTRON_RUN_AS_NODE = '1'
  try { $o = & $Code @a 2>&1 | Out-String; if ($LASTEXITCODE -ne 0) { throw "node $($a -join ' ') failed: $o" }; return $o.Trim() }
  finally { $env:ELECTRON_RUN_AS_NODE = $old }
}
$scenario = Join-Path $ext 'test-e2e\lib\scenario.js'
$null = Invoke-Node @($scenario, 'home', $home2)
$repo = Invoke-Node @($scenario, 'repo', (Join-Path $repos 'p1'), 'shop')

# Fake agents and a «node» shim, as .cmd files that run Code.exe as Node.
$fake = Join-Path $ext 'test-e2e\agents\fake-agent.js'
$relay = Join-Path $ext 'test-e2e\agents\relay.py'
function Write-Cmd($name, $body) { [IO.File]::WriteAllText((Join-Path $bin $name), "@echo off`r`n" + $body + "`r`n", [Text.Encoding]::ASCII) }
Write-Cmd 'claude.cmd' "set MAAT_E2E_ENGINE=claude`r`n`"$Python`" `"$relay`" `"$Code`" `"$fake`" %*"
Write-Cmd 'codex.cmd' "set MAAT_E2E_ENGINE=codex`r`n`"$Python`" `"$relay`" `"$Code`" `"$fake`" %*"
Write-Cmd 'node.cmd' "set ELECTRON_RUN_AS_NODE=1`r`n`"$Code`" %*"
$claude = Join-Path $bin 'claude.cmd'; $codex = Join-Path $bin 'codex.cmd'

# Throwaway profile: only these settings, no other extension.
$settings = [ordered]@{
  'maatStudio.claudePath' = $claude; 'maatStudio.codexPath' = $codex; 'maatStudio.taskMode' = 'maat'; 'maatStudio.language' = 'it'
  'maatStudio.updates' = $false; 'maatStudio.autoTests' = $false; 'maatStudio.notify.sound' = $false
  'security.workspace.trust.enabled' = $false; 'update.mode' = 'none'; 'extensions.autoCheckUpdates' = $false; 'extensions.autoUpdate' = $false
  'telemetry.telemetryLevel' = 'off'; 'workbench.startupEditor' = 'none'; 'workbench.tips.enabled' = $false; 'git.enabled' = $false
  'terminal.integrated.enablePersistentSessions' = $false; 'window.restoreWindows' = 'none'; 'chat.disableAIFeatures' = $true
}
[IO.File]::WriteAllText((Join-Path $udd 'User\settings.json'), ($settings | ConvertTo-Json), (New-Object Text.UTF8Encoding($false)))

$out = Join-Path $Work 'results.json'
$psi = New-Object Diagnostics.ProcessStartInfo
$psi.FileName = $Code
$psi.UseShellExecute = $false
$argv = @("--extensionDevelopmentPath=$ext", "--extensionTestsPath=$(Join-Path $ext 'test-e2e\runner.js')", "--user-data-dir=$udd", "--extensions-dir=$exts",
  '--disable-extensions', '--disable-workspace-trust', '--skip-welcome', '--skip-release-notes', '--disable-telemetry', '--new-window', $repo)
$psi.Arguments = ($argv | ForEach-Object { '"' + $_ + '"' }) -join ' '
$envs = @{
  USERPROFILE = $home2; HOME = $home2; CLAUDE_CONFIG_DIR = (Join-Path $home2 '.claude'); CODEX_HOME = (Join-Path $home2 '.codex')
  GIT_CONFIG_GLOBAL = (Join-Path $home2 '.gitconfig'); GIT_CONFIG_NOSYSTEM = '1'; GIT_TERMINAL_PROMPT = '0'
  MAAT_STUDIO_E2E = '1'; MAAT_STUDIO_NO_PATH_PROBE = '1'; MAAT_STUDIO_VSCODE_EXT_DIR = $exts; MAAT_STUDIO_UPDATE_DELAY_MS = '86400000'
  MAAT_STUDIO_NATIVE_DIR = (Join-Path $Work 'native'); MAAT_STUDIO_VOICE_DIR = (Join-Path $Work 'voice'); MAAT_STUDIO_BROWSER = ''; MAAT_STUDIO_GH = (Join-Path $bin 'no-gh.cmd')
  MAAT_E2E_OUT = $out; MAAT_E2E_WORK = $Work; MAAT_E2E_FAKE_CLAUDE = $claude; MAAT_E2E_FAKE_CODEX = $codex; MAAT_E2E_STEP_MS = "$StepMs"; MAAT_E2E_ONLY = $Only
  PATH = "$bin;$env:PATH"
}
foreach ($k in $envs.Keys) { $psi.EnvironmentVariables[$k] = [string]$envs[$k] }
foreach ($k in @('ELECTRON_RUN_AS_NODE', 'VSCODE_IPC_HOOK_CLI', 'VSCODE_PID', 'VSCODE_CWD', 'VSCODE_NLS_CONFIG', 'VSCODE_HANDLES_UNCAUGHT_ERRORS', 'ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'MAAT_STUDIO_CLAUDE_HOME', 'MAAT_STUDIO_CLAUDE_PROJECTS', 'MAAT_STUDIO_CODEX_SESSIONS')) { if ($psi.EnvironmentVariables.ContainsKey($k)) { $psi.EnvironmentVariables.Remove($k) } }

Write-Host "Maat Studio e2e: work folder $Work"
Write-Host "  repo $repo"
$t0 = Get-Date
$p = [Diagnostics.Process]::Start($psi)
Write-Host "  VS Code started (PID $($p.Id)); waiting up to $TimeoutSec s"
if (-not $p.WaitForExit($TimeoutSec * 1000)) {
  Write-Host "  timeout: stopping the VS Code started here (PID $($p.Id))"
  & taskkill.exe /PID $p.Id /T /F | Out-Null
}
Write-Host ("  VS Code closed after {0:n0} s (exit {1})" -f ((Get-Date) - $t0).TotalSeconds, $(if ($p.HasExited) { $p.ExitCode } else { '?' }))
if (-not (Test-Path $out)) { Write-Host "No results file: $out"; exit 93 }
$r = Get-Content -Raw -Encoding UTF8 $out | ConvertFrom-Json
foreach ($t in $r.tests) {
  $tag = if ($t.ok) { 'ok  ' } elseif ($t.skipped) { 'skip' } else { 'FAIL' }
  Write-Host ("{0} {1} ({2:n1} s)" -f $tag, $t.name, ($t.ms / 1000))
  if (-not $t.ok) { if ($t.skipped) { Write-Host "       $($t.skipped)" } else { Write-Host ("       " + ($t.error -split "`n")[0]) } }
}
foreach ($n in $r.notes) { Write-Host "NOTE $n" }
$failed = @($r.tests | Where-Object { -not $_.ok }).Count
Write-Host ("{0}/{1} passed, {2} not passed - details: {3}" -f @($r.tests | Where-Object { $_.ok }).Count, @($r.tests).Count, $failed, $out)

if ($Panel) {
  $pp = Join-Path $ext 'test-e2e\panel-page.js'
  Write-Host (Invoke-Node @($pp, '--work', $Work))
}
exit $failed
