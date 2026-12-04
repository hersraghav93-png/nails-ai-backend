param([Parameter(Mandatory)][string]$ReviewFile,[Parameter(Mandatory)][string]$DecisionFile)
$ErrorActionPreference='Stop'
$privateRoot=[IO.Path]::GetFullPath((Join-Path $env:LOCALAPPDATA 'NBD-AI-Commerce\phase3'))
foreach($candidate in @($ReviewFile,$DecisionFile)){if([IO.Path]::GetDirectoryName([IO.Path]::GetFullPath($candidate)) -ne $privateRoot){throw 'Private review directory required'}}
$review=Get-Content -Raw -LiteralPath $ReviewFile | ConvertFrom-Json
Add-Type -AssemblyName System.Windows.Forms
$f=New-Object Windows.Forms.Form; $f.Text='Approve ONE NBD WhatsApp TEST reply';$f.Width=760;$f.Height=650;$f.StartPosition='CenterScreen'
$details=New-Object Windows.Forms.TextBox;$details.Multiline=$true;$details.ReadOnly=$true;$details.ScrollBars='Vertical';$details.Left=18;$details.Top=16;$details.Width=705;$details.Height=380
$details.Text="TEST ONLY. App: 3554620398049239`r`nMeta test phone ID: 1415796158291311`r`nRecipient: +91 73076 22189`r`nOutbox: $($review.outboxId)`r`nText SHA-256: $($review.textHash)`r`n`r`nEXACT REPLY:`r`n$($review.text)`r`n`r`nPolicy: https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing/"
$consent=New-Object Windows.Forms.CheckBox;$consent.Left=18;$consent.Top=410;$consent.Width=705;$consent.Height=42;$consent.Text='I reviewed this exact reply, current recipient consent, and a customer-initiated message within 24 hours.'
$cost=New-Object Windows.Forms.CheckBox;$cost.Left=18;$cost.Top=458;$cost.Width=705;$cost.Height=42;$cost.Text='I verified this test phone has free service-message quota available and this ONE reply has zero additional cost. No billing will be added.'
$approve=New-Object Windows.Forms.Button;$approve.Text='Approve this exact single test reply';$approve.Left=390;$approve.Top=528;$approve.Width=330;$approve.Enabled=$false
$update={ $approve.Enabled=$consent.Checked -and $cost.Checked };$consent.Add_CheckedChanged($update);$cost.Add_CheckedChanged($update)
$approve.Add_Click({@{approved=$true;approvedAt=[DateTime]::UtcNow.ToString('o')} | ConvertTo-Json | Set-Content -LiteralPath $DecisionFile -Encoding UTF8;$f.Close()})
$f.Controls.AddRange(@($details,$consent,$cost,$approve));[void]$f.ShowDialog()
