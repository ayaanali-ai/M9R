[CmdletBinding()]
param(
    [ValidateRange(1, 900)] [int] $DurationSeconds = 45,
    [ValidateRange(500, 5000)] [int] $IntervalMs = 1000,
    [ValidatePattern('^[a-zA-Z0-9_.-]{1,64}$')] [string[]] $AdditionalProcessName = @(),
    [switch] $IncludeSystemCpu
)

if (-not $IsWindows -and [Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT) {
    throw 'This sampler requires Windows.'
}

$names = @('m9r-web-broker', 'm9r-engine', 'm9r-native-input-host', 'm9r-overlay') + $AdditionalProcessName | Select-Object -Unique
if ($names.Count -gt 20) { throw 'Measure at most 20 process names.' }
$requestedIntervalMs = $IntervalMs
$IntervalMs = [int][Math]::Max($IntervalMs, [Math]::Ceiling($DurationSeconds * 1000 / 299))
$sampleLimit = [Math]::Floor($DurationSeconds * 1000 / $IntervalMs) + 1
$systemCpuAvailable = $false
if ($IncludeSystemCpu) {
    try {
        if (-not ('M9rAcceptanceSystemTimes' -as [type])) {
            Add-Type -ErrorAction Stop -TypeDefinition @'
using System.Runtime.InteropServices;
public static class M9rAcceptanceSystemTimes {
    [DllImport("kernel32.dll", SetLastError = true)]
    public static extern bool GetSystemTimes(out long idle, out long kernel, out long user);
}
'@
        }
        $systemCpuAvailable = $true
    } catch { }
}
$clock = [Diagnostics.Stopwatch]::StartNew()
$started = [DateTimeOffset]::UtcNow
$processes = @{}
$systemFirst = $null
$systemLast = $null
$systemSamples = 0

for ($sample = 0; $sample -lt $sampleLimit; $sample++) {
    $sampleAt = $clock.Elapsed.TotalMilliseconds
    if ($systemCpuAvailable) {
        [long] $idle = 0; [long] $kernel = 0; [long] $user = 0
        if ([M9rAcceptanceSystemTimes]::GetSystemTimes([ref]$idle, [ref]$kernel, [ref]$user)) {
            $systemLast = @{ idle = $idle; total = $kernel + $user }
            if ($null -eq $systemFirst) { $systemFirst = $systemLast }
            $systemSamples++
        }
    }
    foreach ($entry in (Get-Process -Name $names -ErrorAction SilentlyContinue | Sort-Object Id | Select-Object -First 128)) {
        try {
            $entryStart = $entry.StartTime.ToUniversalTime().ToString('o')
            $cpuMs = $entry.TotalProcessorTime.TotalMilliseconds
            $workingSet = $entry.WorkingSet64
        } catch { continue }

        $key = "$($entry.Id)/$entryStart"
        if (-not $processes.ContainsKey($key)) {
            if ($processes.Count -ge 256) { continue }
            $processes[$key] = [ordered]@{ name = $entry.ProcessName; pid = $entry.Id; startedAt = $entryStart;
                samples = 0; firstElapsedMs = $sampleAt; lastElapsedMs = $sampleAt; firstCpuMs = $cpuMs; lastCpuMs = $cpuMs;
                firstWorkingSetBytes = $workingSet; lastWorkingSetBytes = $workingSet; peakWorkingSetBytes = $workingSet }
        }
        $record = $processes[$key]
        $record.samples++
        $record.lastElapsedMs = $sampleAt
        $record.lastCpuMs = $cpuMs
        $record.lastWorkingSetBytes = $workingSet
        $record.peakWorkingSetBytes = [Math]::Max($record.peakWorkingSetBytes, $workingSet)
    }
    if ($sample + 1 -lt $sampleLimit) {
        $waitMs = [Math]::Floor(($sample + 1) * $IntervalMs - $clock.Elapsed.TotalMilliseconds)
        if ($waitMs -gt 0) { Start-Sleep -Milliseconds ([int]$waitMs) }
    }
}

$systemCpuPercent = $null
if ($systemSamples -gt 1) {
    $totalDelta = $systemLast.total - $systemFirst.total
    $idleDelta = $systemLast.idle - $systemFirst.idle
    if ($totalDelta -gt 0 -and $idleDelta -ge 0 -and $idleDelta -le $totalDelta) {
        $systemCpuPercent = [Math]::Round(100 * ($totalDelta - $idleDelta) / $totalDelta, 2)
    }
}

$results = foreach ($record in ($processes.Values | Sort-Object { $_.name }, { $_.pid })) {
    $wallMs = $record.lastElapsedMs - $record.firstElapsedMs
    $cpuMs = if ($record.samples -gt 1 -and $record.lastCpuMs -ge $record.firstCpuMs) { $record.lastCpuMs - $record.firstCpuMs } else { $null }
    [pscustomobject][ordered]@{ name = $record.name; pid = $record.pid; startedAt = $record.startedAt; samples = $record.samples;
        firstElapsedMs = [Math]::Round($record.firstElapsedMs, 2); lastElapsedMs = [Math]::Round($record.lastElapsedMs, 2);
        cpuTimeDeltaMs = $cpuMs; cpuPercentOfOneCore = if ($null -ne $cpuMs -and $wallMs -gt 0) { [Math]::Round(100 * $cpuMs / $wallMs, 2) } else { $null };
        firstWorkingSetBytes = $record.firstWorkingSetBytes; lastWorkingSetBytes = $record.lastWorkingSetBytes;
        peakWorkingSetBytes = $record.peakWorkingSetBytes;
        workingSetDeltaBytes = if ($record.samples -gt 1) { $record.lastWorkingSetBytes - $record.firstWorkingSetBytes } else { $null } }
}

[pscustomobject][ordered]@{ startedAt = $started.ToString('o'); endedAt = [DateTimeOffset]::UtcNow.ToString('o'); sampleCount = $sampleLimit;
    intervalMs = $IntervalMs; requestedIntervalMs = $requestedIntervalMs; requestedProcessNames = @($names); processLimitPerSample = 128; trackedProcessLimit = 256;
    systemCpuPercent = $systemCpuPercent; systemCpuSamples = $systemSamples;
    processes = @($results) } | ConvertTo-Json -Depth 5
