$ErrorActionPreference = 'Stop'
$root = Join-Path $PSScriptRoot '../../.wrangler/p32'
$credential = Import-Clixml (Join-Path $root 'control.xml')
$headers = @{Authorization = 'Bearer ' + $credential.GetNetworkCredential().Password}
$lab = 'https://calculatorai-staging-p32.fzaza555gg.workers.dev/__lab'
$stations = 'publisher','apac-se','apac-ne','apac','oc','wnam','enam','weur','eeur'
foreach ($station in $stations) {
    $cursor = ''
    $history = [ordered]@{}
    do {
        $uri = "$($lab)?station=$station&after=$([uri]::EscapeDataString($cursor))"
        $page = Invoke-RestMethod -Uri $uri -Headers $headers -MaximumRedirection 0 -TimeoutSec 30
        $keys = @($page.slots.psobject.Properties | ForEach-Object { $_.Name })
        foreach ($key in $keys) {
            if ($key -notmatch '^slot/[0-9]{5}$' -or $history.Contains($key)) { throw "Unexpected slot in $station" }
            $history[$key] = $page.slots.$key
            $cursor = $key
        }
    } while ($keys.Count -eq 400)
    $export = [ordered]@{station=$station;next=$page.next;slots=$history}
    $export | ConvertTo-Json -Depth 8 -Compress | Set-Content -Encoding utf8NoBOM (Join-Path $root "$station.json")
    "$station $($history.Count) slots, next $($page.next)"
}
node (Join-Path $PSScriptRoot 'report.mjs')
if ($LASTEXITCODE -ne 0) { throw 'P3.2 report failed' }
node (Join-Path $PSScriptRoot 'export.mjs')
if ($LASTEXITCODE -ne 0) { throw 'P3.2 export failed' }
