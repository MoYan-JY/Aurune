param([Parameter(Mandatory)][string]$SourceApk, [Parameter(Mandatory)][string]$OutputApk)
$ErrorActionPreference='Stop'
$dir=(Resolve-Path "$PSScriptRoot\..\..\MeloHarbor-Release-Keys").Path
$ks=Join-Path $dir 'Aurune-Android-release.p12'
$cred=Join-Path $dir 'Aurune-Android-release.dpapi'
$lineage=Join-Path $dir 'Aurune-Android-lineage.bin'
$old="$env:USERPROFILE\.android\debug.keystore"
$sign="$env:ANDROID_HOME\build-tools\35.0.1\apksigner.bat"
foreach ($req in @($SourceApk, $ks, $cred, $lineage, $old, $sign)) {
  if (-not (Test-Path -LiteralPath $req)) { throw "Required continuity signing prerequisite missing: $req" }
}
if (Test-Path -LiteralPath $OutputApk) { throw "Output already exists" }
try {
 $env:AURUNE_SIGN_PW=([PSCredential]::new('aurune',(Get-Content -Raw $cred | ConvertTo-SecureString))).GetNetworkCredential().Password
 & $sign sign --v4-signing-enabled false --rotation-min-sdk-version 28 --lineage $lineage --ks $old --ks-pass pass:android --ks-key-alias androiddebugkey --next-signer --ks $ks --ks-pass env:AURUNE_SIGN_PW --ks-key-alias aurune --out $OutputApk $SourceApk
 if ($LASTEXITCODE) {throw 'Signing failed'}
 foreach ($api in @(26, 28, 35)) {
  & $sign verify --verbose --print-certs --min-sdk-version $api --max-sdk-version $api $OutputApk
  if ($LASTEXITCODE) {throw "Verification failed for API $api"}
 }
} finally { Remove-Item Env:AURUNE_SIGN_PW -ErrorAction SilentlyContinue }
