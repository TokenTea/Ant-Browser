Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
Set-Location $repoRoot

function Invoke-NativeCommand {
    param(
        [Parameter(Mandatory = $true)]
        [string]$FilePath,
        [string[]]$Arguments = @()
    )

    & $FilePath @Arguments
    if ($LASTEXITCODE -ne 0) {
        $argText = if ($Arguments.Count -gt 0) { " $($Arguments -join ' ')" } else { "" }
        throw "$FilePath$argText failed with exit code $LASTEXITCODE"
    }
}

function Assert-RequiredSourceFiles {
    param(
        [Parameter(Mandatory = $true)]
        [string]$Action,
        [Parameter(Mandatory = $true)]
        [string[]]$Paths
    )

    $missing = @()
    foreach ($relativePath in $Paths) {
        $fullPath = Join-Path $repoRoot $relativePath
        if (-not (Test-Path -LiteralPath $fullPath -PathType Leaf)) {
            $missing += $relativePath
        }
    }

    if ($missing.Count -gt 0) {
        throw "$Action requires a complete source tree. Missing files: $($missing -join ', ')"
    }
}

try {
    Write-Host "========================================"
    Write-Host "  Ant Browser - Build Script"
    Write-Host "========================================"
    Write-Host ""
    Write-Host "Current workdir: $repoRoot"
    Write-Host ""

    $env:GOPROXY = if ($env:GOPROXY) { $env:GOPROXY } else { "https://goproxy.cn,direct" }
    Write-Host "[0/7] Environment ready (GOPROXY=$($env:GOPROXY))"
    Write-Host ""

    Assert-RequiredSourceFiles -Action "Building from source" -Paths @(
        "go.mod",
        "go.sum",
        "main.go",
        "wails.json"
    )

    Write-Host "[1/7] Installing frontend dependencies..."
    Push-Location (Join-Path $repoRoot "frontend")
    try {
        Invoke-NativeCommand -FilePath "npm" -Arguments @("install")
        Invoke-NativeCommand -FilePath "npm" -Arguments @("run", "ensure:native")
    }
    finally {
        Pop-Location
    }

    Write-Host ""
    Write-Host "[2/7] Installing Go dependencies..."
    Invoke-NativeCommand -FilePath "go" -Arguments @("mod", "download")
    Invoke-NativeCommand -FilePath "go" -Arguments @("mod", "tidy")

    Write-Host ""
    Write-Host "[3/7] Ensuring frontend\dist exists..."
    $frontendDist = Join-Path $repoRoot "frontend/dist"
    $tempDistCreated = $false
    if (-not (Test-Path -LiteralPath $frontendDist)) {
        New-Item -ItemType Directory -Path $frontendDist -Force | Out-Null
        Set-Content -LiteralPath (Join-Path $frontendDist "index.html") -Value "" -Encoding ascii
        $tempDistCreated = $true
        Write-Host "OK temporary dist directory created"
    } else {
        Write-Host "OK dist directory already exists"
    }

    Write-Host ""
    Write-Host "[4/7] Generating Wails bindings..."
    Invoke-NativeCommand -FilePath "cmd" -Arguments @("/c", "call scripts\dev\generate-bindings.bat --no-pause")

    $binaryPath = Join-Path $repoRoot "build/bin/ant-chrome.exe"

    Write-Host ""
    Write-Host "[5/7] Building frontend..."
    if ($tempDistCreated -and (Test-Path -LiteralPath $frontendDist)) {
        Remove-Item -LiteralPath $frontendDist -Recurse -Force -ErrorAction SilentlyContinue
    }
    Push-Location (Join-Path $repoRoot "frontend")
    try {
        Invoke-NativeCommand -FilePath "npm" -Arguments @("run", "build:clean")
    }
    finally {
        Pop-Location
    }

    Write-Host ""
    Write-Host "[6/7] Building app..."
    if (Get-Command wails -ErrorAction SilentlyContinue) {
        Invoke-NativeCommand -FilePath "wails" -Arguments @("build", "-tags", "native_webview2loader")
    }
    else {
        $localSyso = Join-Path $repoRoot "ant-chrome-local-res_windows_amd64.syso"
        $localRc = Join-Path ([System.IO.Path]::GetTempPath()) ("ant-chrome-local-res-" + $PID + ".rc")
        $windres = Get-Command windres -ErrorAction SilentlyContinue
        $iconFile = Join-Path $repoRoot "build/windows/icon.ico"
        try {
            if ($null -ne $windres -and (Test-Path -LiteralPath $iconFile -PathType Leaf)) {
                $iconFileForRc = $iconFile -replace "\\", "/"
                [System.IO.File]::WriteAllText($localRc, "1 ICON `"$iconFileForRc`"`r`n", [System.Text.Encoding]::ASCII)
                Invoke-NativeCommand -FilePath $windres.Source -Arguments @("-i", $localRc, "-o", $localSyso, "-O", "coff", "-F", "pe-x86-64")
            }
            Invoke-NativeCommand -FilePath "go" -Arguments @("build", "-tags", "desktop,production,native_webview2loader", "-ldflags", "-s -w -H windowsgui", "-o", "build/bin/ant-chrome.exe", ".")
        }
        finally {
            foreach ($tempResPath in @($localSyso, $localRc)) {
                if (Test-Path -LiteralPath $tempResPath) {
                    Remove-Item -LiteralPath $tempResPath -Force -ErrorAction SilentlyContinue
                }
            }
        }
    }

    if ($tempDistCreated -and (Test-Path -LiteralPath $frontendDist)) {
        Remove-Item -LiteralPath $frontendDist -Recurse -Force -ErrorAction SilentlyContinue
    }

    Write-Host ""
    Write-Host "[7/7] Copying runtime dependencies..."
    $binDir = Join-Path $repoRoot "bin"
    $mihomoPath = Join-Path $binDir "mihomo.exe"
    if (-not (Test-Path -LiteralPath $mihomoPath -PathType Leaf)) {
        $pythonCmd = Get-Command python -ErrorAction SilentlyContinue
        if ($null -eq $pythonCmd) {
            $pythonCmd = Get-Command py -ErrorAction SilentlyContinue
        }
        if ($null -eq $pythonCmd) {
            throw "bin\mihomo.exe not found and python/py is unavailable to run scripts\runtime\fetch-mihomo.py"
        }
        Write-Host "Fetching latest Mihomo runtime via scripts\runtime\fetch-mihomo.py..."
        Invoke-NativeCommand -FilePath $pythonCmd.Source -Arguments @("scripts/runtime/fetch-mihomo.py", "--target", "windows-amd64", "--if-missing")
    }
    $targetDir = Join-Path $repoRoot "build/bin/bin"
    if (Test-Path -LiteralPath $mihomoPath -PathType Leaf) {
        if (-not (Test-Path -LiteralPath $targetDir -PathType Container)) {
            New-Item -ItemType Directory -Path $targetDir -Force | Out-Null
        }
        Copy-Item -LiteralPath $mihomoPath -Destination (Join-Path $targetDir "mihomo.exe") -Force
        Write-Host "OK copied bin\mihomo.exe to build\bin\bin\"
    } else {
        Write-Host "[WARN] bin\mihomo.exe not found, skipping copy"
    }

    Write-Host ""
    Write-Host "========================================"
    Write-Host "  OK build completed"
    Write-Host "========================================"
    Write-Host ""
    Write-Host "Executable: build\bin\ant-chrome.exe"
    exit 0
}
catch {
    Write-Host ""
    Write-Host "[ERROR] $($_.Exception.Message)"
    exit 1
}
finally {
    & npm config delete proxy 2>$null | Out-Null
    & npm config delete https-proxy 2>$null | Out-Null
}
