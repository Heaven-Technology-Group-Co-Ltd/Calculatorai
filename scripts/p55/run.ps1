param([ValidateSet('http','wire','wire-report','heap')][string]$Mode='http')
$ErrorActionPreference='Stop'
$previous = @{}
foreach ($key in 'P55_CONTROL','P55_WIRE','P54_SERIAL','P54_FULL','P54_SMALL') {
    $previous[$key] = [Environment]::GetEnvironmentVariable($key)
}
Push-Location (Resolve-Path (Join-Path $PSScriptRoot '../..'))
function Invoke-Measurement([string[]]$Parameters) {
    node @Parameters
    if ($LASTEXITCODE) { throw 'Incomplete P5.5 run' }
}
try {
    if ($Mode -eq 'heap') {
        foreach ($run in 1,2,3) {
            foreach ($arm in 'before','after') { Invoke-Measurement @('scripts/p55/heap.mjs',$arm,$run) }
        }
        return
    }
    $phase = if ($Mode -like 'wire*') { 'p55-wire' } else { 'p55' }
    $env:P55_CONTROL=(Import-Clixml ".wrangler/$phase/key.xml").GetNetworkCredential().Password
    if ($Mode -like 'wire*') {
        $env:P55_WIRE='1'
        $env:P54_SERIAL='1'
        $env:P54_FULL='1'
        $env:P54_SMALL='0'
        if ($Mode -eq 'wire-report') {
            Invoke-Measurement @('scripts/p52/tests/local.mjs','--integrated','--report-only')
            Invoke-Measurement @('scripts/p54/report.mjs','--p55-wire','--append-report')
            return
        }
        Invoke-Measurement @('scripts/p52/tests/local.mjs','--integrated')
        Invoke-Measurement @('scripts/p54/report.mjs','--p55-wire')
        return
    }
    Invoke-Measurement @('scripts/p55/measure.mjs','pilot')
    Start-Sleep -Seconds 3
    Invoke-Measurement @('scripts/p55/measure.mjs','stats')
    Copy-Item .wrangler/p55/stats.json .wrangler/p55/mixed-stats.json
    Invoke-Measurement @('scripts/p55/measure.mjs','others')
    Start-Sleep -Seconds 10
    Invoke-Measurement @('scripts/p55/measure.mjs','stats')
} finally {
    foreach ($key in $previous.Keys) {
        [Environment]::SetEnvironmentVariable($key,$previous[$key])
    }
    Pop-Location
}
