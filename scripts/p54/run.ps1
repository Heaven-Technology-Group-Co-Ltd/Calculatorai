param([switch]$Small,[switch]$Pilot)
$ErrorActionPreference = 'Stop'
$workspace = Resolve-Path (Join-Path $PSScriptRoot '../..')
Push-Location $workspace
try {
    $credential = Import-Clixml '.wrangler/p54/key.xml'
    $env:P54_CONTROL = $credential.GetNetworkCredential().Password
    $env:P54_SERIAL = '1'
    $env:P54_SMALL = if ($Small) { '1' } else { '0' }
    $env:P54_FULL = if ($Pilot) { '0' } else { '1' }
    node scripts/p52/tests/local.mjs --integrated
    if ($LASTEXITCODE) { throw 'Incomplete comparison. Inspect the P5.4 diagnostics.' }
    if (!$Pilot) {
        $options = if ($Small) { @('--small') } else { @() }
        node scripts/p54/report.mjs @options
        if ($LASTEXITCODE) { throw 'Invalid results' }
    }
} finally {
    Remove-Item Env:P54_CONTROL,Env:P54_SMALL,Env:P54_SERIAL,Env:P54_FULL -ErrorAction SilentlyContinue
    Pop-Location
}
