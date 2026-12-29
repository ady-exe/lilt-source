import { clampPosition } from '../nowPlaying.ts';
import type { PlaybackControls, PlaybackSnapshot, PlayerUpdate, Track } from '../types.ts';

/** How often the PowerShell helper reads the Windows media session. */
export const SMTC_POLL_MS = 250;

/** Sentinels replaced with real values when the helper scripts are built. */
const POLL_SENTINEL = '__POLL_MS__';
const PARENT_SENTINEL = '__PARENT_PID__';
const SEEK_SENTINEL = '__SEEK_MS__';

export interface SmtcSample {
  /** False when the Spotify desktop app has no song or podcast loaded. */
  found: boolean;
  state: 'none' | 'playing' | 'paused' | 'ad';
  title: string;
  artist: string;
  album: string;
  /** Playback position when the helper took the sample, in milliseconds. */
  positionMs: number;
  durationMs: number;
  /** Unix time in milliseconds when the helper took the sample. */
  sampledAt: number;
  /** Timeline anchor reported by the native helper; lets the player spot stale samples after a seek. */
  rawPositionMs?: number;
  timelineUpdatedAt?: number;
  /** Which transport controls Spotify says are available right now. */
  controls?: PlaybackControls;
}

export type SmtcEvent =
  | { kind: 'ready' }
  | { kind: 'error'; message: string }
  | { kind: 'sample'; sample: SmtcSample };

const EMPTY_SAMPLE: SmtcSample = {
  found: false,
  state: 'none',
  title: '',
  artist: '',
  album: '',
  positionMs: 0,
  durationMs: 0,
  sampledAt: 0,
};

const AD_PATTERN = /^(advertisement|ad|advert|ad break)$/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

function number(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function emptySample(): SmtcSample {
  return { ...EMPTY_SAMPLE };
}

/**
 * Turn one JSON line from LiltMedia.exe (or the PowerShell fallback) into an
 * event the player can use. Returns null for anything that is not a helper line.
 */
export function parseSmtcLine(line: string): SmtcEvent | null {
  let raw: unknown;
  try {
    raw = JSON.parse(line);
  } catch {
    return null;
  }
  if (!isRecord(raw)) return null;

  if (raw.ok === false) {
    return { kind: 'error', message: text(raw.error) || 'Windows media lookup failed.' };
  }
  if (raw.ready === true) return { kind: 'ready' };
  if (raw.found !== true) return { kind: 'sample', sample: emptySample() };

  const title = text(raw.title);
  const artist = text(raw.artist) || text(raw.albumArtist);
  if (!title && !artist) return { kind: 'sample', sample: emptySample() };

  const status = text(raw.status).toLowerCase();
  if (status === 'stopped' || status === 'closed') {
    return { kind: 'sample', sample: emptySample() };
  }

  const durationMs = Math.max(0, Math.round(number(raw.durationMs)));
  const rawPosition = Math.max(0, Math.round(number(raw.positionMs)));
  const positionMs = clampPosition(rawPosition, durationMs);
  const sampledAt = Math.max(0, Math.round(number(raw.sampledAt)));

  let state: SmtcSample['state'];
  if (AD_PATTERN.test(title) || AD_PATTERN.test(artist)) state = 'ad';
  else if (status === 'playing') state = 'playing';
  else state = 'paused';

  const result: SmtcSample = {
    found: true,
    state,
    title,
    artist,
    album: text(raw.album),
    positionMs,
    durationMs,
    sampledAt,
  };
  if (typeof raw.rawPositionMs === 'number' && Number.isFinite(raw.rawPositionMs)) {
    result.rawPositionMs = Math.round(raw.rawPositionMs);
  }
  if (typeof raw.timelineUpdatedAt === 'number' && Number.isFinite(raw.timelineUpdatedAt)) {
    result.timelineUpdatedAt = Math.round(raw.timelineUpdatedAt);
  }
  if (isRecord(raw.controls)) {
    result.controls = {
      playPause: raw.controls.playPause === true,
      next: raw.controls.next === true,
      previous: raw.controls.previous === true,
      seek: raw.controls.seek === true,
    };
  }
  return { kind: 'sample', sample: result };
}

/** A Spotify search link for the song; SMTC does not expose track IDs. */
export function spotifySearchUrl(artist: string, title: string): string {
  const query = [artist, title].map((part) => part.trim()).filter(Boolean).join(' ');
  return query ? `https://open.spotify.com/search/${encodeURIComponent(query)}` : '';
}

/**
 * Turn a sampled Windows media session into the playback update the app uses.
 * The position is already extrapolated by the helper at `sampledAt`.
 */
export function updateFromSample(sample: SmtcSample, measuredAt: number): PlayerUpdate {
  if (!sample.found || sample.state === 'none') return { kind: 'nothing' };
  if (sample.state === 'ad') return { kind: 'ad' };

  const title = sample.title || 'Unknown track';
  const artist = sample.artist || 'Unknown artist';
  const track: Track = {
    id: `smtc:${artist}|${title}`,
    kind: 'track',
    title,
    artist,
    album: sample.album,
    artworkUrl: '',
    url: spotifySearchUrl(sample.artist, sample.title),
    durationMs: sample.durationMs,
  };

  const snapshot: PlaybackSnapshot = {
    track,
    isPlaying: sample.state === 'playing',
    progressMs: clampPosition(sample.positionMs, sample.durationMs),
    measuredAt,
  };
  if (sample.controls) snapshot.controls = { ...sample.controls };
  return { kind: 'track', snapshot };
}

/**
 * The PowerShell helper. It reads the Spotify desktop app's Windows media
 * session (SMTC) in a loop and prints one JSON line per sample. This needs
 * no Spotify account, login or Developer app at all.
 */
const HELPER_SCRIPT = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' } | Select-Object -First 1)

function Await-Result($operation, $resultType) {
  $task = $asTask.MakeGenericMethod($resultType).Invoke($null, @($operation))
  $task.Wait(-1) | Out-Null
  return $task.Result
}

function Send-Event($value) {
  [Console]::Out.WriteLine(($value | ConvertTo-Json -Compress -Depth 4))
  [Console]::Out.Flush()
}

function Get-SpotifySession($list) {
  foreach ($candidate in $list) {
    $appId = [string]$candidate.SourceAppUserModelId
    if ($appId -and $appId.ToLowerInvariant().Contains('spotify')) { return $candidate }
  }
  return $null
}

function Clean-Text($value) {
  if ($null -eq $value) { return '' }
  return ([string]$value).Trim()
}

$managerType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]
$mediaType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties]
$pollMs = ${POLL_SENTINEL}
$parentPid = ${PARENT_SENTINEL}
$parent = $null
if ($parentPid -gt 0) {
  try { $parent = [System.Diagnostics.Process]::GetProcessById($parentPid) } catch { exit 0 }
}
$manager = Await-Result ($managerType::RequestAsync()) $managerType
Send-Event @{ ok = $true; ready = $true }

while ($true) {
  # Stop by ourselves if Lilt is no longer running, so no helper is left behind.
  if ($null -ne $parent) {
    $parentGone = $false
    try { $parentGone = $parent.HasExited } catch { $parentGone = $true }
    if ($parentGone) { break }
  }
  try {
    $session = Get-SpotifySession ($manager.GetSessions())
    $stale = $false
    if ($null -eq $session) {
      $stale = $true
    } else {
      $current = [string]$session.GetPlaybackInfo().PlaybackStatus
      if ($current -eq 'Stopped' -or $current -eq 'Closed') { $stale = $true }
    }
    if ($stale) {
      # Spotify may have been closed and opened again since the last poll.
      $manager = Await-Result ($managerType::RequestAsync()) $managerType
      $session = Get-SpotifySession ($manager.GetSessions())
    }

    if ($null -eq $session) {
      Send-Event @{ ok = $true; found = $false }
    } else {
      $playback = $session.GetPlaybackInfo()
      $status = ([string]$playback.PlaybackStatus).ToLowerInvariant()
      if ($status -eq 'stopped' -or $status -eq 'closed') {
        Send-Event @{ ok = $true; found = $false }
      } else {
        $media = Await-Result ($session.TryGetMediaPropertiesAsync()) $mediaType
        $title = Clean-Text $media.Title
        $artist = Clean-Text $media.Artist
        if (-not $artist) { $artist = Clean-Text $media.AlbumArtist }
        if (-not $title -and -not $artist) {
          Send-Event @{ ok = $true; found = $false }
        } else {
          $timeline = $session.GetTimelineProperties()
          $now = [DateTimeOffset]::UtcNow
          $startMs = $timeline.StartTime.TotalMilliseconds
          $endMs = $timeline.EndTime.TotalMilliseconds
          $durationMs = [math]::Max(0, $endMs - $startMs)
          $positionMs = $timeline.Position.TotalMilliseconds - $startMs
          if ($status -eq 'playing' -and $durationMs -gt 0) {
            # Windows only refreshes the timeline now and then; add the time
            # that has passed since LastUpdatedTime while the song plays.
            $ageMs = ($now - $timeline.LastUpdatedTime).TotalMilliseconds
            if ($ageMs -gt 0) { $positionMs += $ageMs }
          }
          if ($positionMs -lt 0) { $positionMs = 0 }
          if ($durationMs -gt 0 -and $positionMs -gt $durationMs) { $positionMs = $durationMs }
          Send-Event @{
            ok = $true
            found = $true
            title = $title
            artist = $artist
            album = Clean-Text $media.AlbumTitle
            status = $status
            positionMs = [math]::Round($positionMs)
            durationMs = [math]::Round($durationMs)
            sampledAt = $now.ToUnixTimeMilliseconds()
          }
        }
      }
    }
  } catch {
    Send-Event @{ ok = $false; error = $_.Exception.Message }
  }
  Start-Sleep -Milliseconds $pollMs
}
`;

export function smtcHelperScript(pollMs: number = SMTC_POLL_MS, parentPid: number = process.pid): string {
  return HELPER_SCRIPT
    .replace(POLL_SENTINEL, String(Math.max(50, Math.round(pollMs))))
    .replace(PARENT_SENTINEL, String(Math.max(0, Math.round(parentPid))));
}

export type SmtcSeekResult = { ok: true } | { ok: false; error: string };

/**
 * Read the single JSON line printed by the one-shot seek helper. Returns null
 * for anything that is not a seek result.
 */
export function parseSmtcSeekLine(line: string): SmtcSeekResult | null {
  let raw: unknown;
  try {
    raw = JSON.parse(line);
  } catch {
    return null;
  }
  if (!isRecord(raw)) return null;

  if (raw.ok === true && raw.sought === true) return { ok: true };
  if (raw.ok === true && raw.sought === false) {
    return { ok: false, error: 'Spotify could not move to that point in the song.' };
  }
  if (raw.ok === false) {
    return { ok: false, error: text(raw.error) || 'Could not seek in Spotify.' };
  }
  return null;
}

/**
 * One-shot PowerShell helper that asks Spotify's Windows media session to jump
 * to a playback position. SMTC takes the target in 100 ns ticks measured from
 * the start of the session timeline, so the script adds the requested
 * millisecond offset to the timeline's StartTime.
 */
const SEEK_SCRIPT = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)

function Send-SeekResult($value) {
  [Console]::Out.WriteLine(($value | ConvertTo-Json -Compress -Depth 4))
  [Console]::Out.Flush()
}

try {
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  $null = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
  $asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' } | Select-Object -First 1)

  function Await-Result($operation, $resultType) {
    $task = $asTask.MakeGenericMethod($resultType).Invoke($null, @($operation))
    $task.Wait(-1) | Out-Null
    return $task.Result
  }

  $managerType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]
  $manager = Await-Result ($managerType::RequestAsync()) $managerType
  $session = $null
  foreach ($candidate in $manager.GetSessions()) {
    $appId = [string]$candidate.SourceAppUserModelId
    if ($appId -and $appId.ToLowerInvariant().Contains('spotify')) { $session = $candidate; break }
  }
  if ($null -eq $session) {
    Send-SeekResult @{ ok = $false; error = 'Spotify is not open in the desktop app.' }
    exit 0
  }

  $playback = $session.GetPlaybackInfo()
  if (-not $playback.Controls.IsPlaybackPositionEnabled) {
    Send-SeekResult @{ ok = $false; error = 'Spotify cannot change the position of this track right now.' }
    exit 0
  }

  $timeline = $session.GetTimelineProperties()
  $durationMs = [math]::Max(0, $timeline.EndTime.TotalMilliseconds - $timeline.StartTime.TotalMilliseconds)
  $requestMs = ${SEEK_SENTINEL}
  if ($requestMs -lt 0) { $requestMs = 0 }
  if ($durationMs -gt 0 -and $requestMs -gt $durationMs) { $requestMs = $durationMs }
  $targetTicks = [int64]$timeline.StartTime.Ticks + [int64][math]::Round($requestMs * 10000)
  $sought = Await-Result ($session.TryChangePlaybackPositionAsync($targetTicks)) ([System.Boolean])
  if ($sought) {
    Send-SeekResult @{ ok = $true; sought = $true }
  } else {
    Send-SeekResult @{ ok = $true; sought = $false }
  }
} catch {
  Send-SeekResult @{ ok = $false; error = $_.Exception.Message }
}
`;

export function smtcSeekScript(positionMs: number): string {
  const safeMs = Number.isFinite(positionMs) ? Math.max(0, Math.round(positionMs)) : 0;
  return SEEK_SCRIPT.replace(SEEK_SENTINEL, String(safeMs));
}

/**
 * One-shot fallback for play/pause, next and previous when the native media
 * helper is not available (for example when running the service from source).
 */
const ACTION_SCRIPT = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)

function Send-ActionResult($value) {
  [Console]::Out.WriteLine(($value | ConvertTo-Json -Compress -Depth 4))
  [Console]::Out.Flush()
}

try {
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  $null = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
  $asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' } | Select-Object -First 1)

  function Await-Result($operation, $resultType) {
    $task = $asTask.MakeGenericMethod($resultType).Invoke($null, @($operation))
    $task.Wait(-1) | Out-Null
    return $task.Result
  }

  $managerType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]
  $manager = Await-Result ($managerType::RequestAsync()) $managerType
  $session = $null
  foreach ($candidate in $manager.GetSessions()) {
    $appId = [string]$candidate.SourceAppUserModelId
    if ($appId -and $appId.ToLowerInvariant().Contains('spotify')) { $session = $candidate; break }
  }
  if ($null -eq $session) {
    Send-ActionResult @{ ok = $false; error = 'Spotify is not open in the desktop app.' }
    exit 0
  }

  $action = '__ACTION__'
  $done = $false
  if ($action -eq 'playPause') {
    $done = Await-Result ($session.TryTogglePlayPauseAsync()) ([System.Boolean])
  } elseif ($action -eq 'next') {
    $done = Await-Result ($session.TrySkipNextAsync()) ([System.Boolean])
  } elseif ($action -eq 'previous') {
    $done = Await-Result ($session.TrySkipPreviousAsync()) ([System.Boolean])
  }
  if ($done) {
    Send-ActionResult @{ ok = $true; done = $true }
  } else {
    Send-ActionResult @{ ok = $true; done = $false }
  }
} catch {
  Send-ActionResult @{ ok = $false; error = $_.Exception.Message }
}
`;

export function smtcActionScript(action: string): string {
  const safe = action === 'next' || action === 'previous' ? action : 'playPause';
  return ACTION_SCRIPT.replace('__ACTION__', safe);
}

export function parseSmtcActionLine(line: string): SmtcSeekResult | null {
  let raw: unknown;
  try {
    raw = JSON.parse(line);
  } catch {
    return null;
  }
  if (!isRecord(raw)) return null;
  if (raw.ok === true && raw.done === true) return { ok: true };
  if (raw.ok === true && raw.done === false) {
    return { ok: false, error: 'Spotify did not accept that playback command.' };
  }
  if (raw.ok === false) {
    return { ok: false, error: text(raw.error) || 'Could not control Spotify.' };
  }
  return null;
}
