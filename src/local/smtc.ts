import { clampPosition } from '../nowPlaying.ts';
import type { PlayerUpdate, Track } from '../types.ts';

/** How often the PowerShell helper reads the Windows media session. */
export const SMTC_POLL_MS = 250;

/** Sentinels replaced with real values when the helper script is built. */
const POLL_SENTINEL = '__POLL_MS__';
const PARENT_SENTINEL = '__PARENT_PID__';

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
 * Turn one JSON line from the PowerShell helper into an event the player can
 * use. Returns null for anything that is not a helper line.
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

  return {
    kind: 'sample',
    sample: {
      found: true,
      state,
      title,
      artist,
      album: text(raw.album),
      positionMs,
      durationMs,
      sampledAt,
    },
  };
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
    isLocal: false,
  };

  return {
    kind: 'track',
    snapshot: {
      track,
      isPlaying: sample.state === 'playing',
      progressMs: clampPosition(sample.positionMs, sample.durationMs),
      measuredAt,
    },
  };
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
