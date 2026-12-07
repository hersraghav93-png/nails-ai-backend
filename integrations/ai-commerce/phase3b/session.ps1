param([ValidateSet('Start','Stop','Status')][string]$Action='Status')
$ErrorActionPreference='Stop'
$privateRoot=Join-Path $env:LOCALAPPDATA 'NBD-AI-Commerce\phase3'
$projectRoot=Split-Path (Split-Path (Split-Path $PSScriptRoot -Parent) -Parent) -Parent
function PreviewProcess {
 $file=Join-Path $privateRoot 'preview3b-session.json';if(!(Test-Path -LiteralPath $file)){return $null}
 $session=Get-Content -Raw -LiteralPath $file | ConvertFrom-Json
 $process=Get-CimInstance Win32_Process -Filter ('ProcessId='+[int]$session.pid)
 if($process -and $process.Name -eq 'node.exe' -and $process.CommandLine -like '*phase3b/server.cjs*'){return $process};return $null
}
function PreviewReady {try{$r=Invoke-WebRequest 'http://127.0.0.1:8860/hub/' -TimeoutSec 2;return $r.StatusCode -eq 200 -and [string]$r.Headers['Cache-Control'] -eq 'no-store'}catch{return $false}}
if($Action -eq 'Status'){@{previewRunning=[bool](PreviewProcess);previewReady=(PreviewReady);origin='http://127.0.0.1:8860';publicExposure=$false} | ConvertTo-Json -Compress;exit}
if($Action -eq 'Stop'){$process=PreviewProcess;if($process){Stop-Process -Id $process.ProcessId};Write-Output 'LOCAL_PREVIEW_STOPPED; WhatsApp services and database retained';exit}
$current=PreviewProcess
foreach($listener in @(Get-NetTCPConnection -State Listen -LocalPort 8860 -ErrorAction SilentlyContinue)){if(!$current -or $listener.OwningProcess -ne $current.ProcessId -or $listener.LocalAddress -ne '127.0.0.1'){throw 'Preview port belongs to another process'}}
if(!$current){Start-Process node -WindowStyle Hidden -WorkingDirectory $projectRoot -ArgumentList 'integrations/ai-commerce/phase3b/server.cjs' -RedirectStandardOutput (Join-Path $privateRoot 'preview3b.stdout.log') -RedirectStandardError (Join-Path $privateRoot 'preview3b.stderr.log')}
$timer=[Diagnostics.Stopwatch]::StartNew();do{if((PreviewProcess) -and (PreviewReady)){Write-Output 'LOCAL_PREVIEW_READY http://127.0.0.1:8860/hub/; no service installed';exit};Start-Sleep -Milliseconds 500}while($timer.Elapsed.TotalSeconds -lt 30)
throw 'Local preview not ready; existing WhatsApp services were not changed'
