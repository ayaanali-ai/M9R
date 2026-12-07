[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [string]$OutputDirectory,
    [Parameter(Mandatory = $true)]
    [string]$Version,
    [string]$RuntimeDirectory,
    [string]$CliDistDirectory,
    [string]$AcceptedRuntimePath,
    [switch]$Candidate
)

if ($Version -notmatch '^\d+\.\d+\.\d+$') { throw "-Version must be a plain semantic version such as 0.1.0, got: $Version" }

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$dist = if ([string]::IsNullOrWhiteSpace($RuntimeDirectory)) { Join-Path $root 'engine\dist' } else { [IO.Path]::GetFullPath($RuntimeDirectory) }
$assets = @('m9r-engine.exe', 'm9r-native-input-host.exe', 'm9r-web-broker.exe', 'm9r-build-info.json')
$overlay = Join-Path $dist 'm9r-overlay.exe'
$canonicalRuntimePath = [IO.Path]::GetFullPath((Join-Path $root 'release-assets\accepted-runtime.json'))
if (-not $Candidate -and -not [string]::IsNullOrWhiteSpace($AcceptedRuntimePath) -and
    -not [string]::Equals([IO.Path]::GetFullPath($AcceptedRuntimePath), $canonicalRuntimePath, [StringComparison]::OrdinalIgnoreCase)) {
    throw 'Only -Candidate packaging may use a noncanonical runtime identity. Stable release packaging must use release-assets\accepted-runtime.json.'
}
if ($Candidate -and [string]::IsNullOrWhiteSpace($AcceptedRuntimePath)) {
    throw 'Candidate packaging requires an explicit runtime identity path.'
}
$acceptedRuntimePath = if ([string]::IsNullOrWhiteSpace($AcceptedRuntimePath)) { $canonicalRuntimePath } else { [IO.Path]::GetFullPath($AcceptedRuntimePath) }
$cliDist = if ([string]::IsNullOrWhiteSpace($CliDistDirectory)) { Join-Path $root 'cli\dist' } else { [IO.Path]::GetFullPath($CliDistDirectory) }
$cuaRuntime = Join-Path $dist 'cua-driver-runtime'
$destination = [IO.Path]::GetFullPath($OutputDirectory)

function Read-RuntimeIdentity([string]$Path, [string]$Label) {
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { throw "$Label runtime identity is missing: $Path" }
    try { $identity = Get-Content -LiteralPath $Path -Raw | ConvertFrom-Json }
    catch { throw "$Label runtime identity is not valid JSON: $Path" }
    if ($identity.schemaVersion -ne 1 -or [string]$identity.buildId -notmatch '^[a-fA-F0-9]{64}$' -or -not $identity.artifacts) {
        throw "$Label runtime identity has an unsupported or incomplete format: $Path"
    }
    return $identity
}

function Get-Sha256([string]$Path) {
    $stream = [IO.File]::OpenRead($Path)
    $algorithm = [Security.Cryptography.SHA256]::Create()
    try { return ([BitConverter]::ToString($algorithm.ComputeHash($stream))).Replace('-', '').ToLowerInvariant() }
    finally { $stream.Dispose(); $algorithm.Dispose() }
}

function Assert-RuntimeIdentityMatches($Candidate, $Accepted, [string]$Label) {
    if (-not [string]::Equals([string]$Candidate.buildId, [string]$Accepted.buildId, [StringComparison]::OrdinalIgnoreCase)) {
        throw "$Label build ID differs from the owner-accepted runtime. Promote a reviewed runtime identity before packaging it."
    }
    $acceptedEntries = @($Accepted.artifacts.PSObject.Properties)
    $candidateEntries = @($Candidate.artifacts.PSObject.Properties)
    if ($candidateEntries.Count -ne $acceptedEntries.Count) {
        throw "$Label artifact inventory differs from the owner-accepted runtime."
    }
    foreach ($entry in $acceptedEntries) {
        $candidateEntry = @($candidateEntries | Where-Object { $_.Name -ceq $entry.Name })
        if ($candidateEntry.Count -ne 1 -or -not [string]::Equals([string]$candidateEntry[0].Value, [string]$entry.Value, [StringComparison]::OrdinalIgnoreCase)) {
            throw "$Label artifact identity differs from the owner-accepted runtime at $($entry.Name)."
        }
    }
}

function Assert-RuntimeArtifactFiles($Identity, [string]$ArtifactRoot, [string]$Label) {
    $base = [IO.Path]::GetFullPath($ArtifactRoot).TrimEnd([IO.Path]::DirectorySeparatorChar) + [IO.Path]::DirectorySeparatorChar
    foreach ($entry in $Identity.artifacts.PSObject.Properties) {
        $relative = [string]$entry.Name
        if ($relative -match '(^[\\/]|^[A-Za-z]:|(^|[\\/])\.\.([\\/]|$))') { throw "$Label identity contains an unsafe artifact path: $relative" }
        $path = [IO.Path]::GetFullPath((Join-Path $ArtifactRoot ($relative.Replace('/', [IO.Path]::DirectorySeparatorChar))))
        if (-not $path.StartsWith($base, [StringComparison]::OrdinalIgnoreCase)) { throw "$Label artifact escapes its root: $relative" }
        if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { throw "$Label is missing accepted runtime artifact: $relative" }
        $actual = Get-Sha256 $path
        if (-not [string]::Equals($actual, [string]$entry.Value, [StringComparison]::OrdinalIgnoreCase)) {
            throw "$Label artifact hash differs from the accepted runtime at $relative."
        }
    }
}

if (-not (Test-Path -LiteralPath $dist -PathType Container)) { throw 'engine/dist is missing. Run npm run build:engine on Windows first.' }
foreach ($asset in $assets) {
    if (-not (Test-Path -LiteralPath (Join-Path $dist $asset) -PathType Leaf)) { throw "Required release binary is missing: engine/dist/$asset" }
}
if (-not (Test-Path -LiteralPath $overlay -PathType Leaf)) {
    throw 'Required release binary is missing: engine/dist/m9r-overlay.exe. Build the M9R desktop pill, then run npm run build:engine before packaging the standalone release.'
}
$updatePublicKeyPath = Join-Path $root 'release-assets\update-public-key.pem'
if (-not (Test-Path -LiteralPath $updatePublicKeyPath -PathType Leaf)) {
    throw 'Required release asset is missing: release-assets\update-public-key.pem. Run scripts\generate-update-signing-key.mjs once first.'
}
$acceptedRuntime = Read-RuntimeIdentity $acceptedRuntimePath 'Accepted'
$runtimeIdentity = Read-RuntimeIdentity (Join-Path $dist 'm9r-build-info.json') 'Built'
Assert-RuntimeIdentityMatches $runtimeIdentity $acceptedRuntime 'Built runtime'
Assert-RuntimeArtifactFiles $runtimeIdentity $dist 'Built runtime'
foreach ($runtimeFile in @(
    (Join-Path $cuaRuntime 'node_modules\@trycua\cua-driver\dist\index.js'),
    (Join-Path $cuaRuntime 'node_modules\@trycua\cua-driver-win32-x64-msvc\cua_driver_sdk.dll'),
    (Join-Path $cuaRuntime 'node_modules\@trycua\cua-driver-win32-x64-msvc\cua_driver_node_runtime.node'),
    (Join-Path $cuaRuntime 'node_modules\@ubjs\node-win32-x64-msvc\uniffi-runtime-napi.win32-x64-msvc.node'),
    (Join-Path $cuaRuntime 'node_modules\@trycua\cua-driver-win32-x64-msvc\node-runtime-NOTICE.md'),
    (Join-Path $cuaRuntime 'bin\cua-driver.exe'),
    (Join-Path $cuaRuntime 'bin\cua-driver-uia.exe'),
    (Join-Path $cuaRuntime 'bin\cua-cursor-theme.exe'),
    (Join-Path $cuaRuntime 'bin\cua_driver_sdk.dll'),
    (Join-Path $cuaRuntime 'bin\cua_driver_node_runtime.node'),
    (Join-Path $root 'cli\THIRD_PARTY_NOTICES.md'),
    (Join-Path $root 'cli\licenses\MIT-Cua.txt'),
    (Join-Path $root 'cli\licenses\MPL-2.0.txt'),
    (Join-Path $root 'cli\licenses\Cua-Driver-Node-Runtime-NOTICE.md')
)) {
    if (-not (Test-Path -LiteralPath $runtimeFile -PathType Leaf)) { throw "Required Cua Driver runtime or license notice is missing: $runtimeFile. Run npm run build:engine on Windows first." }
}
if (-not (Test-Path -LiteralPath $destination -PathType Container)) {
    [void](New-Item -ItemType Directory -Path $destination)
}

$stage = Join-Path ([IO.Path]::GetTempPath()) ("m9r-release-stage-" + [guid]::NewGuid().ToString('N'))
[void](New-Item -ItemType Directory -Path $stage)
try {
    foreach ($asset in $assets) { Copy-Item -LiteralPath (Join-Path $dist $asset) -Destination (Join-Path $stage $asset) }
    Copy-Item -LiteralPath $overlay -Destination (Join-Path $stage 'm9r-overlay.exe')
    Copy-Item -LiteralPath $acceptedRuntimePath -Destination (Join-Path $stage 'm9r-accepted-runtime.json')
    Copy-Item -LiteralPath $updatePublicKeyPath -Destination (Join-Path $stage 'update-public-key.pem')
    Set-Content -LiteralPath (Join-Path $stage 'VERSION') -Value $Version -Encoding ASCII -NoNewline
    Copy-Item -LiteralPath $cuaRuntime -Destination (Join-Path $stage 'cua-driver-runtime') -Recurse
    Copy-Item -LiteralPath (Join-Path $root 'cli\THIRD_PARTY_NOTICES.md') -Destination (Join-Path $stage 'THIRD_PARTY_NOTICES.md')
    Copy-Item -LiteralPath (Join-Path $root 'cli\licenses') -Destination (Join-Path $stage 'licenses') -Recurse
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'install-m9r.ps1') -Destination (Join-Path $stage 'install-m9r.ps1')
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'install-m9r.cmd') -Destination (Join-Path $stage 'install-m9r.cmd')
    @'
M9R standalone Windows engine package

Install M9R

1. Download m9r-engine-windows-x64.zip from https://github.com/ayaanali-ai/M9R/releases/latest.
2. In File Explorer, right-click the ZIP, choose Extract All, then open the extracted folder.
3. Double-click install-m9r.cmd.
4. Review the setup window and click Install M9R, or click Cancel.

The installer uses the ZIP you just extracted and downloads only the small release verification files; it does not download the large ZIP a second time. It verifies the release before changing your computer. You do not need to check a hash, open PowerShell, or install Node.js or npm. M9R installs for your Windows account and does not ask for administrator access. The desktop pill starts when you sign in by default.

Windows may say the publisher is unknown because M9R's Windows files are not code-signed yet. The installer's release checks verify the package contents but do not identify its publisher. Publisher signing is being evaluated. If you do not trust the release source, cancel and do not run it.

If setup does not finish, follow the retry steps in the message, then run install-m9r.cmd again from this folder. If the message names a file in use, close M9R and retry. Keep the full error message if the same problem happens again.
'@ | Set-Content -LiteralPath (Join-Path $stage 'INSTALLATION.txt') -Encoding UTF8

    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $zip = Join-Path $destination 'm9r-engine-windows-x64.zip'
    $checksum = "$zip.sha256"
    $policyAsset = Join-Path $destination 'm9r-accepted-runtime.json'
    if (Test-Path -LiteralPath $zip) { throw "Refusing to overwrite existing release asset: $zip" }
    if (Test-Path -LiteralPath $checksum) { throw "Refusing to overwrite existing checksum: $checksum" }
    if (-not $Candidate -and (Test-Path -LiteralPath $policyAsset)) { throw "Refusing to overwrite existing runtime policy asset: $policyAsset" }
    [IO.Compression.ZipFile]::CreateFromDirectory($stage, $zip, [IO.Compression.CompressionLevel]::Optimal, $false)
    $hash = Get-Sha256 $zip
    "$hash  m9r-engine-windows-x64.zip" | Set-Content -LiteralPath $checksum -Encoding ASCII
    if (-not $Candidate) { Copy-Item -LiteralPath $acceptedRuntimePath -Destination $policyAsset }
    Write-Output "Created $zip"
    Write-Output "Created $checksum"
    if (-not $Candidate) { Write-Output "Created $policyAsset" }
} finally {
    if (Test-Path -LiteralPath $stage) {
        $tempRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd([IO.Path]::DirectorySeparatorChar) + [IO.Path]::DirectorySeparatorChar
        $resolvedStage = [IO.Path]::GetFullPath($stage)
        if (-not $resolvedStage.StartsWith($tempRoot, [StringComparison]::OrdinalIgnoreCase) -or (Split-Path -Leaf $resolvedStage) -notmatch '^m9r-release-stage-[a-f0-9]{32}$') {
            throw "Refusing to recursively remove an unexpected staging path: $resolvedStage"
        }
        Remove-Item -LiteralPath $resolvedStage -Recurse -Force
    }
}
