param(
  [Parameter(Mandatory=$true)][string]$UnsignedApk,
  [Parameter(Mandatory=$true)][string]$KeystorePath,
  [Parameter(Mandatory=$true)][string]$KeyAlias,
  [Parameter(Mandatory=$true)][string]$OutputApk,
  [string]$ApkSignerPath = ''
)
$ErrorActionPreference = 'Stop'
if (!(Test-Path -LiteralPath $UnsignedApk)) { throw "APK not found: $UnsignedApk" }
if (!(Test-Path -LiteralPath $KeystorePath)) { throw "Keystore not found: $KeystorePath" }
if (!$ApkSignerPath) {
  $sdk = $env:ANDROID_SDK_ROOT
  if (!$sdk) { $sdk = $env:ANDROID_HOME }
  if (!$sdk) { throw 'Set ANDROID_SDK_ROOT or pass -ApkSignerPath.' }
  $tools = Get-ChildItem (Join-Path $sdk 'build-tools') -Directory | Sort-Object { [version]$_.Name } -Descending
  if (!$tools) { throw 'Android SDK build-tools were not found.' }
  $ApkSignerPath = Join-Path $tools[0].FullName 'apksigner.bat'
}
if (!(Test-Path -LiteralPath $ApkSignerPath)) { throw "apksigner not found: $ApkSignerPath" }
$storeSecure = Read-Host 'Keystore password' -AsSecureString
$keySecure = Read-Host 'Private key password' -AsSecureString
$storePtr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($storeSecure)
$keyPtr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($keySecure)
try {
  $env:FARM_SIGN_STORE_PASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($storePtr)
  $env:FARM_SIGN_KEY_PASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($keyPtr)
  & $ApkSignerPath sign --ks $KeystorePath --ks-key-alias $KeyAlias --ks-pass env:FARM_SIGN_STORE_PASSWORD --key-pass env:FARM_SIGN_KEY_PASSWORD --out $OutputApk $UnsignedApk
  if ($LASTEXITCODE -ne 0) { throw 'APK signing failed.' }
  & $ApkSignerPath verify --verbose $OutputApk
  if ($LASTEXITCODE -ne 0) { throw 'APK signature verification failed.' }
  Write-Host "Signed APK created: $OutputApk" -ForegroundColor Green
}
finally {
  Remove-Item Env:FARM_SIGN_STORE_PASSWORD -ErrorAction SilentlyContinue
  Remove-Item Env:FARM_SIGN_KEY_PASSWORD -ErrorAction SilentlyContinue
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($storePtr)
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($keyPtr)
}
