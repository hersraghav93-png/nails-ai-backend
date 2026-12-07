param([ValidateSet('Start','Status','Stop','StopTunnel')][string]$Action='Status')
$ErrorActionPreference='Stop'
$privateRoot=Join-Path $env:LOCALAPPDATA 'NBD-AI-Commerce\phase3'
$projectRoot=Split-Path (Split-Path (Split-Path $PSScriptRoot -Parent) -Parent) -Parent
$connector=Join-Path $privateRoot 'bin\cloudflared.exe'
$tunnelConfig=Join-Path $privateRoot 'tunnel\config.yml'
function Test-BackendProcess {
 $file=Join-Path $privateRoot 'session.json'
 if(!(Test-Path -LiteralPath $file)){return $null}
 $data=Get-Content -Raw -LiteralPath $file | ConvertFrom-Json
 $process=Get-CimInstance Win32_Process -Filter ('ProcessId='+[int]$data.pid)
 if($process -and $process.Name -eq 'node.exe' -and $process.CommandLine -like '*phase3/server.cjs*'){return $process}
 return $null
}
function Test-TunnelProcesses {
 @(Get-CimInstance Win32_Process -Filter "name='cloudflared.exe'" | Where-Object {$_.ExecutablePath -eq $connector -and $_.CommandLine.Contains($tunnelConfig)})
}
function Get-TestSessionHealth {
 $backendReady=$false;$guardReady=$false;$connections=0
 try {
  $health=Invoke-RestMethod 'http://127.0.0.1:8848/health' -TimeoutSec 2
  $backendReady=$health.mode -eq 'dry-run' -and $health.inference -eq 'disabled' -and $health.outbound -eq 'disabled' -and $health.testBindingsOnly -eq $true
 } catch {}
 try {
  $guard=Invoke-WebRequest 'http://127.0.0.1:8850/meta/whatsapp' -Headers @{Host='commerce-test.nailsbydivya.store'} -SkipHttpErrorCheck -TimeoutSec 2
  $guardReady=$guard.StatusCode -eq 403 -and [string]$guard.Headers['Cache-Control'] -eq 'no-store'
 } catch {}
 try {
  $metrics=Invoke-WebRequest 'http://127.0.0.1:8851/metrics' -TimeoutSec 2
  $match=[regex]::Match($metrics.Content,'(?m)^cloudflared_tunnel_ha_connections\s+(\d+)\s*$')
  if($match.Success){$connections=[int]$match.Groups[1].Value}
 } catch {}
 return @{backendRunning=[bool](Test-BackendProcess);tunnelRunning=([bool](Test-TunnelProcesses));backendReady=$backendReady;guardReady=$guardReady;tunnelConnections=$connections;permanentServiceInstalledByThisProject=$false}
}
if($Action -eq 'Status'){
 Get-TestSessionHealth | ConvertTo-Json -Compress; exit
}
if($Action -in @('Stop','StopTunnel')){
 foreach($process in (Test-TunnelProcesses)){Stop-Process -Id $process.ProcessId}
 if($Action -eq 'Stop'){
  $backend=Test-BackendProcess;if($backend){Stop-Process -Id $backend.ProcessId}
  $data=[IO.Path]::GetFullPath((Join-Path $privateRoot 'postgres'))
  if([IO.Path]::GetDirectoryName($data) -ne [IO.Path]::GetFullPath($privateRoot)){throw 'Unsafe local cluster path'}
  $pidFile=Join-Path $data 'postmaster.pid'
  if(Test-Path -LiteralPath $pidFile){$lines=Get-Content -LiteralPath $pidFile;if([IO.Path]::GetFullPath($lines[1]) -ne $data -or $lines[3] -ne '55483'){throw 'Test cluster binding mismatch'};& 'D:\PostgreSQL\18\bin\pg_ctl.exe' -D $data -w -m fast stop | Out-Null;if($LASTEXITCODE -ne 0){throw 'Local test cluster stop failed'}}
 }
 Write-Output 'SUPERVISED_TEST_PROCESSES_STOPPED; persistent data retained';exit
}
$backendProcess=Test-BackendProcess
foreach($listener in @(Get-NetTCPConnection -State Listen -LocalPort 8848,8850 -ErrorAction SilentlyContinue)){
 if(!$backendProcess -or $listener.OwningProcess -ne $backendProcess.ProcessId -or $listener.LocalAddress -ne '127.0.0.1'){throw 'Unexpected process or binding on approved test ports'}
}
& node (Join-Path $PSScriptRoot 'database.cjs');if($LASTEXITCODE -ne 0){throw 'Local database preparation failed'}
& node -e "require(process.argv[1]).writeTunnelConfig()" (Join-Path $PSScriptRoot 'local.cjs');if($LASTEXITCODE -ne 0){throw 'Private tunnel configuration failed'}
if(!(Test-BackendProcess)){
 Start-Process node -WindowStyle Hidden -WorkingDirectory $projectRoot -ArgumentList @('integrations/ai-commerce/phase3/server.cjs') -RedirectStandardOutput (Join-Path $privateRoot 'backend.stdout.log') -RedirectStandardError (Join-Path $privateRoot 'backend.stderr.log') | Out-Null
 for($i=0;$i -lt 20;$i++){if(Test-BackendProcess){break};Start-Sleep -Milliseconds 500}
 if(!(Test-BackendProcess)){throw 'Test backend did not start; inspect private sanitized startup log'}
}
if(!(Test-TunnelProcesses)){
 if((Get-FileHash -LiteralPath $connector -Algorithm SHA256).Hash.ToLowerInvariant() -ne 'd0e5ea55d46d0d28e5b55029f5a960b08751594634eb75e43652aeeb0082bcba'){throw 'Connector checksum mismatch'}
 Start-Process $connector -WindowStyle Hidden -WorkingDirectory $privateRoot -ArgumentList @('--config',('"'+$tunnelConfig+'"'),'tunnel','run') -RedirectStandardOutput (Join-Path $privateRoot 'connector.stdout.log') -RedirectStandardError (Join-Path $privateRoot 'connector.stderr.log') | Out-Null
}
$readyTimer=[Diagnostics.Stopwatch]::StartNew()
do {
 $testSessionHealth=Get-TestSessionHealth
 if($testSessionHealth.backendRunning -and $testSessionHealth.tunnelRunning -and $testSessionHealth.backendReady -and $testSessionHealth.guardReady -and $testSessionHealth.tunnelConnections -gt 0){
  Write-Output 'SUPERVISED_TEST_SESSION_READY; backend and guard verified, connector connected; no service or startup task installed'
  exit
 }
 Start-Sleep -Milliseconds 500
} while($readyTimer.Elapsed.TotalSeconds -lt 30)
throw 'Approved test processes are not ready; inspect private sanitized logs. No new resources were created.'
