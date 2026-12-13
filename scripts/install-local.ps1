$ErrorActionPreference = "Stop"

$RepoRoot = Split-Path -Parent $PSScriptRoot
$ReleaseDir = Join-Path $RepoRoot "target\release"
$CliSrc = Join-Path $ReleaseDir "nei-cli.exe"
$DesktopSrc = Join-Path $ReleaseDir "nei-desktop.exe"

if (-not (Test-Path $CliSrc)) {
    throw "Missing release binary: $CliSrc. Run 'cargo build --release -p nei-cli' first."
}
if (-not (Test-Path $DesktopSrc)) {
    throw "Missing release binary: $DesktopSrc. Run 'pnpm tauri build' first."
}

$InstallDir = Join-Path $env:LOCALAPPDATA "NEI\bin"
New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null

Copy-Item -Path $CliSrc -Destination (Join-Path $InstallDir "nei-cli.exe") -Force
Copy-Item -Path $DesktopSrc -Destination (Join-Path $InstallDir "nei-desktop.exe") -Force

$LauncherPath = Join-Path $InstallDir "nei.cmd"
$LauncherContent = "@echo off`r`nstart `"`" `"%~dp0nei-desktop.exe`" %*`r`n"
[System.IO.File]::WriteAllText($LauncherPath, $LauncherContent, [System.Text.Encoding]::ASCII)

$UserPath = [Environment]::GetEnvironmentVariable("Path", "User")
$Entries = @()
if ($UserPath) {
    $Entries = $UserPath -split ";" | ForEach-Object { $_.Trim() } | Where-Object { $_ -ne "" }
}

$AlreadyPresent = $Entries | Where-Object { $_.TrimEnd("\") -ieq $InstallDir.TrimEnd("\") }
if (-not $AlreadyPresent) {
    $UpdatedEntries = @($Entries) + @($InstallDir)
    $NewPath = $UpdatedEntries -join ";"
    [Environment]::SetEnvironmentVariable("Path", $NewPath, "User")
    Write-Output "Added '$InstallDir' to User PATH."
} else {
    Write-Output "'$InstallDir' is already present in User PATH."
}

Write-Output "Installed nei-cli.exe, nei-desktop.exe, and nei.cmd to '$InstallDir'."
