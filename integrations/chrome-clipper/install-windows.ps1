param(
  [Parameter(Mandatory = $true)]
  [string]$ExtensionId,

  [ValidateSet('chrome', 'edge', 'both')]
  [string]$Browser = 'both',

  [string]$HostScript = '',
  [string]$NodePath = ''
)

$ErrorActionPreference = 'Stop'

if ($ExtensionId -notmatch '^[a-p]{32}$') {
  throw "Invalid Chrome/Edge extension ID '$ExtensionId'. Copy the 32-character ID from chrome://extensions or edge://extensions."
}

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$repoRoot = Resolve-Path (Join-Path $scriptDir '..\..')

if (-not $HostScript) {
  $installedHost = Join-Path $env:LOCALAPPDATA 'Programs\Hushmark\resources\clipper\hushmark-clipper-host.mjs'
  $repoBuiltHost = Join-Path $repoRoot 'out\clipper\hushmark-clipper-host.mjs'
  $shimHost = Join-Path $scriptDir 'native-host\hushmark-clipper-host.mjs'
  if (Test-Path $installedHost) {
    $HostScript = $installedHost
  } elseif (Test-Path $repoBuiltHost) {
    $HostScript = $repoBuiltHost
  } elseif (Test-Path $shimHost) {
    $HostScript = $shimHost
  } else {
    throw 'Could not locate hushmark-clipper-host.mjs. Run "npm run build" or install Hushmark first.'
  }
}

$HostScript = (Resolve-Path $HostScript).Path
$stateDir = Join-Path $env:LOCALAPPDATA 'Hushmark\clipper'
New-Item -ItemType Directory -Force -Path $stateDir | Out-Null

$cmdPath = Join-Path $stateDir 'hushmark-clipper-host.cmd'
$manifestPath = Join-Path $stateDir 'ch.glm.hushmark.clipper.json'
$hushmarkExe = Join-Path $env:LOCALAPPDATA 'Programs\Hushmark\Hushmark.exe'

if ($NodePath) {
  $resolvedNode = (Resolve-Path $NodePath).Path
  $launcherLine = "`"$resolvedNode`" `"$HostScript`" %*"
  $cmdBody = "@echo off`r`nchcp 65001 >nul`r`n$launcherLine`r`n"
} elseif (Test-Path $hushmarkExe) {
  $cmdBody = "@echo off`r`nchcp 65001 >nul`r`nset ELECTRON_RUN_AS_NODE=1`r`n`"$hushmarkExe`" `"$HostScript`" %*`r`n"
} else {
  $nodeCmd = Get-Command node -ErrorAction SilentlyContinue
  if (-not $nodeCmd) {
    throw 'Neither installed Hushmark.exe nor node.exe on PATH was found. Pass -NodePath <path-to-node.exe>.'
  }
  $cmdBody = "@echo off`r`nchcp 65001 >nul`r`n`"$($nodeCmd.Source)`" `"$HostScript`" %*`r`n"
}

[System.IO.File]::WriteAllText($cmdPath, $cmdBody, (New-Object System.Text.UTF8Encoding $false))

$manifest = @{
  name = 'ch.glm.hushmark.clipper'
  description = 'Hushmark Web Clipper Native Messaging Host'
  path = $cmdPath
  type = 'stdio'
  allowed_origins = @("chrome-extension://$ExtensionId/")
} | ConvertTo-Json -Depth 3

[System.IO.File]::WriteAllText($manifestPath, $manifest, (New-Object System.Text.UTF8Encoding $false))

$regTargets = @()
if ($Browser -eq 'chrome' -or $Browser -eq 'both') {
  $regTargets += 'HKCU:\Software\Google\Chrome\NativeMessagingHosts\ch.glm.hushmark.clipper'
}
if ($Browser -eq 'edge' -or $Browser -eq 'both') {
  $regTargets += 'HKCU:\Software\Microsoft\Edge\NativeMessagingHosts\ch.glm.hushmark.clipper'
}

foreach ($regKey in $regTargets) {
  New-Item -Path $regKey -Force | Out-Null
  Set-ItemProperty -Path $regKey -Name '(default)' -Value $manifestPath
  Write-Host "Registered Native Messaging host at $regKey -> $manifestPath"
}
