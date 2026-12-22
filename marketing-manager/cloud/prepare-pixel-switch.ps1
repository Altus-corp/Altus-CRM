# PREPARED ONLY - do not run with -Apply until Rohan approves.
# Switches the open pixel in NOT-YET-SENT AltusCampaign email bodies from the Apps Script tracker to Marketing Manager on Cloudflare.
#   Dry run (default): counts files that would change. Nothing is written.
#   -Apply           : backs up data\bodies to backups\bodies_<time>.zip first, then rewrites the pixel URL in place.
param([switch]$Apply)
$bodies = "C:\Users\RAKESH DUBEY\AltusCampaign\data\bodies"
$new = 'https://marketing-manager.billowing-sun-8e37.workers.dev/t/o/$1.gif'
$rx = 'https://script\.google\.com/macros/s/[A-Za-z0-9_-]+/exec\?t=o&(?:amp;)?id=([A-Za-z0-9_-]+)'
$files = Get-ChildItem $bodies -File -Recurse -Include *.html | ? { (Get-Content $_.FullName -Raw) -match $rx }
"Body files with the Apps Script pixel: $($files.Count)"
if (-not $Apply) { "Dry run only. Re-run with -Apply after approval."; exit 0 }
$zip = "C:\Users\RAKESH DUBEY\Documents\Projects\Marketing Manager\backups\bodies_$(Get-Date -Format yyyyMMdd_HHmm).zip"
Compress-Archive -Path "$bodies\*" -DestinationPath $zip
foreach ($f in $files) { $t = Get-Content $f.FullName -Raw; [IO.File]::WriteAllText($f.FullName, ($t -replace $rx, $new), (New-Object Text.UTF8Encoding($false))) }
"Rewrote $($files.Count) files. Backup: $zip"
