$ErrorActionPreference = 'Stop'
$root = Join-Path $PSScriptRoot '../../.wrangler/continuity'
$credential = Import-Clixml (Join-Path $root 'key.xml')
$headers = @{Authorization = 'Bearer ' + $credential.GetNetworkCredential().Password}
$origin = 'https://calculatorai-qa-continuity.fzaza555gg.workers.dev'
foreach ($name in 'p32','p42') {
    $cursor = ''
    $history = [ordered]@{}
    do {
        $uri = "$origin/$($name)?after=$([uri]::EscapeDataString($cursor))"
        $page = Invoke-RestMethod -Uri $uri -Headers $headers -MaximumRedirection 0 -TimeoutSec 20
        $keys = @($page.slots.psobject.Properties | ForEach-Object { $_.Name })
        foreach ($key in $keys) {
            if ($key -notmatch '^slot/[0-9]{5}$' -or $history.Contains($key)) { throw "Invalid slot in $name" }
            $history[$key] = $page.slots.$key
            $cursor = $key
        }
    } while ($keys.Count -eq 100)
    $summary = [ordered]@{run=$page.run;next=$page.next;slots=$history}
    $summary | ConvertTo-Json -Depth 10 -Compress | Set-Content -Encoding utf8NoBOM (Join-Path $root "$name.json")
    "$name $($history.Count) / $($page.run.count) slots, next $($page.next)"
}
