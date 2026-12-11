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

Write-Host '=== FARM MANAGER DZ | نشر مساعد التشخيص الزراعي ===' -ForegroundColor Cyan
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    throw 'Node.js غير مثبت. ثبّت Node.js LTS ثم أعد تشغيل هذا الملف.'
}
if (-not (Get-Command npx -ErrorAction SilentlyContinue)) {
    throw 'لم يتم العثور على npm/npx. أعد تثبيت Node.js LTS.'
}
foreach ($path in $indexFiles + $swFiles) {
    if (-not (Test-Path $path)) { throw "ملف أساسي غير موجود: $path" }
}

Push-Location $workerDir
try {
    Write-Host "`n1) تسجيل الدخول إلى Cloudflare..." -ForegroundColor Yellow
    & npx --yes wrangler@4 login
    if ($LASTEXITCODE -ne 0) { throw 'فشل تسجيل الدخول إلى Cloudflare.' }

    Write-Host "`n2) نشر diagnosis-worker..." -ForegroundColor Yellow
    $deployOutput = & npx --yes wrangler@4 deploy --config (Join-Path $workerDir 'wrangler.toml') 2>&1
    $deployOutput | ForEach-Object { Write-Host $_ }
    if ($LASTEXITCODE -ne 0) { throw 'فشل نشر Worker. راجع رسالة Wrangler أعلاه.' }

    $deployText = ($deployOutput | Out-String)
    $urlMatch = [regex]::Match($deployText, 'https://[A-Za-z0-9.-]+\.workers\.dev')
    if (-not $urlMatch.Success) {
        $workerBaseUrl = Read-Host 'أدخل عنوان Worker الذي ظهر في Cloudflare (مثال https://farm-manager-dz-diagnosis.account.workers.dev)'
    } else {
        $workerBaseUrl = $urlMatch.Value
    }
    $workerBaseUrl = $workerBaseUrl.Trim().TrimEnd('/')
    if ($workerBaseUrl -notmatch '^https://[A-Za-z0-9.-]+\.workers\.dev$') {
        throw 'عنوان Worker غير صالح. يجب أن يكون عنواناً آمناً ينتهي بـ workers.dev.'
    }

    Write-Host "`n3) إضافة مفتاح Gemini كـ Secret داخل Cloudflare (لن يُكتب في ملفات المشروع)..." -ForegroundColor Yellow
    Write-Host 'ألصق مفتاح Gemini عند طلب Wrangler. لا تضع المفتاح في index.html أو GitHub.' -ForegroundColor Cyan
    & npx --yes wrangler@4 secret put GEMINI_API_KEY --config (Join-Path $workerDir 'wrangler.toml')
    if ($LASTEXITCODE -ne 0) { throw 'لم يتم حفظ GEMINI_API_KEY كسرّ في Cloudflare.' }

    Write-Host "`n4) فحص جاهزية الخدمة..." -ForegroundColor Yellow
    $health = Invoke-RestMethod -Uri "$workerBaseUrl/health" -Method Get -TimeoutSec 30
    if (-not $health.ok -or -not $health.configured) {
        throw 'استجابة health غير جاهزة. تأكد من حفظ GEMINI_API_KEY ثم أعد تشغيل السكربت.'
    }

    $endpoint = "$workerBaseUrl/diagnose"
    $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
    Write-Host "`n5) ربط عنوان الخدمة في نسخ index.html الثلاث..." -ForegroundColor Yellow
    $mainIndex = $indexFiles[0]
    $content = [System.IO.File]::ReadAllText($mainIndex)
    $pattern = 'const\s+DIAGNOSIS_API_URL\s*=\s*[^;]*;'
    $urlMatches = [regex]::Matches($content, $pattern)
    if ($urlMatches.Count -ne 1) { throw 'تعذر تحديد سطر DIAGNOSIS_API_URL بشكل فريد في index.html.' }
    $replacement = "const DIAGNOSIS_API_URL = '$endpoint';"
    $content = [regex]::Replace($content, $pattern, [System.Text.RegularExpressions.MatchEvaluator]{ param($m) $replacement }, 1)
    [System.IO.File]::WriteAllText($mainIndex, $content, $utf8NoBom)
    Copy-Item $mainIndex $indexFiles[1] -Force
    Copy-Item $mainIndex $indexFiles[2] -Force

    Write-Host "`n6) تحديث رقم ذاكرة Service Worker ومزامنة النسخ..." -ForegroundColor Yellow
    $sw = [System.IO.File]::ReadAllText($swFiles[0])
    if ($sw -notmatch "farm-manager-v\d+") { throw 'تعذر تحديد رقم إصدار ذاكرة Service Worker.' }
    $sw = [regex]::Replace($sw, 'farm-manager-v\d+', 'farm-manager-v9', 1)
    [System.IO.File]::WriteAllText($swFiles[0], $sw, $utf8NoBom)
    Copy-Item $swFiles[0] $swFiles[1] -Force
    Copy-Item $swFiles[0] $swFiles[2] -Force

    Write-Host "`nاكتمل نشر خدمة التشخيص وربطها محلياً بنسخ الواجهة الثلاث." -ForegroundColor Green
    Write-Host "Worker: $workerBaseUrl"
    Write-Host "Health: $workerBaseUrl/health"
    Write-Host 'الخطوة الأخيرة: انشر تحديث ملفات www عبر GitHub/Hosting، وأعد بناء APK إذا أردت تحديث Android.' -ForegroundColor Cyan
} finally {
    Pop-Location
}
