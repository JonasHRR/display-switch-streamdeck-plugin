param([string] $OutputDirectory = (Join-Path $PSScriptRoot 'dist'))

$ErrorActionPreference = 'Stop'
$plugin = Join-Path $PSScriptRoot 'com.displayswitch.monitors.sdPlugin'
$compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path -LiteralPath $compiler)) {
    $compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\csc.exe'
}
$source = Join-Path $PSScriptRoot 'native\DisplayConfig.cs'
$binary = Join-Path $plugin 'bin\display-config.exe'
& $compiler /nologo /optimize+ /target:exe /reference:System.Web.Extensions.dll "/out:$binary" $source
if ($LASTEXITCODE -ne 0) { throw "The C# compiler exited with error $LASTEXITCODE." }

Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
New-Item -ItemType Directory -Path $OutputDirectory -Force | Out-Null
$destination = Join-Path (Resolve-Path -LiteralPath $OutputDirectory).Path 'DisplaySwitch.streamDeckPlugin'
$stream = [IO.File]::Create($destination)
try {
    $archive = [IO.Compression.ZipArchive]::new($stream, [IO.Compression.ZipArchiveMode]::Create, $true)
    try {
        $license = Join-Path $PSScriptRoot 'LICENSE'
        [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, $license, 'com.displayswitch.monitors.sdPlugin/LICENSE') | Out-Null
        foreach ($file in Get-ChildItem -LiteralPath $plugin -File -Recurse) {
            $relative = $file.FullName.Substring($PSScriptRoot.Length + 1).Replace('\', '/')
            [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, $file.FullName, $relative) | Out-Null
        }
    } finally {
        $archive.Dispose()
    }
} finally {
    $stream.Dispose()
}
Write-Output $destination
