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
if($Action -eq 'Status'){
 @{backendRunning=[bool](Test-BackendProcess);tunnelRunning=([bool](Test-TunnelProcesses));permanentServiceInstalledByThisProject=$false} | ConvertTo-Json -Compress; exit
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
Write-Output 'SUPERVISED_TEST_SESSION_STARTED; stop explicitly when testing ends; no service or startup task installed'
