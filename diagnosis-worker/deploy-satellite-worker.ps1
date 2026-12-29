$ErrorActionPreference = 'Stop'
$workerDir = $PSScriptRoot
$workerUrl = 'https://farm-manager-dz-diagnosis.farm-manager-dz.workers.dev'

Write-Host 'FARM MANAGER DZ - نشر تحديث Copernicus الآمن' -ForegroundColor Cyan
Write-Host 'لن يعيد هذا السكربت إدخال أو حذف أي Secret، ولن يعدّل ملفات التطبيق.' -ForegroundColor Yellow

if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw 'Node.js غير مثبت أو غير موجود في PATH.' }
if (-not (Get-Command npx -ErrorAction SilentlyContinue)) { throw 'npx غير موجود. تحقق من تثبيت Node.js.' }

Push-Location $workerDir
try {
    Write-Host '1) نشر Worker المحدّث...' -ForegroundColor Yellow
    & npx --yes wrangler@4 deploy --config (Join-Path $workerDir 'wrangler.toml')
    if ($LASTEXITCODE -ne 0) { throw 'فشل نشر Worker. راجع رسالة Wrangler.' }

    Write-Host '2) فحص Gemini وWorker...' -ForegroundColor Yellow
    $health = Invoke-RestMethod -Uri ($workerUrl + '/health') -Method Get -TimeoutSec 30
    if (-not $health.ok -or -not $health.configured -or -not $health.geminiKeyValid) {
        throw 'Worker أو Gemini لم يجتز فحص الصحة. لم يتم تغيير أي Secret بواسطة هذا السكربت.'
    }

    Write-Host '3) اختبار تسجيل الدخول الفعلي إلى Copernicus...' -ForegroundColor Yellow
    $satellite = Invoke-RestMethod -Uri ($workerUrl + '/satellite/health') -Method Get -TimeoutSec 30
    if (-not $satellite.ok -or -not $satellite.authenticated) {
        $message = if ($satellite.message) { $satellite.message } else { 'لم ينجح تحقق OAuth.' }
        throw "فشل تحقق Copernicus: $message"
    }

    Write-Host 'نجح النشر وفحص Gemini وتسجيل الدخول إلى Copernicus.' -ForegroundColor Green
    Write-Host ('Health: ' + $workerUrl + '/health')
    Write-Host ('Copernicus check: ' + $workerUrl + '/satellite/health')
    Write-Host 'الخطوة التالية: اختبار تحليل Sentinel-2 من داخل التطبيق بحساب مخوّل وحدود قطعة صحيحة.' -ForegroundColor Cyan
}
finally { Pop-Location }
