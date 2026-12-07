$ErrorActionPreference = 'Stop'

$releaseRepo = $env:STUDYHUB_RELEASE_REPOSITORY
if ($releaseRepo -notmatch '^[a-zA-Z0-9][a-zA-Z0-9-]*/[a-zA-Z0-9_.-]+$' -or
    $releaseRepo -match '/\.{1,2}$' -or $releaseRepo -eq $env:GITHUB_REPOSITORY) {
    throw 'Set STUDYHUB_RELEASE_REPOSITORY to the separate public release repository in owner/repo form.'
}
if ([string]::IsNullOrWhiteSpace($env:GH_TOKEN)) {
    throw 'Set the STUDYHUB_RELEASE_TOKEN Actions secret.'
}

$version = (Get-Content -LiteralPath 'package.json' -Raw | ConvertFrom-Json).version
$track = $env:STUDYHUB_RELEASE_CHANNEL
$manifest = switch ($track) {
    'stable' { 'latest' }
    'beta' { 'beta' }
    'dev' { 'dev' }
    default { throw 'Unknown release channel.' }
}
$tag = "v$version"
$assets = foreach ($arch in 'x64', 'arm64') {
    $directory = "release-artifacts/studyhub-$arch"
    $installer = "StudyHub-Setup-$version-$arch.exe"
    $yml = if ($arch -eq 'arm64') { "$manifest-arm64.yml" } else { "$manifest.yml" }
    foreach ($file in $installer, "$installer.blockmap", $yml) {
        $item = Get-Item -LiteralPath (Join-Path $directory $file)
        if ($item.PSIsContainer -or $item.Length -eq 0) {
            throw "Missing or empty update asset: $file"
        }
        $item.FullName
    }
}

$visibility = gh api "repos/$releaseRepo" --jq '.visibility'
if ($LASTEXITCODE -ne 0 -or $visibility -cne 'public') {
    throw 'The release repository must exist and be public. Check the release token permissions.'
}
$existingReleaseTags = gh api --paginate "repos/$releaseRepo/releases?per_page=100" --jq '.[].tag_name'
if ($LASTEXITCODE -ne 0) { throw 'Could not verify the existing releases.' }
if ($existingReleaseTags -ccontains $tag) { throw "A release or draft named $tag already exists." }

$existingRefs = gh api "repos/$releaseRepo/git/matching-refs/tags/$tag" --jq '.[].ref'
if ($LASTEXITCODE -ne 0) { throw 'Could not verify the existing Git tags.' }
if ($existingRefs -ccontains "refs/tags/$tag") { throw "The Git tag $tag already exists." }

$options = @('--repo', $releaseRepo, '--draft', '--title', "StudyHub $version", '--notes', "StudyHub $version ($track)")
if ($track -ne 'stable') { $options += '--prerelease' }
gh release create $tag @options @assets
if ($LASTEXITCODE -ne 0) { throw 'Draft creation failed. Check for a partial draft before retrying.' }
