# Dot-source from build/test scripts. Never create a release identity implicitly.
function Get-EarthTimeSigningDirectory {
 if ($env:EARTHTIME_SIGNING_DIR) { return [IO.Path]::GetFullPath($env:EARTHTIME_SIGNING_DIR) }
 return Join-Path $env:LOCALAPPDATA 'EarthTime/signing'
}
function Assert-EarthTimeCertificate([string]$Key, [string]$JavaHome, [string]$Root) {
 $certificate=Join-Path $Root '.cache/android/signing-cert.der'
 New-Item -ItemType Directory -Force (Split-Path $certificate -Parent) | Out-Null
 & "$JavaHome/bin/keytool.exe" -exportcert -keystore $Key -alias earthtime -storepass:env EARTHTIME_KEY_PASSWORD -file $certificate 2>&1 | Out-Null
 if($LASTEXITCODE -ne 0){throw 'Cannot read release certificate; check signing material'}
 $expected=([IO.File]::ReadAllText((Join-Path $Root 'android/signing-cert.sha256'))).Trim()
 if((Get-FileHash -LiteralPath $certificate -Algorithm SHA256).Hash -ine $expected){throw 'Release certificate mismatch: refusing to sign an incompatible update'}
}
function Invoke-EarthTimeSign([string]$InputApk,[string]$OutputApk,[string]$Tools,[string]$JavaHome,[string]$Root) {
 $directory=Get-EarthTimeSigningDirectory
 $key=Join-Path $directory 'release.jks'
 $password=Join-Path $directory 'password.dpapi'
 if(!(Test-Path -LiteralPath $key) -or !(Test-Path -LiteralPath $password)){
  throw 'Original Android signing material is missing. Restore it or run scripts/migrate-android-signing.ps1. A replacement key will not be generated.'
 }
 $pointer=[IntPtr]::Zero
 $secure=$null
 try {
  $secure=ConvertTo-SecureString ([IO.File]::ReadAllText($password))
  $pointer=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
  $env:EARTHTIME_KEY_PASSWORD=[Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)
  Assert-EarthTimeCertificate -Key $key -JavaHome $JavaHome -Root $Root
  & "$Tools/apksigner.bat" sign --ks $key --ks-key-alias earthtime --ks-pass env:EARTHTIME_KEY_PASSWORD --out $OutputApk $InputApk
  if($LASTEXITCODE -ne 0){throw 'APK signing failed'}
 } finally {
  $env:EARTHTIME_KEY_PASSWORD=$null
  if($pointer -ne [IntPtr]::Zero){[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer)}
  if($secure){$secure.Dispose()}
 }
}
