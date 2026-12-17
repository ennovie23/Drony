# Windows x64, MediaMTX v1.15.5 from the upstream GitHub release.
$ErrorActionPreference = 'Stop'
$destination = Join-Path $PSScriptRoot '../.dji-tools'
$null = New-Item -ItemType Directory -Path $destination -Force
$zip = Join-Path $destination 'mediamtx_v1.15.5_windows_amd64.zip'
Invoke-WebRequest -Uri 'https://github.com/bluenviron/mediamtx/releases/download/v1.15.5/mediamtx_v1.15.5_windows_amd64.zip' -OutFile $zip
if ((Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash -ne '19CD9D1FBB76225380859109175B7547D2E68B4B70858BE4FA565604743ACF8D') {
    throw 'Receiver checksum mismatch'
}
Expand-Archive -LiteralPath $zip -DestinationPath $destination -Force
Write-Output "Receiver installed in $destination"
