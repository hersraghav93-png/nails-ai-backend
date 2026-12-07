param([ValidateSet('Initialize','Prompt','Read','CopyVerification','CopyOperator','Status')][string]$Action = 'Status', [string]$Name, [switch]$ExposedAuthorizationRevoked)
$ErrorActionPreference = 'Stop'
$privateRoot = Join-Path $env:LOCALAPPDATA 'NBD-AI-Commerce\phase3'
New-Item -ItemType Directory -Force -Path $privateRoot | Out-Null
$sid = [Security.Principal.WindowsIdentity]::GetCurrent().User
if ($Action -eq 'Initialize') {
  & icacls $privateRoot /inheritance:r /grant:r ('*'+$sid.Value+':(OI)(CI)F') '*S-1-5-18:(OI)(CI)F' /Q | Out-Null
  if($LASTEXITCODE -ne 0){throw 'Private directory ACL setup failed'}
}
$allowed=@($sid.Value,'S-1-5-18')
foreach($entry in (Get-Acl -LiteralPath $privateRoot).Access){
  if($entry.AccessControlType -eq 'Allow' -and $entry.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value -notin $allowed){throw 'Unexpected private directory access rule'}
}
$file = Join-Path $privateRoot 'secrets.dpapi.json'
$values = @{}; $updates=@{}
if (Test-Path -LiteralPath $file) { $data=Get-Content -Raw -LiteralPath $file | ConvertFrom-Json; $data.psobject.Properties | ForEach-Object { $values[$_.Name]=$_.Value } }
function Save-Values {
  $mutex=New-Object Threading.Mutex($false,('Local\NBD-AI-Phase3-Secrets-'+$sid.Value))
  if(!$mutex.WaitOne(5000)){throw 'Private secret store busy'}
  $temporary=Join-Path $privateRoot ('secret-write-'+[Guid]::NewGuid().ToString('N')+'.tmp')
  try {
    $latest=@{}
    if(Test-Path -LiteralPath $file){$record=Get-Content -Raw -LiteralPath $file | ConvertFrom-Json;$record.psobject.Properties | ForEach-Object {$latest[$_.Name]=$_.Value}}
    foreach($key in $updates.Keys){$latest[$key]=$updates[$key]}
    [IO.File]::WriteAllText($temporary,($latest | ConvertTo-Json),(New-Object Text.UTF8Encoding($false)))
    [IO.File]::Move($temporary,$file,$true)
  } finally {if(Test-Path -LiteralPath $temporary){Remove-Item -LiteralPath $temporary};$mutex.ReleaseMutex();$mutex.Dispose()}
}
function Seal-Value([string]$value) { ConvertTo-SecureString $value -AsPlainText -Force | ConvertFrom-SecureString }
if ($Action -eq 'Initialize') {
  foreach ($key in @('identityKey','toolKey','opsKey','dataKey','verifyToken','pgPassword','approvalKey')) {
    if (!$values.ContainsKey($key)) { $bytes=New-Object byte[] 32; [Security.Cryptography.RandomNumberGenerator]::Fill($bytes); $values[$key]=Seal-Value ([Convert]::ToBase64String($bytes));$updates[$key]=$values[$key] }
  }
  Save-Values; Write-Output 'PRIVATE_STORE_INITIALIZED'; exit
}
if ($Action -eq 'Status') { @{ initialized=(Test-Path $file); appSecretReady=$values.ContainsKey('appSecret'); accessTokenReady=$values.ContainsKey('accessToken') } | ConvertTo-Json -Compress; exit }
if ($Action -eq 'Read') {
  if ($Name -notin @('identityKey','toolKey','opsKey','dataKey','verifyToken','pgPassword','approvalKey','appSecret','accessToken')) { throw 'Invalid secret name' }
  if (!$values.ContainsKey($Name)) { throw 'Secret not provisioned' }
  $secret=ConvertTo-SecureString $values[$Name]; $ptr=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
  try { [Console]::Write([Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }; exit
}
Add-Type -AssemblyName System.Windows.Forms
if ($Action -in @('CopyVerification','CopyOperator')) {
  $keyName=if($Action -eq 'CopyOperator'){'opsKey'}else{'verifyToken'}
  $secret=ConvertTo-SecureString $values[$keyName]; $ptr=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
  try { [Windows.Forms.Clipboard]::SetText([Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
  $message=if($Action -eq 'CopyOperator'){'The local operator key is on your clipboard. Paste only into http://127.0.0.1:8848/operator/ and clear your clipboard afterwards.'}else{'The independent test verification token is on your clipboard. Paste it only into the NBD AI Commerce Test webhook Verify token field. Clear the clipboard afterwards.'}
  [Windows.Forms.MessageBox]::Show($message,'NBD private test setup') | Out-Null; exit
}
if ($Name -notin @('appSecret','accessToken')) { throw 'Only Meta test secrets can be prompted' }
$form=New-Object Windows.Forms.Form; $form.Text='NBD AI Commerce — private test secret'; $form.Width=510; $form.Height=210; $form.StartPosition='CenterScreen'
$label=New-Object Windows.Forms.Label; $label.Left=18; $label.Top=18; $label.Width=460; $label.Height=48
$label.Text=if($Name -eq 'appSecret'){'Paste the App Secret for NBD AI Commerce Test (App 3554620398049239). It stays encrypted for this Windows user, outside source control.'}else{'Paste a FRESH least-privilege Meta TEST token. Never reuse the exposed token. This does not enable sending.'}
$box=New-Object Windows.Forms.TextBox; $box.Left=18; $box.Top=78; $box.Width=455; $box.UseSystemPasswordChar=$true
$save=New-Object Windows.Forms.Button; $save.Text='Save privately'; $save.Left=325; $save.Top=118; $save.Width=145
if($Name -eq 'accessToken'){
 $form.Height=310;$label.Height=90;$box.Top=112;$save.Top=214
 $label.Text='Only for NBD AI Commerce Test (3554620398049239). Revoke the screenshot-exposed test authorization first, then generate a NEW temporary token limited to test assets. Paste it below. This stores locally with DPAPI and does not enable sending.'
 $revoked=New-Object Windows.Forms.CheckBox;$revoked.Left=18;$revoked.Top=150;$revoked.Width=455;$revoked.Height=52;$revoked.Text='I revoked the exposed test authorization and generated this NEW test token.';$revoked.Checked=$false
 $save.Enabled=$false;$revoked.Add_CheckedChanged({$save.Enabled=$revoked.Checked});$form.Controls.Add($revoked)
}
$save.Add_Click({ if($box.Text.Length -lt 32 -or ($Name -eq 'accessToken' -and !$revoked.Checked)){return}; $updates[$Name]=Seal-Value $box.Text.Trim(); Save-Values; if($Name -eq 'accessToken'){@{provisionedAt=[DateTime]::UtcNow.ToString('o'); exposedAuthorizationRevoked=$true; appId='3554620398049239'} | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $privateRoot 'token-provenance.json') -Encoding UTF8}; $box.Clear(); $form.Close() })
$form.Controls.AddRange(@($label,$box,$save)); $form.AcceptButton=$save
[void]$form.ShowDialog()
