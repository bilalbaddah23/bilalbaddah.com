# Runs the site on this computer: http://127.0.0.1:5274/admin
$ErrorActionPreference = 'Stop'
$env:DOTNET_GENERATE_ASPNET_CERTIFICATE = 'false'
$env:ASPNETCORE_ENVIRONMENT = 'Development'
Push-Location $PSScriptRoot
try {
    if (-not (Test-Path 'App_Data\admin.json')) {
        Write-Host 'Create a local dashboard account first (it stays in App_Data, which Git ignores):'
        dotnet run --no-launch-profile -- --set-admin
    }
    Write-Host 'Dashboard  http://127.0.0.1:5274/admin'
    Write-Host 'A shop     http://127.0.0.1:5274/shop-name'
    dotnet run --no-launch-profile --urls http://127.0.0.1:5274
} finally {
    Pop-Location
}
