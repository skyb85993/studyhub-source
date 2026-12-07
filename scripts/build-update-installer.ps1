param(
    [Parameter(Mandatory)][ValidateSet('arm64', 'x64')][string]$Architecture,
    [Parameter(Mandatory)][ValidateSet('stable', 'beta', 'dev')][string]$Channel,
    [string]$ManifestPublicKey
)
$ErrorActionPreference = 'Stop'
$releaseRepo = $env:STUDYHUB_RELEASE_REPOSITORY
if ($releaseRepo -notmatch '^[a-zA-Z0-9][a-zA-Z0-9-]*/[a-zA-Z0-9_.-]+$' -or
    $releaseRepo -match '/\.{1,2}$' -or $releaseRepo -eq $env:GITHUB_REPOSITORY) {
    throw 'Set STUDYHUB_RELEASE_REPOSITORY to the separate release repository in owner/repo form.'
}
if (!$ManifestPublicKey -and [string]::IsNullOrWhiteSpace($env:STUDYHUB_WINDOWS_PUBLISHER)) {
    throw 'Set STUDYHUB_WINDOWS_PUBLISHER to the exact Windows signing certificate publisher.'
}
if ($env:WIN_CSC_LINK -or $env:CSC_LINK) {
    throw 'The external signing workflow expects an unsigned installer. Remove the local signing credentials.'
}
$version = (Get-Content package.json -Raw | ConvertFrom-Json).version
$semverBase = '(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)'
$expectedVersion = switch ($Channel) {
    'stable' { "^$semverBase$" }
    'beta' { "^$semverBase-(?:rc|beta)\.(?:0|[1-9][0-9]*)$" }
    'dev' { "^$semverBase-dev\.(?:0|[1-9][0-9]*)$" }
}
if ($version -cnotmatch $expectedVersion) {
    throw 'Use X.Y.Z on stable, X.Y.Z-rc.N or X.Y.Z-beta.N on beta, or X.Y.Z-dev.N on dev.'
}
$env:STUDYHUB_UPDATE_FEED_URL = "https://github.com/$releaseRepo/releases/download/"
$env:STUDYHUB_UPDATE_CHANNEL = if ($Channel -eq 'stable') { 'latest' } else { $Channel }
npm run prepare:cloud
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
$builderOptions = @('--win', "--$Architecture", '--config', 'electron-builder.publish.yml', '--publish', 'never')
$packagedKey = Join-Path (Resolve-Path -LiteralPath 'out/main').Path 'studyhub-update-key.der'
if (Test-Path -LiteralPath $packagedKey) { throw 'Unexpected update key already exists in build output.' }
if ($ManifestPublicKey) {
    $publicKey = (Resolve-Path -LiteralPath $ManifestPublicKey).Path
    node -e "const fs = require('node:fs'); const key = require('node:crypto').createPublicKey({ key: fs.readFileSync(process.argv[1]), format: 'der', type: 'spki' }); if (key.asymmetricKeyType !== 'ed25519') process.exit(1);" $publicKey
    if ($LASTEXITCODE -ne 0) { throw 'Expected an Ed25519 public key in SPKI DER format.' }
    Copy-Item -LiteralPath $publicKey -Destination $packagedKey
} else {
    # electron-builder reads signtoolOptions.publisherName literally.
    $builderOptions += "--config.win.signtoolOptions.publisherName=$env:STUDYHUB_WINDOWS_PUBLISHER"
}
try {
    npx --no-install electron-builder @builderOptions
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
} finally {
    if ($ManifestPublicKey) { Remove-Item -LiteralPath $packagedKey }
}
