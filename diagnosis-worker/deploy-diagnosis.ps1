$ErrorActionPreference = 'Stop'

$projectRoot = Split-Path -Parent $PSScriptRoot
$workerDir = $PSScriptRoot

$indexFiles = @(
    (Join-Path $projectRoot 'index.html'),
    (Join-Path $projectRoot 'www/index.html'),
    (Join-Path $projectRoot 'android/app/src/main/assets/public/index.html')
)

$swFiles = @(
    (Join-Path $projectRoot 'sw.js'),
    (Join-Path $projectRoot 'www/sw.js'),
    (Join-Path $projectRoot 'android/app/src/main/assets/public/sw.js')
)

Write-Host 'FARM MANAGER DZ - Diagnosis Worker deployment' -ForegroundColor Cyan

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    throw 'Node.js is not installed or is not in PATH.'
}
if (-not (Get-Command npx -ErrorAction SilentlyContinue)) {
    throw 'npx was not found. Check the Node.js installation.'
}

foreach ($path in ($indexFiles + $swFiles)) {
    if (-not (Test-Path -LiteralPath $path)) {
        throw "Required project file is missing: $path"
    }
}

Push-Location $workerDir
try {
    Write-Host 'Step 1: Sign in to Cloudflare.' -ForegroundColor Yellow
    & npx --yes wrangler@4 login
    if ($LASTEXITCODE -ne 0) {
        throw 'Cloudflare login failed.'
    }

    Write-Host 'Step 2: Deploy the diagnosis Worker.' -ForegroundColor Yellow
    $deployOutput = & npx --yes wrangler@4 deploy --config (Join-Path $workerDir 'wrangler.toml') 2>&1
    $deployExitCode = $LASTEXITCODE
    $deployOutput | ForEach-Object { Write-Host $_ }
    if ($deployExitCode -ne 0) {
        throw 'Worker deployment failed. Review the Wrangler output above.'
    }

    $deployText = ($deployOutput | Out-String)
    $urlMatch = [regex]::Match($deployText, 'https://[A-Za-z0-9.-]+\.workers\.dev')
    if ($urlMatch.Success) {
        $workerBaseUrl = $urlMatch.Value
    }
    else {
        $workerBaseUrl = Read-Host 'Enter the exact workers.dev URL printed by Wrangler'
    }

    $workerBaseUrl = $workerBaseUrl.Trim().TrimEnd('/')
    if ($workerBaseUrl -notmatch '^https://[A-Za-z0-9.-]+\.workers\.dev$') {
        throw 'Invalid Worker URL. It must be an HTTPS workers.dev URL.'
    }

    Write-Host 'Step 3: Store the Gemini API key as a Cloudflare secret.' -ForegroundColor Yellow
    Write-Host 'Paste the key only into the Wrangler prompt. Do not send it in chat or commit it to GitHub.' -ForegroundColor Cyan
    & npx --yes wrangler@4 secret put GEMINI_API_KEY --config (Join-Path $workerDir 'wrangler.toml')
    if ($LASTEXITCODE -ne 0) {
        throw 'GEMINI_API_KEY was not saved to Cloudflare.'
    }

    Write-Host 'Step 4: Check the Worker health endpoint.' -ForegroundColor Yellow
    $health = Invoke-RestMethod -Uri ($workerBaseUrl + '/health') -Method Get -TimeoutSec 30
    if (-not $health.ok -or -not $health.configured -or -not $health.geminiKeyValid -or -not $health.modelAvailable) {
        $detail = if ($health.message) { $health.message } else { 'Gemini key or model validation failed.' }
        throw "Gemini validation failed: $detail. Create/copy a valid key from Google AI Studio, update GEMINI_API_KEY with: npx wrangler secret put GEMINI_API_KEY --config .\wrangler.toml, then rerun this script."
    }

    $endpoint = $workerBaseUrl + '/diagnose'
    $mainIndex = $indexFiles[0]
    $content = [System.IO.File]::ReadAllText($mainIndex)
    $pattern = 'const\s+DIAGNOSIS_API_URL\s*=\s*[^;]*;'
    $urlMatches = [regex]::Matches($content, $pattern)

    if ($urlMatches.Count -ne 1) {
        throw 'Could not find exactly one DIAGNOSIS_API_URL declaration in the root index.html.'
    }

    $oldDeclaration = $urlMatches[0].Value
    $newDeclaration = "const DIAGNOSIS_API_URL = '$endpoint';"
    $content = $content.Replace($oldDeclaration, $newDeclaration)

    $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllText($mainIndex, $content, $utf8NoBom)

    Copy-Item -LiteralPath $mainIndex -Destination $indexFiles[1] -Force
    Copy-Item -LiteralPath $mainIndex -Destination $indexFiles[2] -Force

    Write-Host 'Step 5: Update and synchronize Service Worker files.' -ForegroundColor Yellow
    $sw = [System.IO.File]::ReadAllText($swFiles[0])
    if ($sw -notmatch 'farm-manager-v\d+') {
        throw 'Could not identify the Service Worker cache version in root sw.js.'
    }

    $sw = [regex]::Replace($sw, 'farm-manager-v\d+', 'farm-manager-v10', 1)
    [System.IO.File]::WriteAllText($swFiles[0], $sw, $utf8NoBom)

    Copy-Item -LiteralPath $swFiles[0] -Destination $swFiles[1] -Force
    Copy-Item -LiteralPath $swFiles[0] -Destination $swFiles[2] -Force

    Write-Host 'Worker deployment and local project linking completed.' -ForegroundColor Green
    Write-Host ("Worker URL: " + $workerBaseUrl)
    Write-Host ("Health URL: " + $workerBaseUrl + '/health')
    Write-Host 'Next: publish the updated www files through the approved GitHub/Hosting workflow.'
}
finally {
    Pop-Location
}
