param(
    [Parameter(Mandatory)][ValidateSet('arm64', 'x64')][string]$Architecture,
    [Parameter(Mandatory)][ValidateSet('latest', 'beta', 'dev')][string]$Channel,
    [Parameter(Mandatory)][string]$SignedInstaller
)
$ErrorActionPreference = 'Stop'
$version = (Get-Content -LiteralPath package.json -Raw | ConvertFrom-Json).version
$filename = "StudyHub-Setup-$version-$Architecture.exe"
$installer = Get-Item -LiteralPath $SignedInstaller
if ($installer.Name -cne $filename -or $installer.VersionInfo.ProductName -cne 'StudyHub' -or
    $installer.VersionInfo.ProductVersion -cne $version) {
    throw "Unexpected installer identity for $filename."
}
$signature = Get-AuthenticodeSignature -LiteralPath $installer.FullName
if ($signature.Status -ne 'Valid' -or
    $signature.SignerCertificate.GetNameInfo([System.Security.Cryptography.X509Certificates.X509NameType]::SimpleName, $false) -cne $env:STUDYHUB_WINDOWS_PUBLISHER) {
    throw 'The installer must have a valid Windows signature from the configured publisher.'
}
$destination = Join-Path (Resolve-Path -LiteralPath dist).Path $filename
if ($installer.FullName -ne $destination) {
    Copy-Item -LiteralPath $installer.FullName -Destination $destination -Force
}
node scripts/verify-update-assets.mjs $Architecture $Channel --finalize
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
