param([string]$JavaHome='C:/Program Files/Android/Android Studio/jbr')
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot -Parent
. "$PSScriptRoot/android-signing.ps1"
$legacyKey=Join-Path $root '.cache/android/release.jks'
$legacyPassword=Join-Path $root '.cache/android/signing.txt'
$directory=Get-EarthTimeSigningDirectory
$key=Join-Path $directory 'release.jks'
$password=Join-Path $directory 'password.dpapi'
if(!(Test-Path -LiteralPath $legacyKey) -or !(Test-Path -LiteralPath $legacyPassword)){throw 'Original cache key/password missing; restore the original signing material'}
if((Test-Path -LiteralPath $key) -or (Test-Path -LiteralPath $password)){throw 'Signing destination already exists; verify it manually before retrying'}
New-Item -ItemType Directory -Path $directory -Force | Out-Null
# Restrict to this Windows account and SYSTEM, without inherited access.
$acl=New-Object Security.AccessControl.DirectorySecurity
$identity=[Security.Principal.WindowsIdentity]::GetCurrent().User
$acl.SetOwner($identity)
$acl.SetAccessRuleProtection($true,$false)
foreach($sid in @($identity,[Security.Principal.SecurityIdentifier]::new('S-1-5-18'))){
 $rule=[Security.AccessControl.FileSystemAccessRule]::new($sid,'FullControl','ContainerInherit, ObjectInherit','None','Allow')
 $acl.AddAccessRule($rule)
}
Set-Acl -LiteralPath $directory -AclObject $acl
try {
 $env:EARTHTIME_KEY_PASSWORD=[IO.File]::ReadAllText($legacyPassword)
 Assert-EarthTimeCertificate -Key $legacyKey -JavaHome $JavaHome -Root $root
 Copy-Item -LiteralPath $legacyKey -Destination $key
 $secure=ConvertTo-SecureString $env:EARTHTIME_KEY_PASSWORD -AsPlainText -Force
 [IO.File]::WriteAllText($password,(ConvertFrom-SecureString $secure))
 $roundtrip=ConvertTo-SecureString ([IO.File]::ReadAllText($password))
 $pointer=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($roundtrip)
 try {
  if([Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer) -cne $env:EARTHTIME_KEY_PASSWORD){throw 'Encrypted password verification failed'}
 } finally {[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer);$roundtrip.Dispose()}
 if((Get-FileHash -LiteralPath $legacyKey).Hash -ne (Get-FileHash -LiteralPath $key).Hash){throw 'Key copy verification failed'}
 Assert-EarthTimeCertificate -Key $key -JavaHome $JavaHome -Root $root
 # Delete only the two explicitly named files, after all verification succeeds.
 Remove-Item -LiteralPath $legacyKey,$legacyPassword -Force
 Write-Output 'Original release identity moved and verified; cache signing files removed.'
} finally {
 $env:EARTHTIME_KEY_PASSWORD=$null
 if($secure){$secure.Dispose()}
}
