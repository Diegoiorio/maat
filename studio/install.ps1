# Maat Studio (beta): installs the VS Code extension, offering VS Code and Git if they are missing.
# Claude Code, the sign-in and Maat are handled by the extension's Welcome page on first start.
#
#   irm https://raw.githubusercontent.com/Diegoiorio/maat/main/studio/install.ps1 | iex
#
# Optional environment variables:
#   MAAT_STUDIO_YES=1       answer "yes" to every question (unattended install); 0 answers "no" to all
#   MAAT_STUDIO_NO_OPEN=1   do not open VS Code at the end
#   MAAT_STUDIO_VSIX=...    install this .vsix (path or URL) instead of the latest release
& {
  $ErrorActionPreference = 'Stop'
  $Repo = 'Diegoiorio/maat'
  $MinGit = [version]'2.38.0'
  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor 3072

  function Say([string]$t) { Write-Host "  $t" }
  function Ask([string]$q) {
    if ($env:MAAT_STUDIO_YES -eq '1') { return $true }
    if ($env:MAAT_STUDIO_YES -eq '0') { return $false }
    if (-not [Environment]::UserInteractive) { return $false }
    try { $a = Read-Host "  $q [Y/n]" } catch { return $false }
    return ($a -eq '' -or $a -match '^[yYsS]')
  }
  function Refresh-Path { $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User') }
  function Find-Code {
    if ($env:MAAT_STUDIO_CODE) { if (Test-Path $env:MAAT_STUDIO_CODE) { return $env:MAAT_STUDIO_CODE } else { return $null } }
    $c = Get-Command code.cmd -ErrorAction SilentlyContinue
    if ($c) { return $c.Source }
    foreach ($p in @("$env:LOCALAPPDATA\Programs\Microsoft VS Code\bin\code.cmd", "$env:ProgramFiles\Microsoft VS Code\bin\code.cmd", "${env:ProgramFiles(x86)}\Microsoft VS Code\bin\code.cmd")) {
      if ($p -and (Test-Path $p)) { return $p }
    }
    return $null
  }
  function Git-Version {
    $g = if ($env:MAAT_STUDIO_GIT) { $env:MAAT_STUDIO_GIT } else { 'git' }
    try { $out = & $g --version } catch { return $null }
    if ("$out" -match '(\d+)\.(\d+)\.(\d+)') { return [version]"$($Matches[1]).$($Matches[2]).$($Matches[3])" }
    return $null
  }
  $winget = [bool](Get-Command winget -ErrorAction SilentlyContinue) -and -not $env:MAAT_STUDIO_NO_WINGET

  Write-Host ''
  Write-Host '  Maat Studio (beta) - installation'
  Write-Host ''
  Say 'This checks VS Code and Git (and offers to install them with winget if they are missing),'
  Say 'downloads the latest Maat Studio release and installs it into VS Code. Nothing else changes.'
  Write-Host ''

  # 1. VS Code
  $code = Find-Code
  if (-not $code) {
    if ($winget -and (Ask 'VS Code is not installed. Install it now with winget?')) {
      winget install -e --id Microsoft.VisualStudioCode --accept-source-agreements --accept-package-agreements
      Refresh-Path
      $code = Find-Code
    }
    if (-not $code) { Say 'VS Code is needed: install it from https://code.visualstudio.com and run this command again.'; return }
  }
  Say "VS Code: ok"

  # 2. Git (needed for worktrees and merge simulation)
  $gv = Git-Version
  if (-not $gv -or $gv -lt $MinGit) {
    $what = if ($gv) { "Git $gv is older than $MinGit." } else { 'Git is not installed.' }
    if ($winget -and (Ask "$what Install the latest Git with winget?")) {
      winget install -e --id Git.Git --accept-source-agreements --accept-package-agreements
      Refresh-Path
      $gv = Git-Version
    }
    if (-not $gv -or $gv -lt $MinGit) { Say "Warning: $what Maat Studio needs Git $MinGit or later (https://git-scm.com)." }
  }
  if ($gv -and $gv -ge $MinGit) { Say "Git: $gv" }

  # 3. The extension package: the latest studio-v* release, or the one given
  $src = $env:MAAT_STUDIO_VSIX
  $ver = ''
  if (-not $src) {
    $api = if ($env:MAAT_STUDIO_RELEASES_URL) { $env:MAAT_STUDIO_RELEASES_URL } else { "https://api.github.com/repos/$Repo/releases?per_page=30" }
    $rels = Invoke-RestMethod -Uri $api -Headers @{ 'User-Agent' = 'maat-studio-installer' }
    $best = $null
    foreach ($r in @($rels)) {
      if ($r.draft -or -not ($r.tag_name -match '^studio-v(\d+\.\d+\.\d+)$')) { continue }
      $v = [version]$Matches[1]
      $a = @($r.assets) | Where-Object { $_.name -like '*.vsix' } | Select-Object -First 1
      if ($a -and (-not $best -or $v -gt $best.v)) { $best = @{ v = $v; url = $a.browser_download_url } }
    }
    if (-not $best) { Say "No Maat Studio release found on https://github.com/$Repo/releases"; return }
    $src = $best.url; $ver = " $($best.v)"
  }
  $file = Join-Path $env:TEMP "maat-studio$($ver -replace ' ', '-').vsix"
  if ($src -match '^(https?|file):') { Say "Downloading Maat Studio$ver..."; Invoke-WebRequest -Uri $src -OutFile $file -UseBasicParsing -Headers @{ 'User-Agent' = 'maat-studio-installer' } }
  else { Copy-Item -LiteralPath $src -Destination $file -Force }
  $head = [IO.File]::ReadAllBytes($file)
  if ($head.Length -lt 4 -or $head[0] -ne 0x50 -or $head[1] -ne 0x4B) { Say 'The downloaded file is not a .vsix package: try again later.'; return }

  # 4. Install it
  & $code --install-extension $file --force | Out-Host
  if ($LASTEXITCODE -ne 0) { Say "VS Code could not install the extension (exit code $LASTEXITCODE)."; return }
  Say "Maat Studio${ver}: installed"
  Write-Host ''
  Say 'Next, in VS Code (it opens now):'
  Say '  1. The Maat Studio Setup page opens by itself (if not: Ctrl+Shift+P > "Maat Studio: Open").'
  Say '  2. Press "Set up Claude Code automatically" ("Configura automaticamente" in Italian): it installs'
  Say '     Claude Code and Maat and only asks you to sign in to Claude in the browser.'
  Say '  3. Press "New spec" and write what you want. Stuck? Press F1 in the panel for the Help.'
  Write-Host ''
  if (-not $env:MAAT_STUDIO_NO_OPEN) { & $code | Out-Null }
}
