# Downloads the pinned gitleaks binary into src-tauri/binaries/tools/
# (gitignored build artifact, bundled with the desktop app). Idempotent:
# exits immediately when the binary and its license are already present.
$ErrorActionPreference = 'Stop'

$Version = '8.30.1'
$ExpectedSha256 = 'd29144deff3a68aa93ced33dddf84b7fdc26070add4aa0f4513094c8332afc4e'
$PackageDir = Split-Path -Parent $PSScriptRoot
$ToolsDir = Join-Path $PackageDir 'src-tauri\binaries\tools'
$ExePath = Join-Path $ToolsDir 'gitleaks.exe'
$LicensePath = Join-Path $ToolsDir 'GITLEAKS-LICENSE.txt'

# Only the complete installation is a fast path: restore either missing
# artifact instead of skipping setup because the executable exists.
if ((Test-Path $ExePath) -and (Test-Path $LicensePath)) {
  Write-Output "gitleaks already present at $ExePath"
  exit 0
}

New-Item -ItemType Directory -Force -Path $ToolsDir | Out-Null
$ZipPath = Join-Path $env:TEMP "gitleaks-$Version-windows-x64.zip"
$Url = "https://github.com/gitleaks/gitleaks/releases/download/v$Version/gitleaks_${Version}_windows_x64.zip"

Write-Output "Downloading gitleaks $Version from GitHub releases..."
Invoke-WebRequest -Uri $Url -OutFile $ZipPath

$ActualSha256 = (Get-FileHash -Algorithm SHA256 -Path $ZipPath).Hash.ToLowerInvariant()
if ($ActualSha256 -ne $ExpectedSha256) {
  Remove-Item -Force $ZipPath
  throw "gitleaks archive checksum mismatch: expected $ExpectedSha256, got $ActualSha256"
}

$ExpandDir = Join-Path $env:TEMP "gitleaks-$Version-extract"
if (Test-Path $ExpandDir) { Remove-Item -Recurse -Force $ExpandDir }
New-Item -ItemType Directory -Force -Path $ExpandDir | Out-Null
Expand-Archive -Force $ZipPath -DestinationPath $ExpandDir

Copy-Item -Force (Join-Path $ExpandDir 'gitleaks.exe') $ExePath
$License = Get-ChildItem $ExpandDir -Filter 'LICENSE*' | Select-Object -First 1
if ($License) {
  Copy-Item -Force $License.FullName $LicensePath
}

Write-Output "gitleaks $Version installed to $ToolsDir"
