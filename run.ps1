[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8
Set-Location -Path $PSScriptRoot

# 若專案根目錄有 .env 檔，自動載入環境變數（例如 GEMINI_API_KEY）
$envFile = Join-Path $PSScriptRoot ".env"
if (Test-Path $envFile) {
    Get-Content $envFile -Encoding UTF8 | ForEach-Object {
        $line = $_.Trim()
        if ($line -and -not $line.StartsWith("#") -and $line.Contains("=")) {
            $parts = $line.Split("=", 2)
            $key = $parts[0].Trim()
            $val = $parts[1].Trim().Trim('"').Trim("'")
            [System.Environment]::SetEnvironmentVariable($key, $val, "Process")
        }
    }
}

function Ensure-Python {
    $pyExe = Join-Path $PSScriptRoot ".venv\Scripts\python.exe"
    if (-not (Test-Path $pyExe)) {
        Write-Host "[初始化] 找不到 Python 虛擬環境，正在建立並安裝相依套件..." -ForegroundColor Yellow
        python -m venv .venv
        if ($LASTEXITCODE -ne 0) {
            Write-Host "[錯誤] 建立虛擬環境失敗，請確認已安裝 Python。" -ForegroundColor Red
            return $false
        }
        & ".\.venv\Scripts\pip.exe" install -r backend\requirements.txt
        if ($LASTEXITCODE -ne 0) {
            Write-Host "[錯誤] 安裝 Python 套件失敗。" -ForegroundColor Red
            return $false
        }
    }
    return $true
}

function Ensure-Node {
    $nmDir = Join-Path $PSScriptRoot "frontend\node_modules"
    if (-not (Test-Path $nmDir)) {
        Write-Host "[初始化] 找不到前端套件，正在執行 npm install..." -ForegroundColor Yellow
        Push-Location frontend
        npm install
        $code = $LASTEXITCODE
        Pop-Location
        if ($code -ne 0) {
            Write-Host "[錯誤] npm install 失敗。" -ForegroundColor Red
            return $false
        }
    }
    return $true
}

function Start-Frontend {
    if (-not (Ensure-Node)) { return }
    Write-Host ""
    Write-Host "[啟動] 正在啟動 PWA 開發伺服器（http://localhost:5173）..." -ForegroundColor Cyan
    Write-Host "       按 Ctrl+C 可停止伺服器。" -ForegroundColor DarkGray
    Write-Host ""
    Start-Process "http://localhost:5173"
    Push-Location frontend
    npm run dev
    Pop-Location
}

while ($true) {
    Clear-Host
    Write-Host "========================================================" -ForegroundColor Cyan
    Write-Host "  Stock-Check｜台美股 AI 選股與 Agent Skill 分析工具" -ForegroundColor White
    Write-Host "========================================================" -ForegroundColor Cyan
    Write-Host ""
    Write-Host "  [1] 啟動 PWA 網頁預覽（自動開啟瀏覽器）"
    Write-Host "  [2] 更新股票資料（台股全市場 + 美股成分股）"
    Write-Host "  [3] 一鍵更新股票資料並啟動 PWA 預覽"
    Write-Host "  [4] 建置正式版 PWA（npm run build）"
    Write-Host "  [0] 離開"
    Write-Host ""
    $choice = Read-Host "請輸入選項編號 (0-4)"
    if ($null -eq $choice) { exit 0 }

    switch ($choice) {
        "1" {
            Start-Frontend
            Read-Host "按 Enter 返回選單"
        }
        "2" {
            if (Ensure-Python) {
                Write-Host "`n[執行] 正在更新台美股全市場資料並同步至前端..." -ForegroundColor Green
                & ".\.venv\Scripts\python.exe" backend\pipeline.py --market all --sync-frontend
            }
            Read-Host "`n按 Enter 返回選單"
        }
        "3" {
            if (Ensure-Python) {
                Write-Host "`n[執行] 正在更新台美股全市場資料並同步至前端..." -ForegroundColor Green
                & ".\.venv\Scripts\python.exe" backend\pipeline.py --market all --sync-frontend
                if ($LASTEXITCODE -eq 0) {
                    Start-Frontend
                } else {
                    Write-Host "[錯誤] 資料更新失敗。" -ForegroundColor Red
                }
            }
            Read-Host "`n按 Enter 返回選單"
        }
        "4" {
            if (Ensure-Node) {
                Write-Host "`n[建置] 正在編譯正式版 PWA（frontend\dist）..." -ForegroundColor Green
                Push-Location frontend
                npm run build
                Pop-Location
            }
            Read-Host "`n按 Enter 返回選單"
        }
        "0" {
            exit 0
        }
        default {
            Write-Host "無效選項，請重新輸入..." -ForegroundColor Yellow
            Start-Sleep -Seconds 1
        }
    }
}