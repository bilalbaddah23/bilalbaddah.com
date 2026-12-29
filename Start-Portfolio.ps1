# Local preview with the dashboard: http://127.0.0.1:5274/  and  http://127.0.0.1:5274/admin
$ErrorActionPreference = 'Stop'
$env:DOTNET_GENERATE_ASPNET_CERTIFICATE = 'false'
$env:ASPNETCORE_ENVIRONMENT = 'Development'
Push-Location $PSScriptRoot
try {
    if (-not (Test-Path 'App_Data\admin.json')) {
        Write-Host 'Create a local dashboard account first (it stays in App_Data, which Git ignores):'
        dotnet run --no-launch-profile -- --set-admin
    }
    Write-Host 'Portfolio  http://127.0.0.1:5274/'
    Write-Host 'Dashboard  http://127.0.0.1:5274/admin'
    dotnet run --no-launch-profile --urls http://127.0.0.1:5274
} finally {
    Pop-Location
}
