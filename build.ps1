param(
    [string]$Configuration = "Release",
    [string]$EmbyVersion = "4.9.1.90"
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$project = Join-Path $root "src\Emby.LaosijiSubtitles.csproj"

dotnet build $project -c $Configuration -p:EmbyVersion=$EmbyVersion

$dll = Join-Path $root "src\bin\$Configuration\netstandard2.1\Emby.LaosijiSubtitles.dll"
if (Test-Path $dll) {
    Write-Host "Built: $dll"
} else {
    throw "Build finished, but DLL was not found: $dll"
}
