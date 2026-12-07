$ErrorActionPreference = 'Stop'

$repositoryRoot = Split-Path -Parent $PSScriptRoot
Push-Location $repositoryRoot
$secureUrl = $null
$urlPointer = [IntPtr]::Zero

try {
    $secureUrl = Read-Host 'Paste the fresh pooled Neon connection string (input is hidden)' -AsSecureString
    $urlPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureUrl)
    $env:MIGRATION_DATABASE_URL = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($urlPointer)

    & node scripts/migrate-local-to-neon.cjs --apply
    if ($LASTEXITCODE -ne 0) {
        throw "Migration utility exited with code $LASTEXITCODE"
    }
}
finally {
    Remove-Item Env:MIGRATION_DATABASE_URL -ErrorAction SilentlyContinue
    if ($urlPointer -ne [IntPtr]::Zero) {
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($urlPointer)
    }
    if ($secureUrl) {
        $secureUrl.Dispose()
    }
    Pop-Location
}
