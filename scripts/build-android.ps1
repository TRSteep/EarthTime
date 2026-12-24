param(
 [string]$AndroidSdk = "$env:USERPROFILE/AppData/Local/Android/Sdk",
 [string]$JavaHome = 'C:/Program Files/Android/Android Studio/jbr'
)
$ErrorActionPreference='Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)
$root=$PWD.Path
$env:JAVA_HOME=$JavaHome
$tools=Join-Path $AndroidSdk 'build-tools/36.0.0'
$jar=Join-Path $AndroidSdk 'platforms/android-36/android.jar'
function Check { if ($LASTEXITCODE -ne 0) { throw 'Android build command failed' } }
Push-Location frontend
try {
 & node node_modules/typescript/bin/tsc --noEmit; Check
 & node node_modules/vite/bin/vite.js build; Check
} finally { Pop-Location }
$out=Join-Path $root '.cache/android'
$assets=Join-Path $out 'assets/web'
if(Test-Path -LiteralPath $assets){
 $resolved=(Resolve-Path -LiteralPath $assets).Path
 if(!$resolved.StartsWith($root+[IO.Path]::DirectorySeparatorChar,[StringComparison]::OrdinalIgnoreCase)){throw 'Assets path escapes workspace'}
 Remove-Item -LiteralPath $resolved -Recurse -Force
}
New-Item -ItemType Directory -Force "$out/classes","$out/dex","$out/assets/web",'build/android' | Out-Null
Copy-Item frontend/dist/* "$out/assets/web" -Recurse -Force
& "$JavaHome/bin/javac.exe" -source 8 -target 8 -classpath $jar -d "$out/classes" android/src/org/trsteep/earthtime/MainActivity.java; Check
& "$JavaHome/bin/jar.exe" cf "$out/classes.jar" -C "$out/classes" .; Check
& "$tools/d8.bat" --lib $jar --min-api 29 --output "$out/dex" "$out/classes.jar"; Check
& "$tools/aapt.exe" package -f -S android/res -M android/AndroidManifest.xml -I $jar -A "$out/assets" -F "$out/unsigned.apk"; Check
Push-Location "$out/dex"
try { & "$tools/aapt.exe" add "$out/unsigned.apk" classes.dex; Check } finally { Pop-Location }
& "$tools/zipalign.exe" -f -p 4 "$out/unsigned.apk" "$out/aligned.apk"; Check
$key="$out/release.jks"
$secret="$out/signing.txt"
if ((Test-Path $key) -ne (Test-Path $secret)) { throw 'Incomplete signing material: restore original key/password' }
if (!(Test-Path $key)) {
 $env:EARTHTIME_KEY_PASSWORD=[Guid]::NewGuid().ToString('N')+[Guid]::NewGuid().ToString('N')
 & "$JavaHome/bin/keytool.exe" -genkeypair -keystore $key -alias earthtime -keyalg RSA -keysize 3072 -validity 10000 -dname 'CN=EarthTime, O=TRSteep' -storepass:env EARTHTIME_KEY_PASSWORD -keypass:env EARTHTIME_KEY_PASSWORD; Check
 [IO.File]::WriteAllText($secret,$env:EARTHTIME_KEY_PASSWORD)
}
try {
 $env:EARTHTIME_KEY_PASSWORD=[IO.File]::ReadAllText($secret)
 $apk=Join-Path $root 'build/android/EarthTime-Android-1.2.0.apk'
 & "$tools/apksigner.bat" sign --ks $key --ks-key-alias earthtime --ks-pass env:EARTHTIME_KEY_PASSWORD --out $apk "$out/aligned.apk"; Check
 & "$tools/apksigner.bat" verify --verbose $apk; Check
 $hash=(Get-FileHash $apk -Algorithm SHA256).Hash.ToLowerInvariant()
 "$hash  EarthTime-Android-1.2.0.apk" | Set-Content build/android/SHA256SUMS.txt -Encoding ascii
} finally { $env:EARTHTIME_KEY_PASSWORD=$null }
