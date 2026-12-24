param([string]$Device='emulator-5556', [string]$AndroidSdk="$env:USERPROFILE/AppData/Local/Android/Sdk", [string]$JavaHome='C:/Program Files/Android/Android Studio/jbr')
$ErrorActionPreference='Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)
$env:JAVA_HOME=$JavaHome
$tools="$AndroidSdk/build-tools/36.0.0"
$jar="$AndroidSdk/platforms/android-36/android.jar"
$out=Join-Path $PWD '.cache/android/test'
New-Item -ItemType Directory -Force "$out/classes","$out/dex" | Out-Null
function Check { if ($LASTEXITCODE -ne 0) { throw 'Android test command failed' } }
& "$JavaHome/bin/javac.exe" -source 8 -target 8 -classpath $jar -d "$out/classes" android/test/Smoke.java; Check
& "$JavaHome/bin/jar.exe" cf "$out/classes.jar" -C "$out/classes" .; Check
& "$tools/d8.bat" --lib $jar --min-api 29 --output "$out/dex" "$out/classes.jar"; Check
& "$tools/aapt.exe" package -f -M android/test/AndroidManifest.xml -I $jar -F "$out/unsigned.apk"; Check
Push-Location "$out/dex"
try { & "$tools/aapt.exe" add "$out/unsigned.apk" classes.dex; Check } finally { Pop-Location }
& "$tools/zipalign.exe" -f 4 "$out/unsigned.apk" "$out/aligned.apk"; Check
try {
 $env:EARTHTIME_KEY_PASSWORD=[IO.File]::ReadAllText((Join-Path $PWD '.cache/android/signing.txt'))
 & "$tools/apksigner.bat" sign --ks .cache/android/release.jks --ks-key-alias earthtime --ks-pass env:EARTHTIME_KEY_PASSWORD --out "$out/test.apk" "$out/aligned.apk"; Check
} finally { $env:EARTHTIME_KEY_PASSWORD=$null }
& "$AndroidSdk/platform-tools/adb.exe" -s $Device install -r "$out/test.apk"; Check
$result=& "$AndroidSdk/platform-tools/adb.exe" -s $Device shell am instrument -w org.trsteep.earthtime.test/.Smoke
$result | Tee-Object .cache/android/test-result.txt
if (($result -join "`n") -notmatch 'PASS:') { throw 'Android smoke test failed' }
