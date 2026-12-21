$ErrorActionPreference = "Stop"
$previousZone = $env:TZ
$previousVariant = $env:P51_VARIANT
try {
    $env:TZ = "Asia/Bangkok"
    foreach ($trial in 1..3) {
        $order = if ($trial -eq 2) { "after", "before" } else { "before", "after" }
        foreach ($variant in $order) {
            $env:P51_VARIANT = $variant
            pnpm exec vitest run --config scripts/p51/vitest.config.mjs
            if ($LASTEXITCODE) { throw "Benchmark failed for $variant trial $trial" }
            Copy-Item ".wrangler/p51/$variant.json" ".wrangler/p51/$variant-$trial.json"
        }
    }
    node scripts/p51/report.mjs
    if ($LASTEXITCODE) { throw "Benchmark comparison failed" }
} finally {
    $env:TZ = $previousZone
    $env:P51_VARIANT = $previousVariant
}
