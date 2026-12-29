$ErrorActionPreference = 'Stop'
$env:DOTNET_GENERATE_ASPNET_CERTIFICATE = 'false'
Push-Location $PSScriptRoot
try {
    Write-Host "Portfolio  http://127.0.0.1:5274/"
    Write-Host "Dashboard  http://127.0.0.1:5274/admin"
    dotnet run --no-launch-profile -- --local-editor
} finally {
    Pop-Location
}
