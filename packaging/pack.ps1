param(
    [Parameter(Mandatory)] [string] $ElectronArchive,
    [Parameter(Mandatory)] [string] $OutputPath
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$runtimeZip = (Resolve-Path -LiteralPath $ElectronArchive).Path
$output = [IO.Path]::GetFullPath($OutputPath)
if (Test-Path -LiteralPath $output) { throw "Release already exists: $output" }

Push-Location -LiteralPath $root
try {
    npm run build
    if ($LASTEXITCODE -ne 0) { throw 'The game build failed.' }
} finally { Pop-Location }

Add-Type -AssemblyName System.IO.Compression.FileSystem
$temp = [IO.Path]::GetFullPath([IO.Path]::GetTempPath())
$stage = Join-Path $temp ('shinjuku-pack-' + [Guid]::NewGuid().ToString('N'))
$bundle = Join-Path $stage '新宿决战'
$partial = "$output.$([Guid]::NewGuid().ToString('N')).partial"
[IO.Directory]::CreateDirectory((Split-Path -Parent $output)) | Out-Null

try {
    [IO.Compression.ZipFile]::ExtractToDirectory($runtimeZip, $bundle)
    Move-Item -LiteralPath (Join-Path $bundle 'electron.exe') -Destination (Join-Path $bundle '开始游戏.exe')
    $app = Join-Path $bundle 'resources/app'
    [IO.Directory]::CreateDirectory($app) | Out-Null
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'main.cjs'),(Join-Path $PSScriptRoot 'preload.cjs'),(Join-Path $PSScriptRoot 'package.json') -Destination $app
    Copy-Item -LiteralPath (Join-Path $root 'dist') -Destination $app -Recurse
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot '开始前.txt') -Destination $bundle
    Copy-Item -LiteralPath (Join-Path $root 'node_modules/three/LICENSE') -Destination (Join-Path $bundle 'LICENSE-Three.js.txt')
    [IO.Compression.ZipFile]::CreateFromDirectory($bundle, $partial, [IO.Compression.CompressionLevel]::Optimal, $true)
    Move-Item -LiteralPath $partial -Destination $output
    Get-Item -LiteralPath $output | Select-Object FullName,Length
} finally {
    if (Test-Path -LiteralPath $partial) { Remove-Item -LiteralPath $partial }
    if (Test-Path -LiteralPath $stage) {
        $resolved = (Resolve-Path -LiteralPath $stage).Path
        if ($resolved -eq $stage -and $resolved.StartsWith((Join-Path $temp 'shinjuku-pack-'), [StringComparison]::OrdinalIgnoreCase)) {
            Remove-Item -LiteralPath $resolved -Recurse -Force
        }
    }
}
