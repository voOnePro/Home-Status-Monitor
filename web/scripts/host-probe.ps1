[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
$OutputEncoding = [Console]::OutputEncoding
$ErrorActionPreference = 'SilentlyContinue'

$drive = Get-PSDrive -Name C
$osInfo = Get-CimInstance Win32_OperatingSystem

function EngineLoad($kinds) {
  $max = 0.0
  foreach ($value in $kinds.Values) {
    $capped = [Math]::Min(100.0, [double]$value)
    if ($capped -gt $max) { $max = $capped }
  }
  return [Math]::Round($max, 1)
}

$byLuid = @{}
$samples = (Get-Counter '\GPU Engine(*)\Utilization Percentage').CounterSamples
foreach ($sample in $samples) {
  if ($sample.InstanceName -notmatch 'luid_(0x[0-9a-f]+_0x[0-9a-f]+)_phys_\d+_eng_\d+_engtype_([a-z0-9]+)') { continue }
  $luid = $Matches[1]
  $kind = $Matches[2]
  if (-not $byLuid.ContainsKey($luid)) { $byLuid[$luid] = @{} }
  if (-not $byLuid[$luid].ContainsKey($kind)) { $byLuid[$luid][$kind] = 0.0 }
  $byLuid[$luid][$kind] += [double]$sample.CookedValue
}

$luidLoads = @()
foreach ($luid in $byLuid.Keys) {
  $luidLoads += [pscustomobject]@{ luid = $luid; load = (EngineLoad $byLuid[$luid]) }
}

$nvidia = @()
$smi = Get-Command nvidia-smi -ErrorAction SilentlyContinue
if ($smi) {
  $lines = & nvidia-smi --query-gpu=name,utilization.gpu,memory.used,memory.total --format=csv,noheader,nounits
  foreach ($line in @($lines)) {
    if ($line -match '^\s*(.+),\s*([0-9.]+),\s*([0-9.]+),\s*([0-9.]+)\s*$') {
      $nvidia += [pscustomobject]@{
        name = $Matches[1].Trim()
        load = [double]$Matches[2]
        memoryUsedMb = [int][Math]::Round([double]$Matches[3])
        memoryTotalMb = [int][Math]::Round([double]$Matches[4])
      }
    }
  }
}

$used = @{}
$gpus = @()
foreach ($card in $nvidia) {
  $best = $null
  $bestDelta = 999.0
  foreach ($item in $luidLoads) {
    if ($used.ContainsKey($item.luid)) { continue }
    $delta = [Math]::Abs([double]$item.load - [double]$card.load)
    if ($delta -lt $bestDelta) { $bestDelta = $delta; $best = $item }
  }
  if ($best) { $used[$best.luid] = $true }
  $gpus += @{
    name = [string]$card.name
    load = [Math]::Round([double]$card.load, 1)
    memoryUsedMb = $card.memoryUsedMb
    memoryTotalMb = $card.memoryTotalMb
  }
}

$controllers = @(Get-CimInstance Win32_VideoController | Where-Object {
  $_.Name -and $_.Name -notmatch 'Microsoft|Remote|Basic Display|Hyper-V|IddCx|Virtual'
})
foreach ($ctrl in $controllers) {
  $known = $false
  foreach ($card in $gpus) {
    if ($ctrl.Name -eq $card.name -or $ctrl.Name -like "*$($card.name)*") { $known = $true }
  }
  if ($known) { continue }
  $left = $luidLoads | Where-Object { -not $used.ContainsKey($_.luid) } | Select-Object -First 1
  $load = $null
  if ($left) {
    $used[$left.luid] = $true
    $load = $left.load
  }
  $gpus += @{
    name = [string]$ctrl.Name
    load = $load
    memoryUsedMb = $null
    memoryTotalMb = $null
  }
}

@{
  caption = [string]$osInfo.Caption
  diskUsed = [int64]$drive.Used
  diskFree = [int64]$drive.Free
  gpus = @($gpus)
} | ConvertTo-Json -Compress -Depth 4
