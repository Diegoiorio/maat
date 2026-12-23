# Test of install.ps1 with a fake VS Code and Git and fake Releases on file:// (no network, no real VS Code).
# Usage: powershell -NoProfile -ExecutionPolicy Bypass -File tools/test-install.ps1   (exit code = failures)
$ErrorActionPreference = 'Stop'
$script = (Resolve-Path (Join-Path $PSScriptRoot '..\install.ps1')).Path
$d = Join-Path $env:TEMP ("ms-ps1-" + [guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory $d | Out-Null
$zip = [byte[]](0x50, 0x4B, 3, 4, 65, 66)
function Asset($ver, $bytes) { $p = Join-Path $d "download\studio-v$ver"; New-Item -ItemType Directory $p -Force | Out-Null; $f = Join-Path $p 'maat-studio.vsix'; [IO.File]::WriteAllBytes($f, $bytes); return ([Uri]$f).AbsoluteUri }
function Feed($name, $items) { $f = Join-Path $d $name; [IO.File]::WriteAllText($f, (ConvertTo-Json @($items) -Depth 5)); return ([Uri]$f).AbsoluteUri }
function Rel($tag, $url) { @{ tag_name = $tag; draft = $false; assets = @(@{ name = 'maat-studio.vsix'; browser_download_url = $url }) } }
$log = Join-Path $d 'code.log'
$code = Join-Path $d 'code-finto.cmd'
[IO.File]::WriteAllText($code, "@echo off`r`necho ARGS %*>> `"$log`"`r`nif `"%1`"==`"--install-extension`" copy /y %2 `"$d\installato.vsix`" >nul`r`n")
$gitNew = Join-Path $d 'git-nuovo.cmd'; [IO.File]::WriteAllText($gitNew, "@echo git version 2.47.1.windows.1`r`n")
$gitOld = Join-Path $d 'git-vecchio.cmd'; [IO.File]::WriteAllText($gitOld, "@echo git version 2.30.0.windows.2`r`n")

function Run($envs) {
  Remove-Item $log, "$d\installato.vsix" -ErrorAction SilentlyContinue
  $base = @{ MAAT_STUDIO_CODE = $code; MAAT_STUDIO_GIT = $gitNew; MAAT_STUDIO_NO_OPEN = '1'; MAAT_STUDIO_YES = '0'; MAAT_STUDIO_NO_WINGET = '1'; MAAT_STUDIO_VSIX = ''; MAAT_STUDIO_RELEASES_URL = '' }
  foreach ($k in $envs.Keys) { $base[$k] = $envs[$k] }
  foreach ($k in $base.Keys) { Set-Item "env:$k" $base[$k] }
  # come lo userebbe una persona: il testo dello script passato a iex
  $out = (powershell -NoProfile -Command "Get-Content -Raw '$script' | Invoke-Expression" | Out-String)
  $l = if (Test-Path $log) { @(Get-Content $log) } else { @() }
  return @{ out = $out; log = @($l) }
}
$fail = 0
function Check($cond, $what) { if ($cond) { Write-Host "ok   $what" } else { Write-Host "FAIL $what"; $script:fail++ } }

$r = Run @{ MAAT_STUDIO_RELEASES_URL = (Feed 'rel.json' @((Rel 'studio-v3.2.0' (Asset '3.2.0' $zip)), (Rel 'v9.0.0' (Asset '9.0.0' $zip)), (Rel 'studio-v3.10.0' (Asset '3.10.0' $zip)))) }
Check ($r.out -match 'Downloading Maat Studio 3\.10\.0') 'sceglie la 3.10.0'
Check ($r.out -match 'Maat Studio 3\.10\.0: installed') 'installata'
Check ($r.out -match 'Git: 2\.47\.1') 'Git riconosciuto'
Check ($r.log.Count -eq 1 -and $r.log[0] -match '^ARGS --install-extension .*maat-studio-3\.10\.0\.vsix --force') "VS Code chiamato una volta ($($r.log -join ' | '))"
Check ((Test-Path "$d\installato.vsix") -and ([IO.File]::ReadAllBytes("$d\installato.vsix").Length -eq 6)) 'il pacchetto arriva intero'

$local = Join-Path $d 'mio.vsix'; [IO.File]::WriteAllBytes($local, $zip)
$r = Run @{ MAAT_STUDIO_VSIX = $local; MAAT_STUDIO_GIT = $gitOld; MAAT_STUDIO_NO_OPEN = '' }
Check ($r.out -match 'Warning: Git 2\.30\.0 is older than 2\.38\.0') 'Git vecchio: avviso'
Check ($r.out -notmatch 'Downloading') 'pacchetto locale: niente download'
Check ($r.log.Count -eq 2 -and $r.log[1] -eq 'ARGS ') "alla fine apre VS Code ($($r.log -join ' | '))"

$r = Run @{ MAAT_STUDIO_RELEASES_URL = (Feed 'rotta.json' @((Rel 'studio-v5.0.0' (Asset '5.0.0' ([Text.Encoding]::ASCII.GetBytes('<html>404</html>')))))) }
Check ($r.out -match 'not a \.vsix package') 'pacchetto rotto: rifiutato'
Check ($r.log.Count -eq 0) 'pacchetto rotto: niente installato'
$r = Run @{ MAAT_STUDIO_RELEASES_URL = (Feed 'vuota.json' @()) }
Check ($r.out -match 'No Maat Studio release found') 'nessuna release: lo dice'
$r = Run @{ MAAT_STUDIO_CODE = (Join-Path $d 'non-esiste.cmd'); MAAT_STUDIO_VSIX = $local }
Check ($r.log.Count -eq 0 -and $r.out -match 'VS Code is needed') 'VS Code assente: lo dice e non installa'

Remove-Item -Recurse -Force $d
Write-Host "failures: $fail"
exit $fail
