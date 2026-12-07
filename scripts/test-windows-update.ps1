param(
    [Parameter(Mandatory)][ValidateSet('arm64', 'x64')][string]$Architecture,
    [Parameter(Mandatory)][ValidateSet('Initialize', 'Base', 'Update', 'Verify')][string]$Phase,
    [ValidateSet('Windows', 'Manifest', 'Public')][string]$Signing = 'Windows'
)
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted') {
    throw 'Run on a disposable GitHub-hosted Windows runner. This test installs StudyHub and uses disposable signing keys.'
}
if ((node -p 'process.arch') -cne $Architecture -or
    [System.Runtime.InteropServices.RuntimeInformation]::OSArchitecture.ToString().ToLowerInvariant() -cne $Architecture) {
    throw "Expected a native $Architecture runner."
}

$baseVersion = '90.0.0-rc.1'
$updateVersion = '90.0.0-rc.2'
$sandbox = Join-Path $env:RUNNER_TEMP 'studyhub-update'
$keyDirectory = Join-Path $sandbox 'keys'
$publicKey = Join-Path $keyDirectory 'update-public.der'
$env:STUDYHUB_WINDOWS_PUBLISHER = 'StudyHub Rehearsal'
$env:STUDYHUB_RELEASE_REPOSITORY = 'studyhub-test/windows-releases'
Write-Host "Rehearsal $Phase on $Architecture"

if ($Signing -eq 'Public') {
    if ($Phase -ne 'Verify') { throw 'Published updates only use the Verify phase.' }
    $baseVersion = $env:STUDYHUB_REHEARSAL_BASE
    $updateVersion = $env:STUDYHUB_REHEARSAL_UPDATE
    $beta = '^\d+\.\d+\.\d+-(?:rc|beta)\.\d+$'
    if ($baseVersion -cnotmatch $beta -or $updateVersion -cnotmatch $beta) { throw 'Expected two beta versions.' }
    New-Item -ItemType Directory -Path $sandbox | Out-Null
}

if ($Phase -eq 'Initialize') {
    New-Item -ItemType Directory -Path $sandbox | Out-Null
    if ($Signing -eq 'Manifest') {
        node scripts/sign-update-manifests.mjs keygen $keyDirectory
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
        return
    }
    foreach ($publisher in $env:STUDYHUB_WINDOWS_PUBLISHER, 'StudyHub Other Rehearsal Publisher') {
        $signer = New-SelfSignedCertificate -Type CodeSigningCert -Subject "CN=$publisher" -CertStoreLocation Cert:\CurrentUser\My
        $certificatePath = Join-Path $sandbox "$publisher.cer"
        Write-Host "Trusting $publisher in the disposable Windows VM"
        Export-Certificate -Cert $signer -FilePath $certificatePath | Out-Null
        Import-Certificate -FilePath $certificatePath -CertStoreLocation Cert:\LocalMachine\Root -Confirm:$false | Out-Null
        $signer.Thumbprint | Set-Content -LiteralPath (Join-Path $sandbox "$publisher.txt")
    }
    return
}

if ($Phase -eq 'Verify') {
    $installDir = Join-Path $sandbox 'installed'
    $setup = Start-Process -FilePath (Resolve-Path "dist/StudyHub-Setup-$baseVersion-$Architecture.exe") -ArgumentList '/S', "/D=$installDir" -PassThru
    if (!$setup.WaitForExit(120000)) { throw 'Base installer did not exit within two minutes.' }
    if ($setup.ExitCode -ne 0 -or !(Test-Path -LiteralPath (Join-Path $installDir 'StudyHub.exe'))) {
        throw "Base installer failed (exit $($setup.ExitCode))."
    }
    node scripts/test-windows-update.mjs $sandbox $baseVersion $updateVersion $Architecture $Signing
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    return
}

function Get-RehearsalCertificate([string]$Publisher) {
    $thumbprint = (Get-Content -LiteralPath (Join-Path $sandbox "$Publisher.txt") -Raw).Trim()
    Get-Item -LiteralPath "Cert:\CurrentUser\My\$thumbprint"
}

$version = if ($Phase -eq 'Base') { $baseVersion } else { $updateVersion }
npm pkg set "version=$version"
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
if ($Signing -eq 'Manifest') {
    ./scripts/build-update-installer.ps1 -Architecture $Architecture -Channel beta -ManifestPublicKey $publicKey
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    if ($Phase -eq 'Update') {
        $env:STUDYHUB_UPDATE_SIGNING_KEY_FILE = Join-Path $keyDirectory 'update-private.pem'
        node scripts/sign-update-manifests.mjs sign dist beta $env:STUDYHUB_RELEASE_REPOSITORY $version $publicKey $Architecture
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    }
    return
}
./scripts/build-update-installer.ps1 -Architecture $Architecture -Channel beta
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
$name = "StudyHub-Setup-$version-$Architecture.exe"
$installer = "dist/$name"
if ($Phase -eq 'Update') {
    $wrongPublisher = Join-Path $sandbox 'wrong-publisher.exe'
    Copy-Item -LiteralPath $installer -Destination $wrongPublisher
    $otherSigner = Get-RehearsalCertificate 'StudyHub Other Rehearsal Publisher'
    $signature = Set-AuthenticodeSignature -LiteralPath $wrongPublisher -Certificate $otherSigner -HashAlgorithm SHA256
    if ($signature.Status -ne 'Valid') { throw "Could not sign the wrong-publisher fixture: $($signature.StatusMessage)" }
    $otherDirectory = New-Item -ItemType Directory -Path (Join-Path $sandbox 'other')
    $wrongInstaller = Join-Path $otherDirectory.FullName $name
    Copy-Item -LiteralPath $wrongPublisher -Destination $wrongInstaller
    $rejected = $false
    try {
        ./scripts/finalize-update-installer.ps1 -Architecture $Architecture -Channel beta -SignedInstaller $wrongInstaller
    } catch {
        if ($_ -notmatch 'valid Windows signature from the configured publisher') { throw }
        $rejected = $true
    }
    if (!$rejected) { throw 'The release pipeline accepted the wrong publisher.' }
}
$validSigner = Get-RehearsalCertificate $env:STUDYHUB_WINDOWS_PUBLISHER
$signature = Set-AuthenticodeSignature -LiteralPath $installer -Certificate $validSigner -HashAlgorithm SHA256
if ($signature.Status -ne 'Valid') { throw "Could not sign the rehearsal installer: $($signature.StatusMessage)" }
./scripts/finalize-update-installer.ps1 -Architecture $Architecture -Channel beta -SignedInstaller $installer
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
