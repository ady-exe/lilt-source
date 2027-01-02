/* Lilt dashboard — polls the local server and draws the page. */
(function () {
  'use strict';

  var POLL_MS = 400;

  function byId(id) {
    return document.getElementById(id);
  }

  var el = {
    now: byId('now'),
    eyebrow: byId('now-eyebrow-text'),
    badge: byId('now-badge'),
    artWrap: byId('now-art-wrap'),
    art: byId('now-art'),
    title: byId('now-title'),
    artist: byId('now-artist'),
    lyric: byId('now-lyric'),
    transport: byId('transport'),
    controlPrevious: byId('control-previous'),
    controlPlayPause: byId('control-playpause'),
    controlNext: byId('control-next'),
    progress: byId('now-progress'),
    seek: byId('seek'),
    seekSlider: byId('seek-slider'),
    seekCaption: byId('seek-caption'),
    progressFill: byId('progress-fill'),
    timePos: byId('time-pos'),
    timeDur: byId('time-dur'),
    lyricsDetail: byId('lyrics-detail'),
    presenceNote: byId('presence-note'),
    updatePill: byId('update-pill'),
    updatePillLabel: byId('update-pill-label'),
    updatePillState: byId('update-pill-state'),
    pillSpotify: byId('pill-spotify'),
    pillSpotifyState: byId('pill-spotify-state'),
    pillDiscord: byId('pill-discord'),
    pillDiscordState: byId('pill-discord-state'),
    toast: byId('toast'),
    version: byId('version'),
    // Connections (Settings)
    connectionsForm: byId('connections-form'),
    connectionsSaved: byId('connections-saved'),
    setupCard: byId('setup-card'),
    discordId: byId('discord-id'),
    testPresence: byId('test-presence'),
    reconnectDiscord: byId('reconnect-discord'),
    reconnectSpotify: byId('reconnect-spotify'),
    spotifyNote: byId('spotify-note'),
    // Settings: desktop, updates, help
    prefAutoUpdate: byId('pref-auto-update'),
    prefOpenOnPlay: byId('pref-open-on-play'),
    prefMiniPlayer: byId('pref-mini-player'),
    prefNotifyTrack: byId('pref-notify-track'),
    shortcutSelects: document.querySelectorAll('select[data-shortcut]'),
    startupToggle: byId('startup-toggle'),
    startupNote: byId('startup-note'),
    startupLabel: byId('startup-label'),
    linuxDesktopNote: byId('linux-desktop-note'),
    openOnPlayRow: byId('open-on-play-row'),
    miniPlayerRow: byId('mini-player-row'),
    notifyTrackRow: byId('notify-track-row'),
    shortcutSection: byId('shortcut-section'),
    shortcutList: byId('shortcut-list'),
    presenceToggle: byId('presence-toggle'),
    presenceSettingNote: byId('presence-setting-note'),
    quitLilt: byId('quit-lilt'),
    openBrowserLink: byId('open-browser-link'),
    updateSummary: byId('update-summary'),
    updateCard: byId('update-card'),
    updateTitle: byId('update-title'),
    updateDetail: byId('update-detail'),
    updateProgress: byId('update-progress'),
    updateProgressFill: byId('update-progress-fill'),
    updateCheck: byId('update-check'),
    updateDownload: byId('update-download'),
    updateInstall: byId('update-install'),
    updateReleaseLink: byId('update-release-link'),
    helpNote: byId('help-note'),
    copyDiagnostics: byId('copy-diagnostics'),
    copyDiagnosticsSettings: byId('copy-diagnostics-settings'),
    replayTour: byId('replay-tour'),
    // First-run tour
    tour: byId('tour'),
    tourCard: byId('tour-card'),
    tourSpotlight: byId('tour-spotlight'),
    tourKicker: byId('tour-kicker'),
    tourTitle: byId('tour-title'),
    tourText: byId('tour-text'),
    tourDots: byId('tour-dots'),
    tourBack: byId('tour-back'),
    tourNext: byId('tour-next'),
    tourSkip: byId('tour-skip'),
    settingsDataDir: byId('settings-data-dir'),
    settingsBackupDir: byId('settings-backup-dir'),
    aboutVersion: byId('about-version'),
    backupDir: byId('backup-dir'),
    // Preferences
    preferencesForm: byId('preferences-form'),
    preferencesSaved: byId('preferences-saved'),
    prefPaused: byId('pref-paused'),
    prefButton: byId('pref-button'),
    prefLinks: byId('pref-links'),
    prefInstrumental: byId('pref-instrumental'),
    prefDelay: byId('pref-delay'),
    cardLayoutInputs: document.querySelectorAll('input[name="pref-card-layout"]'),
    statusDisplayInputs: document.querySelectorAll('input[name="pref-status-display"]'),
    accentInputs: document.querySelectorAll('input[name="pref-accent"]'),
    densityInputs: document.querySelectorAll('input[name="pref-density"]'),
    prefArtAnim: byId('pref-art-anim'),
    prefReducedMotion: byId('pref-reduced-motion'),
    statusExamples: {
      song: byId('status-example-song'),
      lyric: byId('status-example-lyric'),
      app: byId('status-example-app'),
    },
    // Discord preview
    preview: byId('discord-preview'),
    previewTag: byId('preview-tag'),
    previewNote: byId('preview-note'),
    memberAvatar: byId('member-avatar'),
    memberAvatarImg: byId('member-avatar-img'),
    memberStatus: byId('member-status'),
    miniArt: byId('mini-art'),
    miniArtImg: byId('mini-art-img'),
    miniDetails: byId('mini-details'),
    miniState: byId('mini-state'),
    miniProgress: byId('mini-progress'),
    miniButtons: byId('mini-buttons'),
    // Statistics
    prefStatistics: byId('pref-statistics'),
    statsNote: byId('stats-note'),
    statsGrid: byId('stats-grid'),
    statTime: byId('stat-time'),
    statPlays: byId('stat-plays'),
    statArtists: byId('stat-artists'),
    statTracks: byId('stat-tracks'),
    statsSince: byId('stats-since'),
    statsEmpty: byId('stats-empty'),
    statsCols: byId('stats-cols'),
    statsArtistsList: byId('stats-artists-list'),
    statsTracksList: byId('stats-tracks-list'),
    statsWeekWrap: byId('stats-week-wrap'),
    statsWeek: byId('stats-week'),
    statsHistoryWrap: byId('stats-history-wrap'),
    statsHistory: byId('stats-history'),
    // Diagnostics and local data
    diagChecks: byId('diag-checks'),
    diagLog: byId('diag-log'),
    diagCount: byId('diag-count'),
    diagRecent: byId('diag-recent'),
    dataDir: byId('data-dir'),
    logPath: byId('log-path'),
    statsPath: byId('stats-path'),
    resetStatistics: byId('reset-statistics'),
    clearLogs: byId('clear-logs'),
    resetEverything: byId('reset-everything'),
    resetHint: byId('reset-hint'),
    // Tabs
    tabs: document.querySelectorAll('.tab'),
    tabPanels: document.querySelectorAll('.tab-panel'),
    tabGlider: byId('tab-glider'),
  };

  var state = null;
  var stateReceivedAt = 0;
  var sequenceCounter = 0;
  var lastAppliedSequence = 0;
  var pollInFlight = false;

  var connectionsDirty = false;
  var preferencesDirty = false;
  var updateBusy = '';
  var startupBusy = false;
  var playbackBusy = false;
  var quitArmed = false;
  var quitArmTimer = 0;
  var firstStateHandled = false;
  var updateToastShown = '';
  var copiedTimer = 0;
  var shortcutsBusy = false;
  var SHORTCUT_KEYS = [
    'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M',
    'N', 'O', 'P', 'Q', 'R', 'S', 'T', 'U', 'V', 'W', 'X', 'Y', 'Z',
    '0', '1', '2', '3', '4', '5', '6', '7', '8', '9',
    'Space', 'Left', 'Right', 'Up', 'Down',
    'F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F8', 'F9', 'F10', 'F11', 'F12',
  ];
  var TOUR_KEY = 'lilt.tour.v1';
  var tourActive = false;
  var tourIndex = 0;
  var tourStartTab = 'now';
  var tourTimer = 0;
  var tourFrame = 0;

  // Keys for the large sections so they are only rebuilt when their content changes.
  var statsKey = '';
  var diagKey = '';
  var statsToggleBusy = false;
  var resetHintIdle = '';
  var resetTimers = {};

  // What is currently on screen, so we only touch the DOM when something changes.
  var shown = {
    mode: '',
    badge: '',
    title: '',
    artist: '',
    lyric: '',
    detail: '',
    note: '',
    noteTone: '',
    eyebrow: '',
  };
  var artUrl = '';
  var artToken = 0;
  var lastProgressText = '';
  var lastProgressWidth = '';

  // Scrubbing: while the slider is dragged or a seek request is in flight the
  // progress bar previews the requested position instead of the last sample.
  var seek = {
    trackId: '',
    dragging: false,
    dragSeconds: 0,
    pending: null,
    queuedMs: null,
    requestId: 0,
  };

  // ---------------------------------------------------------------------------
  // Small helpers
  // ---------------------------------------------------------------------------

  function formatTime(ms) {
    var totalSeconds = Math.max(0, Math.floor(ms / 1000));
    var minutes = Math.floor(totalSeconds / 60);
    var seconds = totalSeconds % 60;
    return minutes + ':' + (seconds < 10 ? '0' : '') + seconds;
  }

  function setText(node, key, value) {
    var text = value == null ? '' : String(value);
    if (shown[key] === text) return;
    shown[key] = text;
    node.textContent = text;
  }

  function setMode(mode) {
    if (shown.mode === mode) return;
    shown.mode = mode;
    el.now.dataset.mode = mode;
  }

  var toastTimer = 0;
  function showToast(message, tone) {
    window.clearTimeout(toastTimer);
    el.toast.textContent = message;
    el.toast.dataset.tone = tone || '';
    el.toast.classList.add('show');
    toastTimer = window.setTimeout(function () {
      el.toast.classList.remove('show');
    }, tone === 'error' ? 4800 : 3000);
  }

  var savedTimers = {};
  function flashSaved(node) {
    var id = node.id;
    window.clearTimeout(savedTimers[id]);
    node.classList.add('show');
    savedTimers[id] = window.setTimeout(function () {
      node.classList.remove('show');
    }, 1800);
  }

  function markInvalid(input) {
    input.classList.add('is-invalid');
    input.setAttribute('aria-invalid', 'true');
  }

  function clearInvalid(input) {
    input.classList.remove('is-invalid');
    input.removeAttribute('aria-invalid');
  }

  function markInvalidFor(message) {
    var lower = String(message).toLowerCase();
    if (lower.indexOf('discord') !== -1) {
      clearInvalid(el.discordId);
      markInvalid(el.discordId);
      el.discordId.focus();
    } else if (lower.indexOf('delay') !== -1) {
      markInvalid(el.prefDelay);
      el.prefDelay.focus();
    } else if (lower.indexOf('instrumental') !== -1) {
      markInvalid(el.prefInstrumental);
      el.prefInstrumental.focus();
    }
  }

  // ---------------------------------------------------------------------------
  // Talking to the local server
  // ---------------------------------------------------------------------------

  function request(path, options) {
    var seq = ++sequenceCounter;
    return fetch(path, options).then(function (response) {
      return response
        .json()
        .catch(function () {
          return {};
        })
        .then(function (body) {
          if (!response.ok) {
            var error = new Error((body && body.error) || 'Lilt did not answer as expected.');
            error.sequence = seq;
            throw error;
          }
          return { data: body, sequence: seq };
        });
    });
  }

  function getState() {
    return request('/api/state', { cache: 'no-store' });
  }

  function post(path, body) {
    var options = { method: 'POST', headers: { Accept: 'application/json' } };
    if (body !== undefined) {
      options.headers['Content-Type'] = 'application/json';
      options.body = JSON.stringify(body);
    }
    return request(path, options);
  }

  function receive(result) {
    if (!result || result.sequence < lastAppliedSequence) return;
    lastAppliedSequence = result.sequence;
    state = result.data;
    stateReceivedAt = performance.now();
    handleFirstState();
    render();
  }

  // On a first launch with no Discord Application ID yet, open Settings so the
  // three setup steps are the first thing the listener sees. Deep links and
  // the remembered tab keep working as before.
  function handleFirstState() {
    if (firstStateHandled || !state) return;
    firstStateHandled = true;
    var hasHash = false;
    try {
      hasHash = location.hash.length > 1;
    } catch (error) {
      hasHash = false;
    }
    if (!hasHash && !state.config.discordClientId) {
      selectTab('settings', { scroll: false, updateHash: false });
    }
    window.setTimeout(function () {
      maybeStartTour();
    }, 650);
  }

  // A successful seek returns fresh state from the server. Apply it even if a
  // slower poll that started earlier happened to land in the meantime.
  function applyServerState(result) {
    if (!result) return;
    if (result.sequence > lastAppliedSequence) lastAppliedSequence = result.sequence;
    state = result.data;
    stateReceivedAt = performance.now();
    render();
  }

  function poll() {
    if (pollInFlight || document.hidden) return;
    pollInFlight = true;
    getState()
      .then(function (result) {
        pollInFlight = false;
        receive(result);
      })
      .catch(function () {
        pollInFlight = false;
      });
  }

  // ---------------------------------------------------------------------------
  // Rendering: pills, notes, forms
  // ---------------------------------------------------------------------------

  function renderPills() {
    var spotify = state.spotify;
    var spotifyTone = 'idle';
    var spotifyText = 'Open Spotify';
    var spotifyTitle = 'Open the Spotify desktop app on this PC and play a song.';

    if (spotify.error) {
      spotifyTone = 'bad';
      spotifyText = 'Problem';
      spotifyTitle = spotify.error;
    } else if (spotify.detected) {
      spotifyTone = 'ok';
      spotifyText = 'Listening';
      spotifyTitle = 'Spotify desktop playback is live.';
    }
    el.pillSpotify.dataset.tone = spotifyTone;
    el.pillSpotifyState.textContent = spotifyText;
    el.pillSpotify.title = spotifyTitle;

    var discord = state.discord;
    var discordTone = 'idle';
    var discordText = 'Not set up';
    var discordTitle = 'Add your Discord Application ID to go live.';

    if (discord.configured) {
      if (discord.connected) {
        discordTone = 'ok';
        discordText = 'Connected';
        discordTitle = discord.user ? 'Connected to Discord as ' + discord.user : 'Connected to Discord.';
      } else if (discord.error) {
        var missing = discord.error.toLowerCase().indexOf('not found') !== -1;
        discordTone = missing ? 'warn' : 'bad';
        discordText = missing ? 'Open Discord' : 'Problem';
        discordTitle = discord.error;
      } else {
        discordTone = 'warn';
        discordText = 'Connecting';
        discordTitle = 'Looking for the Discord desktop app…';
      }
    }
    el.pillDiscord.dataset.tone = discordTone;
    el.pillDiscordState.textContent = discordText;
    el.pillDiscord.title = discordTitle;
  }

  function renderSpotifyNote() {
    var spotify = state.spotify;
    var tone = '';
    var text = '';

    if (spotify.error) {
      tone = 'bad';
      text = spotify.error;
    } else if (spotify.detected) {
      tone = 'ok';
      text = 'Spotify desktop is playing. Keep the Spotify app open on this PC and its current lyric will show up here.';
    } else {
      text = 'Open the Spotify desktop app on this PC and play a song. No Spotify login or Premium needed — Lilt only reads what the app plays on this PC.';
    }

    if (el.spotifyNote.textContent !== text) el.spotifyNote.textContent = text;
    el.spotifyNote.dataset.tone = tone;

    el.testPresence.disabled = !state.discord.configured;
    el.reconnectDiscord.disabled = !state.discord.configured;
  }

  function renderConnections() {
    var config = state.config;
    if (!connectionsDirty && el.discordId.value !== config.discordClientId) {
      el.discordId.value = config.discordClientId;
    }
  }

  function selectedStatusDisplay() {
    for (var i = 0; i < el.statusDisplayInputs.length; i++) {
      if (el.statusDisplayInputs[i].checked) return el.statusDisplayInputs[i].value;
    }
    return 'lyric';
  }

  function selectedCardLayout() {
    for (var i = 0; i < el.cardLayoutInputs.length; i++) {
      if (el.cardLayoutInputs[i].checked) return el.cardLayoutInputs[i].value;
    }
    return 'lyric';
  }

  function selectedRadioValue(inputs, fallback) {
    for (var i = 0; i < inputs.length; i++) {
      if (inputs[i].checked) return inputs[i].value;
    }
    return fallback;
  }

  function applyAppearance(appearance) {
    var root = document.documentElement;
    root.dataset.accent = appearance.accent || 'coral';
    root.dataset.density = appearance.density || 'comfortable';
    root.dataset.artAnim = appearance.animateArtwork ? 'true' : 'false';
    root.dataset.reducedMotion = appearance.reducedMotion ? 'true' : 'false';
  }

  function appearanceFromControls() {
    return {
      accent: selectedRadioValue(el.accentInputs, 'coral'),
      density: selectedRadioValue(el.densityInputs, 'comfortable'),
      animateArtwork: Boolean(el.prefArtAnim.checked),
      reducedMotion: Boolean(el.prefReducedMotion.checked),
    };
  }

  function renderPreferences() {
    if (preferencesDirty) return;
    var config = state.config;
    el.prefPaused.checked = Boolean(config.showWhenPaused);
    el.prefButton.checked = Boolean(config.listenButton);
    el.prefLinks.checked = Boolean(config.links);
    if (document.activeElement !== el.prefInstrumental) el.prefInstrumental.value = config.instrumentalText;
    if (document.activeElement !== el.prefDelay) el.prefDelay.value = String(config.lyricDelayMs);
    var wantedLayout = config.cardLayout || 'lyric';
    for (var i = 0; i < el.cardLayoutInputs.length; i++) {
      el.cardLayoutInputs[i].checked = el.cardLayoutInputs[i].value === wantedLayout;
    }
    var wantedDisplay = config.statusDisplay || 'lyric';
    for (var i = 0; i < el.statusDisplayInputs.length; i++) {
      el.statusDisplayInputs[i].checked = el.statusDisplayInputs[i].value === wantedDisplay;
    }
    var wantedAccent = config.accent || 'coral';
    for (var a = 0; a < el.accentInputs.length; a++) {
      el.accentInputs[a].checked = el.accentInputs[a].value === wantedAccent;
    }
    var wantedDensity = config.density || 'comfortable';
    for (var d = 0; d < el.densityInputs.length; d++) {
      el.densityInputs[d].checked = el.densityInputs[d].value === wantedDensity;
    }
    el.prefArtAnim.checked = config.animateArtwork !== false;
    el.prefReducedMotion.checked = Boolean(config.reducedMotion);
    applyAppearance(appearanceFromControls());
  }

  function compareVersions(a, b) {
    var left = String(a || '').replace(/^v/i, '').split('.');
    var right = String(b || '').replace(/^v/i, '').split('.');
    for (var i = 0; i < 3; i++) {
      var x = Number(left[i]) || 0;
      var y = Number(right[i]) || 0;
      if (x !== y) return x < y ? -1 : 1;
    }
    return 0;
  }

  function renderUpdate() {
    var update = state.update || {};
    var status = update.status || 'idle';
    var current = update.currentVersion || state.version || '';
    var latest = update.latestVersion || '';
    var progress = Number(update.progress) || 0;
    var manualOnly = Boolean(update.manualOnly);
    var showPill = status === 'available' || status === 'downloading' || status === 'ready' || status === 'installing';
    var pillText = '';
    var pillLabel = 'Update';
    var pillTone = 'ok';
    if (status === 'downloading') {
      pillText = progress + '%';
      pillTone = 'warn';
    } else if (status === 'ready' || status === 'installing') {
      pillText = 'Restart to install';
      pillLabel = 'Lilt ' + latest;
    } else if (status === 'available') {
      pillText = 'v' + latest + ' available';
    }
    el.updatePill.hidden = !showPill;
    el.updatePill.dataset.tone = pillTone;
    el.updatePillLabel.textContent = pillLabel;
    el.updatePillState.textContent = pillText;
    el.updatePill.title = latest ? 'Lilt ' + latest + ' is available. Open Settings to update.' : 'Open Settings to update.';

    el.prefAutoUpdate.checked = Boolean(state.config.autoUpdateCheck);

    var title = 'Lilt ' + current;
    var detail = 'Ready to check for GitHub releases.';
    if (status === 'checking') {
      title = 'Checking for updates…';
      detail = 'Talking to GitHub.';
    } else if (status === 'up-to-date') {
      title = 'Lilt ' + current + ' is up to date';
      detail = 'You have the newest version.';
    } else if (status === 'available') {
      title = 'Lilt ' + latest + ' is available';
      detail = update.error
        ? update.error
        : manualOnly
          ? 'Download the latest package from the release page. Your settings and statistics are kept.'
          : 'Download and install without losing your settings or statistics.';
    } else if (status === 'downloading') {
      title = 'Downloading Lilt ' + latest + '…';
      detail = progress + '% downloaded. The file is verified before it is installed.';
    } else if (status === 'ready') {
      title = 'Lilt ' + latest + ' is ready';
      detail = update.error ? update.error : 'Downloaded and verified. Lilt will restart on the new version.';
    } else if (status === 'installing') {
      title = 'Updating to Lilt ' + latest + '…';
      detail = 'Lilt is closing, swapping the executable and reopening.';
    } else if (status === 'error') {
      title = latest ? 'Update for Lilt ' + latest : 'Update check failed';
      detail = update.error || 'Could not check for updates.';
    }
    if (el.updateTitle.textContent !== title) el.updateTitle.textContent = title;
    if (el.updateDetail.textContent !== detail) el.updateDetail.textContent = detail;
    el.updateCard.dataset.status = status;
    el.updateDetail.dataset.tone = status === 'error' ? 'bad' : status === 'ready' ? 'ok' : '';

    var downloading = status === 'downloading';
    var working = updateBusy !== '' || downloading || status === 'checking' || status === 'installing';
    el.updateProgress.hidden = !downloading;
    el.updateProgressFill.style.width = Math.max(0, Math.min(100, progress)) + '%';
    el.updateProgress.setAttribute('aria-valuenow', String(Math.round(progress)));

    el.updateCheck.hidden = status === 'available' || status === 'downloading' || status === 'ready' || status === 'installing';
    el.updateCheck.disabled = working;
    el.updateCheck.textContent = updateBusy === 'check' || status === 'checking' ? 'Checking…' : status === 'error' ? 'Try again' : 'Check for updates';

    el.updateDownload.hidden = status !== 'available' || manualOnly;
    el.updateDownload.disabled = updateBusy !== '';
    el.updateDownload.textContent = updateBusy === 'download' ? 'Downloading…' : 'Download update';

    el.updateInstall.hidden = status !== 'ready';
    el.updateInstall.disabled = updateBusy !== '';
    el.updateInstall.textContent = updateBusy === 'install' ? 'Starting…' : 'Restart & update';

    var hasRelease = Boolean(update.releaseUrl && latest && compareVersions(latest, current) > 0);
    el.updateReleaseLink.hidden = !hasRelease;
    if (hasRelease) el.updateReleaseLink.href = update.releaseUrl;
    el.updateReleaseLink.textContent = hasRelease && manualOnly ? 'Download from GitHub' : 'Release notes';

    if (showPill && latest && updateToastShown !== latest) {
      updateToastShown = latest;
      showToast('Lilt ' + latest + ' is available. Open Settings to update.', 'ok');
    }
  }

  function renderSettings() {
    var config = state.config;
    var startup = state.startup || { available: false, enabled: false };
    var linux = state.platform === 'linux';
    el.setupCard.hidden = Boolean(config.discordClientId);

    el.startupLabel.textContent = linux ? 'Start with Linux' : 'Start with Windows';
    el.startupToggle.disabled = !startup.available || startupBusy;
    el.startupToggle.textContent = !startup.available ? 'Unavailable' : startupBusy ? 'Saving…' : startup.enabled ? 'On' : 'Off';
    el.startupToggle.setAttribute('aria-checked', startup.enabled ? 'true' : 'false');
    el.startupToggle.dataset.on = startup.enabled ? 'true' : 'false';
    el.startupNote.textContent = startup.available
      ? linux
        ? startup.enabled
          ? 'Starts in the background when you sign in.'
          : 'Start in the background when you sign in.'
        : startup.enabled
          ? 'Starts hidden in the tray when you sign in.'
          : 'Open hidden in the tray when you sign in.'
      : linux
        ? 'Available in the installed Linux package.'
        : 'Available in the Lilt desktop app.';
    if (el.linuxDesktopNote) el.linuxDesktopNote.hidden = !linux;
    if (el.openOnPlayRow) el.openOnPlayRow.hidden = linux;
    if (el.miniPlayerRow) el.miniPlayerRow.hidden = linux;
    if (el.notifyTrackRow) el.notifyTrackRow.hidden = linux;
    if (el.shortcutSection) el.shortcutSection.hidden = linux;
    if (el.shortcutList) el.shortcutList.hidden = linux;

    if (document.activeElement !== el.prefOpenOnPlay) el.prefOpenOnPlay.checked = Boolean(config.openOnPlay);
    if (document.activeElement !== el.prefMiniPlayer) el.prefMiniPlayer.checked = Boolean(config.miniPlayer);
    if (document.activeElement !== el.prefNotifyTrack) el.prefNotifyTrack.checked = Boolean(config.notifyTrackChange);

    var shortcuts = config.shortcuts || {};
    for (var s = 0; s < el.shortcutSelects.length; s++) {
      var select = el.shortcutSelects[s];
      var action = select.dataset.shortcut;
      var wanted = shortcuts[action] || '';
      if (select.value !== wanted) select.value = wanted;
      select.disabled = shortcutsBusy;
    }

    var paused = Boolean(state.presence && state.presence.paused);
    el.presenceToggle.textContent = paused ? 'Resume' : 'Pause';
    el.presenceToggle.dataset.on = paused ? 'false' : 'true';
    el.presenceSettingNote.textContent = paused ? 'Discord presence is paused.' : 'Pause Discord presence without closing Lilt.';

    el.reconnectDiscord.disabled = !state.discord.configured;
    el.openBrowserLink.href = (state.dashboardUrl || '') + '/';

    var dir = state.dataDir || '';
    var backups = state.backupDir || '';
    if (el.settingsDataDir.textContent !== dir) el.settingsDataDir.textContent = dir;
    if (el.settingsBackupDir.textContent !== backups) el.settingsBackupDir.textContent = backups;
    el.settingsDataDir.title = dir;
    el.settingsBackupDir.title = backups;
    el.aboutVersion.textContent = state.version || '';

    var help = 'Connections look good.';
    if (!config.discordClientId) {
      help = 'Add your Discord Application ID under Connections to go live.';
    } else if (state.discord.connected) {
      if (state.spotify.error) {
        help = state.spotify.error + ' Try Reconnect Spotify.';
      } else if (!state.spotify.detected) {
        help = 'Open the Spotify desktop app and play a song.';
      } else if (state.spotify.detected && !state.statistics.available) {
        help = 'Statistics are unavailable: ' + (state.statistics.error || 'check the data folder.');
      } else if (state.presence && state.presence.paused) {
        help = 'Discord presence is paused. Choose Resume when you want it back.';
      } else {
        help = state.nowPlaying ? 'Everything looks good. Your lyric is live on Discord.' : 'Everything looks good. Start a song in Spotify to go live.';
      }
    } else if (state.discord.error) {
      var missing = state.discord.error.toLowerCase().indexOf('not found') !== -1;
      help = missing
        ? 'Open the Discord desktop app, then choose Reconnect Discord.'
        : state.discord.error + ' Check the Application ID, then choose Reconnect Discord.';
    } else {
      help = 'Connecting to Discord…';
    }
    el.helpNote.textContent = help;
    el.helpNote.dataset.tone = config.discordClientId && state.discord.connected && !state.spotify.error ? 'ok' : '';
  }

  // ---------------------------------------------------------------------------
  // Rendering: Discord status preview
  // ---------------------------------------------------------------------------

  var LAYOUT_NOTE = {
    lyric: 'Lyric first: the lyric stays on top, with the song below.',
    song: 'Song first: the song stays on top, with the lyric below.',
  };

  var STATUS_TEXT_NOTE = {
    song: 'Member lists show “Listening to Song — Artist”.',
    lyric: 'Member lists show the lyric.',
    app: 'Member lists show the app name (“Listening to Lilt”).',
  };

  function previewNote(layout, statusDisplay) {
    return (
      (LAYOUT_NOTE[layout] || '') +
      ' Discord shows as much of each line as fits. ' +
      (STATUS_TEXT_NOTE[statusDisplay] || '')
    );
  }

  var previewArtUrl = '';
  var previewArtToken = 0;

  function clearPreviewArt() {
    if (previewArtUrl === '' && el.miniArt.dataset.hasArt !== 'true' && el.memberAvatar.dataset.hasArt !== 'true') return;
    previewArtUrl = '';
    previewArtToken++;
    el.miniArt.dataset.hasArt = 'false';
    el.memberAvatar.dataset.hasArt = 'false';
    el.miniArtImg.hidden = true;
    el.memberAvatarImg.hidden = true;
    el.miniArtImg.removeAttribute('src');
    el.memberAvatarImg.removeAttribute('src');
  }

  function showPreviewArt(url) {
    if (!url || url.indexOf('https://') !== 0) {
      clearPreviewArt();
      return;
    }
    if (previewArtUrl === url) return;
    previewArtUrl = url;
    var token = ++previewArtToken;
    var loader = new Image();
    loader.onload = function () {
      if (token !== previewArtToken) return;
      el.miniArtImg.src = url;
      el.miniArtImg.hidden = false;
      el.miniArt.dataset.hasArt = 'true';
      el.memberAvatarImg.src = url;
      el.memberAvatarImg.hidden = false;
      el.memberAvatar.dataset.hasArt = 'true';
    };
    loader.onerror = function () {
      if (token !== previewArtToken) return;
      if (previewArtUrl === url) previewArtUrl = '';
      el.miniArt.dataset.hasArt = 'false';
      el.memberAvatar.dataset.hasArt = 'false';
      el.miniArtImg.hidden = true;
      el.memberAvatarImg.hidden = true;
      el.miniArtImg.removeAttribute('src');
      el.memberAvatarImg.removeAttribute('src');
    };
    loader.src = url;
  }

  function renderDiscordPreview() {
    if (!el.preview || !state.discordPreviews) return;
    var previews = state.discordPreviews;
    var layout = selectedCardLayout();
    var display = selectedStatusDisplay();
    el.preview.dataset.display = display;
    el.preview.dataset.layout = layout;

    var previewsForLayout = previews[layout];
    if (!previewsForLayout) return;

    for (var mode in previewsForLayout) {
      if (!Object.prototype.hasOwnProperty.call(previewsForLayout, mode)) continue;
      var modePreview = previewsForLayout[mode];
      var exampleNode = el.statusExamples[mode];
      if (exampleNode && modePreview) setText(exampleNode, 'example-' + mode, modePreview.statusLine);
    }

    var preview = previewsForLayout[display];
    if (!preview) return;

    var example = Boolean(preview.example);
    el.preview.dataset.example = example ? 'true' : 'false';
    setText(el.previewTag, 'previewTag', example ? 'Example song' : 'Current song');
    el.previewTag.title = example
      ? 'Play a song in Spotify to preview your own status here.'
      : 'Previewing what is playing in Spotify right now.';

    setText(el.memberStatus, 'memberStatus', preview.statusLine);
    setText(el.miniDetails, 'miniDetails', preview.details);
    setText(el.miniState, 'miniState', preview.state);
    setText(el.previewNote, 'previewNote', previewNote(layout, display));

    el.miniProgress.hidden = !preview.progress;
    renderPreviewButtons(preview.buttons || []);
    showPreviewArt(preview.artworkUrl);
  }

  function renderPreviewButtons(buttons) {
    var container = el.miniButtons;
    if (!container) return;
    var items = Array.isArray(buttons) ? buttons : [];
    var key = items.map(function (item) {
      return item && typeof item.label === 'string' ? item.label + '\n' + item.url : '';
    }).join('\n');
    if (container.dataset.labels === key) return;
    container.dataset.labels = key;
    container.textContent = '';
    for (var index = 0; index < items.length; index++) {
      var item = items[index];
      if (!item || typeof item.label !== 'string' || item.label === '') continue;
      var url = typeof item.url === 'string' && /^https?:\/\//.test(item.url) ? item.url : '';
      var button = document.createElement(url ? 'a' : 'div');
      button.className = 'mini-button';
      button.textContent = item.label;
      if (url) {
        button.href = url;
        button.target = '_blank';
        button.rel = 'noopener noreferrer';
        button.title = url;
      }
      container.appendChild(button);
    }
    container.hidden = container.childElementCount === 0;
  }

  // ---------------------------------------------------------------------------
  // Rendering: now playing card
  // ---------------------------------------------------------------------------

  function clearArt() {
    if (artUrl === '' && el.artWrap.dataset.hasArt !== 'true') return;
    artUrl = '';
    artToken++;
    el.artWrap.dataset.hasArt = 'false';
    el.art.hidden = true;
    el.art.removeAttribute('src');
  }

  function showArt(url) {
    if (!url || url.indexOf('https://') !== 0) {
      clearArt();
      return;
    }
    if (artUrl === url) return;
    artUrl = url;
    var token = ++artToken;
    var loader = new Image();
    loader.onload = function () {
      if (token !== artToken) return;
      el.art.src = url;
      el.art.hidden = false;
      el.artWrap.dataset.hasArt = 'true';
    };
    loader.onerror = function () {
      // Covers both a failed request and an image that was previously cached as missing.
      if (token !== artToken) return;
      if (artUrl === url) artUrl = '';
      el.artWrap.dataset.hasArt = 'false';
      el.art.hidden = true;
      el.art.removeAttribute('src');
    };
    loader.src = url;
  }

  function swapLyric(text) {
    shown.lyric = text;
    el.lyric.textContent = text;
    el.lyric.classList.remove('swap');
    // Force the browser to notice the class was removed so the animation restarts.
    void el.lyric.offsetWidth;
    el.lyric.classList.add('swap');
  }

  function renderLyricsDetail(status, detail) {
    var text = detail || '';
    if (status === 'synced' && detail) text = 'Synced lyrics · ' + detail;
    else if (status === 'loading') text = detail || 'Looking up lyrics…';
    else if (status === 'error') text = 'Lyrics lookup failed · ' + (detail || 'try again shortly');
    setText(el.lyricsDetail, 'detail', text || 'Lyrics by LRCLIB');
  }

  function renderProgressVisibility(visible) {
    el.progress.hidden = !visible;
    el.seekSlider.disabled = !visible;
  }

  function syncSeekUiState() {
    var mode = seek.dragging ? 'dragging' : seek.pending ? 'seeking' : '';
    if (el.progress.dataset.state !== mode) el.progress.dataset.state = mode;
    var caption = mode === 'dragging' ? 'Release to seek' : mode === 'seeking' ? 'Seeking…' : 'Drag to seek';
    if (el.seekCaption.textContent !== caption) el.seekCaption.textContent = caption;
    if (mode === 'seeking') el.seekSlider.setAttribute('aria-busy', 'true');
    else el.seekSlider.removeAttribute('aria-busy');
  }

  function resetSeekState() {
    seek.trackId = '';
    seek.dragging = false;
    seek.dragSeconds = 0;
    seek.pending = null;
    seek.queuedMs = null;
    lastProgressText = '';
    syncSeekUiState();
  }

  function renderNow() {
    var nowPlaying = state.nowPlaying;

    if (!nowPlaying) {
      if (seek.trackId || seek.dragging || seek.pending) resetSeekState();
      renderProgressVisibility(false);
      renderTransport(null);
      clearArt();

      if (state.absence === 'ad') {
        setMode('ad');
        setText(el.badge, 'badge', 'Ad break');
        setText(el.title, 'title', 'Advertisement');
        setText(el.artist, 'artist', 'Spotify is playing an ad.');
        if (shown.lyric !== 'Your status picks back up when the music returns.') {
          swapLyric('Your status picks back up when the music returns.');
        }
        setText(el.lyricsDetail, 'detail', 'Lyrics are paused during ads');
      } else {
        setMode('idle');
        setText(el.badge, 'badge', 'Idle');
        setText(el.title, 'title', 'Nothing playing');
        setText(el.artist, 'artist', 'Start a song in the Spotify desktop app and it will appear here.');
        if (shown.lyric !== 'Your current lyric line will show up here.') {
          swapLyric('Your current lyric line will show up here.');
        }
        setText(el.lyricsDetail, 'detail', 'Lyrics by LRCLIB');
      }
      return;
    }

    var track = nowPlaying.track;
    var lyrics = nowPlaying.lyrics;
    var mode = !nowPlaying.isPlaying
      ? 'paused'
      : lyrics.status === 'loading'
        ? 'loading'
        : 'playing';

    if (seek.trackId !== track.id) {
      seek.trackId = track.id;
      seek.dragging = false;
      seek.queuedMs = null;
      if (seek.pending && seek.pending.trackId !== track.id) seek.pending = null;
      lastProgressText = '';
      syncSeekUiState();
    }

    setMode(mode);
    setText(el.badge, 'badge', mode === 'paused' ? 'Paused' : mode === 'loading' ? 'Finding lyrics' : 'Playing');
    setText(el.title, 'title', track.title);
    setText(el.artist, 'artist', track.artist);
    el.title.title = track.title;
    el.artist.title = track.artist;
    showArt(track.artworkUrl);

    if (lyrics.line !== shown.lyric) swapLyric(lyrics.line);
    renderLyricsDetail(lyrics.status, lyrics.detail);
    renderTransport(nowPlaying);

    renderProgressVisibility(nowPlaying.durationMs > 0);
    if (nowPlaying.durationMs > 0) {
      el.timeDur.textContent = formatTime(nowPlaying.durationMs);
      var maxSeconds = String(Math.max(1, Math.round(nowPlaying.durationMs / 1000)));
      if (el.seekSlider.max !== maxSeconds) el.seekSlider.max = maxSeconds;
    }
  }

  function renderTransport(nowPlaying) {
    if (!el.transport) return;
    el.transport.hidden = !nowPlaying;
    if (!nowPlaying) {
      el.controlPrevious.disabled = true;
      el.controlPlayPause.disabled = true;
      el.controlNext.disabled = true;
      el.controlPlayPause.dataset.state = 'paused';
      return;
    }
    var controls = nowPlaying.controls || {};
    el.controlPrevious.disabled = playbackBusy || !controls.previous;
    el.controlNext.disabled = playbackBusy || !controls.next;
    el.controlPlayPause.disabled = playbackBusy || !controls.playPause;
    el.controlPrevious.classList.toggle('is-busy', playbackBusy);
    el.controlNext.classList.toggle('is-busy', playbackBusy);
    el.controlPlayPause.classList.toggle('is-busy', playbackBusy);
    el.controlPlayPause.dataset.state = nowPlaying.isPlaying ? 'playing' : 'paused';
    var label = nowPlaying.isPlaying ? 'Pause' : 'Play';
    el.controlPlayPause.setAttribute('aria-label', label);
    el.controlPlayPause.title = label;
    el.controlPrevious.title = controls.previous ? 'Previous track' : 'Previous track is not available';
    el.controlNext.title = controls.next ? 'Next track' : 'Next track is not available';
  }

  function renderPresenceNote() {
    var discord = state.discord;
    var presence = state.presence;
    var tone = '';
    var text = '';

    if (!discord.configured) {
      text = 'Add a Discord Application ID to go live';
    } else if (presence.paused) {
      text = 'Discord presence paused from the tray icon';
    } else if (!discord.connected) {
      if (discord.error) {
        var missing = discord.error.toLowerCase().indexOf('not found') !== -1;
        tone = missing ? 'warn' : 'bad';
        text = missing ? 'Open the Discord desktop app to go live' : discord.error;
      } else {
        text = 'Connecting to Discord…';
      }
    } else if (discord.rpcError) {
      tone = 'bad';
      text = 'Discord rejected an update: ' + discord.rpcError;
    } else if (presence.testActive) {
      tone = 'ok';
      text = 'Showing a test status on Discord';
    } else if (presence.pending && presence.nextAllowedAt) {
      tone = 'warn';
      text = 'Discord update queued · next slot in ' + Math.max(1, Math.ceil((presence.nextAllowedAt - Date.now()) / 1000)) + 's';
    } else if (state.nowPlaying) {
      tone = 'ok';
      text = state.nowPlaying.isPlaying ? 'Live on Discord' : 'Shown on Discord (paused)';
    } else {
      tone = 'ok';
      text = discord.user ? 'Connected as ' + discord.user : 'Connected to Discord';
    }

    setText(el.presenceNote, 'note', text);
    if (shown.noteTone !== tone) {
      shown.noteTone = tone;
      el.presenceNote.dataset.tone = tone;
    }
  }

  // ---------------------------------------------------------------------------
  // Rendering: listening statistics
  // ---------------------------------------------------------------------------

  function formatDuration(ms) {
    var totalSeconds = Math.max(0, Math.round((Number(ms) || 0) / 1000));
    if (totalSeconds < 60) return totalSeconds + ' s';
    var totalMinutes = Math.round(totalSeconds / 60);
    if (totalMinutes < 60) return totalMinutes + ' min';
    var hours = Math.floor(totalMinutes / 60);
    var minutes = totalMinutes % 60;
    return minutes > 0 ? hours + ' h ' + minutes + ' min' : hours + ' h';
  }

  function formatCount(value) {
    return (Number(value) || 0).toLocaleString();
  }

  function clockTimeText(epochMs) {
    var date = new Date(Number(epochMs) || 0);
    if (!Number.isFinite(date.getTime()) || date.getTime() <= 0) return '';
    return (
      String(date.getHours()).padStart(2, '0') +
      ':' +
      String(date.getMinutes()).padStart(2, '0') +
      ':' +
      String(date.getSeconds()).padStart(2, '0')
    );
  }

  function localDayKey(epochMs) {
    var date = new Date(epochMs);
    return (
      date.getFullYear() +
      '-' +
      String(date.getMonth() + 1).padStart(2, '0') +
      '-' +
      String(date.getDate()).padStart(2, '0')
    );
  }

  function parseDayKey(key) {
    var parts = String(key || '').split('-');
    return new Date(Number(parts[0]) || 1970, (Number(parts[1]) || 1) - 1, Number(parts[2]) || 1);
  }

  function formatWhen(epochMs) {
    var value = Number(epochMs) || 0;
    if (value <= 0) return '';
    var date = new Date(value);
    var today = new Date();
    today.setHours(0, 0, 0, 0);
    var yesterday = new Date(today.getTime());
    yesterday.setDate(yesterday.getDate() - 1);
    var day = new Date(date.getTime());
    day.setHours(0, 0, 0, 0);
    var time = String(date.getHours()).padStart(2, '0') + ':' + String(date.getMinutes()).padStart(2, '0');
    if (day.getTime() === today.getTime()) return 'Today ' + time;
    if (day.getTime() === yesterday.getTime()) return 'Yesterday ' + time;
    var opts = { month: 'short', day: 'numeric' };
    if (date.getFullYear() !== today.getFullYear()) opts.year = 'numeric';
    return date.toLocaleDateString(undefined, opts) + ', ' + time;
  }

  function statsNote(statistics) {
    if (!statistics.available) {
      return {
        text: statistics.error || 'Statistics are unavailable right now.',
        tone: 'bad',
      };
    }
    if (!statistics.enabled) {
      return {
        text: 'Recording is off. Saved plays are kept and still shown below; new plays are not counted.',
        tone: '',
      };
    }
    if (!statistics.totalPlays) {
      return {
        text: 'Recording is on. A song counts once it has played for five seconds.',
        tone: 'ok',
      };
    }
    return {
      text: 'Recording to statistics.db on this PC. ' + formatDuration(statistics.totalListenedMs) + ' listened so far.',
      tone: 'ok',
    };
  }

  function rankRow(kind, index, item) {
    var li = document.createElement('li');
    li.className = 'rank-item';

    var num = document.createElement('span');
    num.className = 'rank-num';
    num.textContent = String(index + 1);

    var copy = document.createElement('span');
    copy.className = 'rank-copy';
    var name = document.createElement('span');
    name.className = 'rank-name';
    name.textContent = kind === 'artist' ? item.name : item.title;
    name.title = name.textContent;
    copy.appendChild(name);
    if (kind === 'track') {
      var sub = document.createElement('span');
      sub.className = 'rank-sub';
      sub.textContent = item.artist;
      sub.title = item.artist;
      copy.appendChild(sub);
    }

    var meta = document.createElement('span');
    meta.className = 'rank-meta';
    var plays = document.createElement('b');
    var count = Number(item.plays) || 0;
    plays.textContent = count + (count === 1 ? ' play' : ' plays');
    meta.appendChild(plays);
    meta.appendChild(document.createTextNode(formatDuration(item.listenedMs)));

    li.appendChild(num);
    li.appendChild(copy);
    li.appendChild(meta);
    return li;
  }

  function renderRankList(container, kind, items) {
    container.textContent = '';
    var list = Array.isArray(items) ? items : [];
    for (var i = 0; i < list.length; i++) container.appendChild(rankRow(kind, i, list[i]));
  }

  function renderWeekChart(days) {
    var container = el.statsWeek;
    container.textContent = '';
    var list = Array.isArray(days) ? days : [];
    var max = 0;
    for (var i = 0; i < list.length; i++) {
      max = Math.max(max, Number(list[i].listenedMs) || 0);
    }
    var todayKey = localDayKey(Date.now());
    var summary = [];

    for (var index = 0; index < list.length; index++) {
      var day = list[index];
      var ms = Math.max(0, Number(day.listenedMs) || 0);
      var plays = Number(day.plays) || 0;
      var date = parseDayKey(day.date);
      var isToday = day.date === todayKey;
      var short = date.toLocaleDateString(undefined, { weekday: 'short' });
      var long = date.toLocaleDateString(undefined, { weekday: 'long' });

      var col = document.createElement('div');
      col.className = 'week-col';
      col.dataset.today = isToday ? 'true' : 'false';
      col.dataset.zero = ms > 0 ? 'false' : 'true';
      col.title =
        long +
        ': ' +
        (ms > 0
          ? formatDuration(ms) + ' · ' + plays + (plays === 1 ? ' play' : ' plays')
          : 'nothing listened');

      var bar = document.createElement('div');
      bar.className = 'week-bar';
      var fill = document.createElement('div');
      fill.className = 'week-fill';
      fill.style.height = ms > 0 && max > 0 ? Math.max(3, Math.round((ms / max) * 100)) + '%' : '0%';
      bar.appendChild(fill);

      var label = document.createElement('span');
      label.className = 'week-label';
      label.textContent = isToday ? 'Today' : short;

      col.appendChild(bar);
      col.appendChild(label);
      container.appendChild(col);
      summary.push((isToday ? 'Today' : short) + ' ' + (ms > 0 ? formatDuration(ms) : 'nothing'));
    }
    container.setAttribute(
      'aria-label',
      'Listening time per day over the last seven days: ' + summary.join(', ') + '.',
    );
  }

  function renderHistory(entries) {
    var container = el.statsHistory;
    container.textContent = '';
    var list = Array.isArray(entries) ? entries : [];
    for (var i = 0; i < list.length; i++) {
      var entry = list[i];
      var li = document.createElement('li');
      li.className = 'history-item';

      var art = document.createElement('span');
      art.className = 'history-art';
      art.dataset.hasArt = entry.artworkUrl ? 'true' : 'false';
      if (entry.artworkUrl) {
        var artImg = document.createElement('img');
        artImg.alt = '';
        artImg.loading = 'lazy';
        artImg.decoding = 'async';
        artImg.referrerPolicy = 'no-referrer';
        artImg.addEventListener('error', function (event) {
          var node = event.currentTarget;
          node.hidden = true;
          if (node.parentNode) node.parentNode.dataset.hasArt = 'false';
        });
        artImg.src = entry.artworkUrl;
        art.appendChild(artImg);
      }
      var artFallback = document.createElement('span');
      artFallback.className = 'history-art-fallback';
      artFallback.textContent = '♪';
      artFallback.setAttribute('aria-hidden', 'true');
      art.appendChild(artFallback);

      var copy = document.createElement('span');
      copy.className = 'history-copy';
      var title = document.createElement('span');
      title.className = 'history-title';
      title.textContent = entry.title;
      title.title = entry.title;
      var artist = document.createElement('span');
      artist.className = 'history-artist';
      artist.textContent = entry.artist;
      artist.title = entry.artist;
      copy.appendChild(title);
      copy.appendChild(artist);

      var meta = document.createElement('span');
      meta.className = 'history-meta';
      var when = document.createElement('span');
      when.className = 'history-when';
      when.textContent = formatWhen(entry.startedAt);
      var length = document.createElement('span');
      length.className = 'history-length';
      length.textContent =
        'Listened ' + formatDuration(entry.listenedMs) + (entry.completed ? ' · finished' : '');
      length.title = entry.completed ? 'Played almost to the end' : 'Played partially';
      meta.appendChild(when);
      meta.appendChild(length);

      li.appendChild(art);
      li.appendChild(copy);
      li.appendChild(meta);
      container.appendChild(li);
    }
  }

  function renderStatistics() {
    if (!state || !state.statistics) return;
    var statistics = state.statistics;
    var enabled = Boolean(state.config.statistics);
    if (!statsToggleBusy) el.prefStatistics.checked = enabled;

    var note = statsNote(statistics);
    if (el.statsNote.textContent !== note.text) el.statsNote.textContent = note.text;
    el.statsNote.dataset.tone = note.tone;

    var key = JSON.stringify([statistics, enabled]);
    if (key === statsKey) return;
    statsKey = key;

    var hasPlays = Boolean(statistics.available) && statistics.totalPlays > 0;
    el.statsGrid.hidden = !hasPlays;
    el.statsCols.hidden = !hasPlays;
    el.statsWeekWrap.hidden = !hasPlays;
    el.statsHistoryWrap.hidden = !hasPlays;
    el.statsSince.hidden = !hasPlays;
    el.statsEmpty.hidden = hasPlays;

    if (!hasPlays) {
      el.statsEmpty.dataset.tone = statistics.available ? '' : 'bad';
      el.statsEmpty.textContent = !statistics.available
        ? statistics.error || 'Statistics are unavailable right now.'
        : statistics.enabled
          ? 'Nothing recorded yet. Play a song in Spotify for five seconds and it will show up here.'
          : 'Recording is off. Saved plays, if any, will appear here when you turn it back on.';
      return;
    }

    el.statTime.textContent = formatDuration(statistics.totalListenedMs);
    el.statPlays.textContent = formatCount(statistics.totalPlays);
    el.statArtists.textContent = formatCount(statistics.uniqueArtists);
    el.statTracks.textContent = formatCount(statistics.uniqueTracks);

    var since = 'Counting since ' + formatWhen(statistics.firstPlayedAt) + '.';
    if (statistics.lastPlayedAt) since += ' Last play ' + formatWhen(statistics.lastPlayedAt) + '.';
    el.statsSince.textContent = since;

    renderRankList(el.statsArtistsList, 'artist', statistics.topArtists);
    renderRankList(el.statsTracksList, 'track', statistics.topTracks);
    renderWeekChart(statistics.last7Days);
    renderHistory(statistics.history);
  }

  // ---------------------------------------------------------------------------
  // Rendering: diagnostics and local data
  // ---------------------------------------------------------------------------

  function renderDiagnostics() {
    if (!state || !state.diagnostics) return;
    var diagnostics = state.diagnostics;
    var key = JSON.stringify({
      checks: diagnostics.checks,
      recent: diagnostics.recent,
      dataDir: diagnostics.dataDir,
      logPath: diagnostics.logPath,
      statisticsPath: state.statisticsPath || '',
      backupDir: state.backupDir || '',
    });
    if (key === diagKey) return;
    diagKey = key;

    el.diagChecks.textContent = '';
    var checks = Array.isArray(diagnostics.checks) ? diagnostics.checks : [];
    for (var i = 0; i < checks.length; i++) {
      var check = checks[i];
      var li = document.createElement('li');
      li.className = 'check';
      li.dataset.tone = check.tone || 'idle';

      var dot = document.createElement('span');
      dot.className = 'check-dot';
      dot.setAttribute('aria-hidden', 'true');

      var copy = document.createElement('div');
      copy.className = 'check-copy';
      var head = document.createElement('div');
      head.className = 'check-head';
      var label = document.createElement('span');
      label.className = 'check-label';
      label.textContent = check.label || '';
      var headline = document.createElement('span');
      headline.className = 'check-headline';
      headline.textContent = check.headline || '';
      head.appendChild(label);
      head.appendChild(headline);
      var detail = document.createElement('p');
      detail.className = 'check-detail';
      detail.textContent = check.detail || '';
      copy.appendChild(head);
      copy.appendChild(detail);

      li.appendChild(dot);
      li.appendChild(copy);
      el.diagChecks.appendChild(li);
    }

    el.diagRecent.textContent = '';
    var recent = Array.isArray(diagnostics.recent) ? diagnostics.recent : [];
    el.diagCount.textContent = recent.length > 0 ? '(' + recent.length + ')' : '';
    if (recent.length === 0) {
      var empty = document.createElement('li');
      empty.className = 'log-empty';
      empty.textContent = 'No log lines yet.';
      el.diagRecent.appendChild(empty);
    } else {
      for (var index = 0; index < recent.length; index++) {
        var entry = recent[index];
        var row = document.createElement('li');
        row.className = 'log-line';
        row.dataset.level = entry.level || 'info';

        var time = document.createElement('span');
        time.className = 'log-time';
        time.textContent = clockTimeText(entry.at);

        var level = document.createElement('span');
        level.className = 'log-level';
        level.textContent = String(entry.level || 'info').toUpperCase();

        var message = document.createElement('span');
        message.className = 'log-message';
        message.textContent = entry.message || '';

        row.appendChild(time);
        row.appendChild(level);
        row.appendChild(message);
        el.diagRecent.appendChild(row);
      }
    }

    var paths = [
      [el.dataDir, diagnostics.dataDir || ''],
      [el.logPath, diagnostics.logPath || ''],
      [el.statsPath, state.statisticsPath || ''],
      [el.backupDir, state.backupDir || ''],
    ];
    for (var p = 0; p < paths.length; p++) {
      var node = paths[p][0];
      var value = paths[p][1];
      if (node.textContent !== value) node.textContent = value;
      node.title = value;
    }
  }

  function render() {
    if (!state) return;
    renderPills();
    renderConnections();
    renderPreferences();
    renderDiscordPreview();
    renderSpotifyNote();
    renderNow();
    renderPresenceNote();
    renderStatistics();
    renderDiagnostics();
    renderUpdate();
    renderSettings();
    if (el.version.textContent !== state.version) el.version.textContent = state.version;
  }

  // ---------------------------------------------------------------------------
  // Progress bar, drawn every frame from the last known playback sample
  // ---------------------------------------------------------------------------

  function drawProgress() {
    var nowPlaying = state && state.nowPlaying;
    if (nowPlaying && nowPlaying.durationMs > 0) {
      var nowPerf = performance.now();
      var position;

      if (seek.dragging) {
        position = seek.dragSeconds * 1000;
      } else if (seek.pending) {
        position = seek.queuedMs != null ? seek.queuedMs : seek.pending.targetMs;
        if (nowPlaying.isPlaying) position += Math.max(0, nowPerf - seek.pending.startedAt);
      } else {
        position = nowPlaying.positionMs;
        if (nowPlaying.isPlaying) position += nowPerf - stateReceivedAt;
      }
      position = Math.min(nowPlaying.durationMs, Math.max(0, position));

      var width = ((position / nowPlaying.durationMs) * 100).toFixed(2) + '%';
      if (width !== lastProgressWidth) {
        lastProgressWidth = width;
        el.progressFill.style.width = width;
      }
      var timeText = formatTime(position);
      if (timeText !== lastProgressText) {
        lastProgressText = timeText;
        el.timePos.textContent = timeText;
        el.seekSlider.setAttribute('aria-valuetext', timeText + ' of ' + formatTime(nowPlaying.durationMs));
      }

      if (!seek.dragging) {
        var seconds = String(Math.min(Number(el.seekSlider.max), Math.round(position / 1000)));
        if (el.seekSlider.value !== seconds) el.seekSlider.value = seconds;
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Seeking
  // ---------------------------------------------------------------------------

  function startSeek(targetMs, trackId) {
    var id = ++seek.requestId;
    seek.pending = {
      id: id,
      trackId: trackId,
      targetMs: targetMs,
      startedAt: performance.now(),
    };
    seek.queuedMs = null;
    syncSeekUiState();

    post('/api/playback/seek', { positionMs: targetMs })
      .then(function (result) {
        if (!seek.pending || seek.pending.id !== id) return;
        var queued = seek.queuedMs;
        seek.pending = null;
        seek.queuedMs = null;
        applyServerState(result);
        if (queued != null) {
          startSeek(queued, trackId);
          return;
        }
        syncSeekUiState();
      })
      .catch(function (error) {
        if (!seek.pending || seek.pending.id !== id) return;
        seek.pending = null;
        seek.queuedMs = null;
        syncSeekUiState();
        showToast(error.message, 'error');
        poll();
      });
  }

  function queueSeek(targetMs) {
    var nowPlaying = state && state.nowPlaying;
    if (!nowPlaying || !(nowPlaying.durationMs > 0)) return;
    var clamped = Math.max(0, Math.min(nowPlaying.durationMs, Math.round(targetMs)));

    if (seek.pending && seek.pending.trackId === nowPlaying.track.id) {
      // One seek at a time; if the user keeps scrubbing, jump to the latest
      // position as soon as the current request resolves.
      seek.queuedMs = clamped;
      syncSeekUiState();
      return;
    }
    startSeek(clamped, nowPlaying.track.id);
  }

  function handleSeekInput() {
    if (!state || !state.nowPlaying || !(state.nowPlaying.durationMs > 0)) return;
    seek.dragging = true;
    seek.dragSeconds = Number(el.seekSlider.value);
    syncSeekUiState();
    drawProgress();
  }

  function handleSeekChange() {
    if (!state || !state.nowPlaying || !(state.nowPlaying.durationMs > 0)) return;
    seek.dragging = false;
    var seconds = Number(el.seekSlider.value);
    if (!Number.isFinite(seconds)) seconds = 0;
    queueSeek(seconds * 1000);
    syncSeekUiState();
  }

  // ---------------------------------------------------------------------------
  // First-run tour
  // ---------------------------------------------------------------------------

  var TOUR_STEPS = [
    {
      tab: null,
      target: null,
      kicker: 'Welcome',
      title: 'Welcome to Lilt',
      text: 'Lilt puts the Spotify lyric you are hearing on your Discord status. Here is a quick tour — skip it any time and replay it later from Settings.',
    },
    {
      tab: 'now',
      target: '#now',
      kicker: '1 of 4',
      title: 'Now playing',
      text: 'Your song, cover art and live lyric sit here. Use previous, play/pause and next, or drag the progress bar to seek in Spotify.',
    },
    {
      tab: 'now',
      target: '.tabs-bar',
      kicker: '2 of 4',
      title: 'Everything has a place',
      text: 'Customize changes how your status looks and adds accent colours, density and motion options. Statistics keeps listening counts and recently played, Logs shows diagnostics and Settings controls the app and updates.',
    },
    {
      tab: 'settings',
      target: '#connections-form',
      kicker: '3 of 4',
      title: 'Connect Discord',
      text: 'Paste your Discord Application ID here. Beside it are the desktop controls: Start with Windows (or Start with Linux), Discord presence, reconnects, Open in browser and Quit Lilt.',
    },
    {
      tab: 'settings',
      target: '#updates-panel',
      kicker: '4 of 4',
      title: 'Stay up to date',
      text: 'Lilt checks GitHub Releases automatically. When a newer version is ready, download it and press Restart & update — your settings and statistics are kept.',
    },
    {
      tab: null,
      target: null,
      kicker: 'All set',
      title: 'Runs quietly in the tray',
      text: 'Closing or minimizing Lilt hides it in the tray while your lyric keeps updating. Reopen it from the tray icon, turn on the compact mini-player in Settings, and replay this tour any time.',
    },
  ];

  function readTourSeen() {
    try {
      return window.localStorage.getItem(TOUR_KEY) === '1';
    } catch (error) {
      return false;
    }
  }

  function markTourSeen() {
    try {
      window.localStorage.setItem(TOUR_KEY, '1');
    } catch (error) {
      // Private/locked-down storage just means the tour can be replayed manually.
    }
  }

  function maybeStartTour() {
    if (tourActive || readTourSeen() || !state) return;
    startTour();
  }

  function renderTourDots() {
    if (!el.tourDots) return;
    el.tourDots.textContent = '';
    for (var i = 0; i < TOUR_STEPS.length; i++) {
      var dot = document.createElement('span');
      dot.className = 'tour-dot' + (i === tourIndex ? ' is-active' : '');
      el.tourDots.appendChild(dot);
    }
  }

  function tourTarget(step) {
    if (!step || !step.target) return null;
    return document.querySelector(step.target);
  }

  function positionTourCard() {
    if (!tourActive || !el.tourCard) return;
    var step = TOUR_STEPS[tourIndex];
    var target = tourTarget(step);
    var mobile = window.innerWidth <= 640;
    el.tourCard.removeAttribute('style');
    el.tour.classList.remove('has-spot');
    el.tourSpotlight.hidden = true;
    if (!target || mobile) return;

    var rect = target.getBoundingClientRect();
    if (rect.width < 8 || rect.height < 8) return;
    var pad = 7;
    var spotLeft = Math.max(8, rect.left - pad);
    var spotTop = Math.max(8, rect.top - pad);
    var spotRight = Math.min(window.innerWidth - 8, rect.right + pad);
    var spotBottom = Math.min(window.innerHeight - 8, rect.bottom + pad);
    el.tourSpotlight.hidden = false;
    el.tour.classList.add('has-spot');
    el.tourSpotlight.style.left = Math.round(spotLeft) + 'px';
    el.tourSpotlight.style.top = Math.round(spotTop) + 'px';
    el.tourSpotlight.style.width = Math.max(0, Math.round(spotRight - spotLeft)) + 'px';
    el.tourSpotlight.style.height = Math.max(0, Math.round(spotBottom - spotTop)) + 'px';

    var margin = 14;
    var gap = 16;
    var cardWidth = Math.min(360, window.innerWidth - margin * 2);
    el.tourCard.style.width = cardWidth + 'px';
    var cardHeight = el.tourCard.offsetHeight || 190;
    var below = window.innerHeight - spotBottom - gap - margin;
    var above = spotTop - gap - margin;
    var top;
    if (below >= cardHeight) top = spotBottom + gap;
    else if (above >= cardHeight) top = spotTop - gap - cardHeight;
    else top = Math.max(margin, window.innerHeight - cardHeight - 18);
    var left = Math.max(margin, Math.min(window.innerWidth - cardWidth - margin, rect.left + rect.width / 2 - cardWidth / 2));
    el.tourCard.style.left = Math.round(left) + 'px';
    el.tourCard.style.top = Math.round(top) + 'px';
    el.tourCard.style.transform = 'none';
  }

  function scheduleTourPosition() {
    if (!tourActive) return;
    if (tourFrame) window.cancelAnimationFrame(tourFrame);
    tourFrame = window.requestAnimationFrame(function () {
      tourFrame = 0;
      positionTourCard();
    });
  }

  function renderTourStep() {
    if (!tourActive) return;
    var step = TOUR_STEPS[tourIndex];
    if (!step) {
      closeTour();
      return;
    }
    el.tourKicker.textContent = step.kicker;
    el.tourTitle.textContent = step.title;
    el.tourText.textContent = step.text;
    el.tourBack.hidden = tourIndex === 0;
    el.tourNext.textContent = tourIndex === TOUR_STEPS.length - 1 ? 'Finish' : 'Next';
    renderTourDots();

    if (step.tab && tabNames.indexOf(step.tab) !== -1) {
      var active = document.querySelector('.tab[aria-selected="true"]');
      if (!active || active.dataset.tab !== step.tab) {
        selectTab(step.tab, { scroll: false, updateHash: false });
      }
    }
    var target = tourTarget(step);
    if (target && window.innerWidth > 640) {
      target.scrollIntoView({ block: 'center', inline: 'nearest' });
    } else {
      window.scrollTo(0, 0);
    }
    window.clearTimeout(tourTimer);
    tourTimer = window.setTimeout(positionTourCard, 80);
    try {
      el.tourCard.focus({ preventScroll: true });
    } catch (error) {
      el.tourCard.focus();
    }
  }

  function startTour() {
    if (!el.tour || tourActive) return;
    tourActive = true;
    tourIndex = 0;
    var active = document.querySelector('.tab[aria-selected="true"]');
    tourStartTab = active && active.dataset.tab ? active.dataset.tab : 'now';
    el.tour.hidden = false;
    el.tourCard.style.transform = '';
    renderTourStep();
    window.addEventListener('resize', scheduleTourPosition);
    window.addEventListener('scroll', scheduleTourPosition, true);
  }

  function closeTour() {
    if (!tourActive) return;
    tourActive = false;
    markTourSeen();
    el.tour.hidden = true;
    el.tour.classList.remove('has-spot');
    el.tourSpotlight.hidden = true;
    el.tourCard.removeAttribute('style');
    window.clearTimeout(tourTimer);
    if (tourFrame) {
      window.cancelAnimationFrame(tourFrame);
      tourFrame = 0;
    }
    window.removeEventListener('resize', scheduleTourPosition);
    window.removeEventListener('scroll', scheduleTourPosition, true);
    if (tabNames.indexOf(tourStartTab) !== -1) {
      selectTab(tourStartTab);
    }
  }

  function handleTourNext() {
    if (!tourActive) return;
    if (tourIndex >= TOUR_STEPS.length - 1) {
      closeTour();
      return;
    }
    tourIndex++;
    renderTourStep();
  }

  function handleTourBack() {
    if (!tourActive || tourIndex === 0) return;
    tourIndex--;
    renderTourStep();
  }

  function handleTourKeydown(event) {
    if (!tourActive) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      closeTour();
      return;
    }
    if (event.key === 'ArrowRight') {
      event.preventDefault();
      handleTourNext();
      return;
    }
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      handleTourBack();
      return;
    }
    if (event.key === 'Tab') {
      var buttons = [];
      var all = el.tourCard.querySelectorAll('button');
      for (var i = 0; i < all.length; i++) {
        if (!all[i].hidden && !all[i].disabled) buttons.push(all[i]);
      }
      if (buttons.length === 0) return;
      var first = buttons[0];
      var last = buttons[buttons.length - 1];
      var current = document.activeElement;
      if (event.shiftKey) {
        if (current === first || current === el.tourCard) {
          event.preventDefault();
          last.focus();
        }
      } else if (current === last) {
        event.preventDefault();
        first.focus();
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Actions
  // ---------------------------------------------------------------------------

  function cleanNumber(value) {
    var trimmed = String(value).trim();
    return trimmed === '' ? 0 : Number(trimmed);
  }

  function setButtonBusy(button, busy, busyLabel) {
    if (busy) {
      if (!button.dataset.idleLabel) button.dataset.idleLabel = button.textContent;
      button.disabled = true;
      button.textContent = busyLabel;
    } else {
      button.disabled = false;
      if (button.dataset.idleLabel) button.textContent = button.dataset.idleLabel;
    }
  }

  function saveConnections() {
    var body = {
      discordClientId: el.discordId.value.trim(),
    };
    return post('/api/config', body).then(function (result) {
      connectionsDirty = false;
      clearInvalid(el.discordId);
      receive(result);
      return true;
    });
  }

  function handleConnectionsSubmit(event) {
    event.preventDefault();
    var button = byId('save-connections');
    setButtonBusy(button, true, 'Saving…');
    saveConnections()
      .then(function () {
        flashSaved(el.connectionsSaved);
        showToast('Connections saved.', 'ok');
      })
      .catch(function (error) {
        markInvalidFor(error.message);
        showToast(error.message, 'error');
      })
      .then(function () {
        setButtonBusy(button, false);
        renderSpotifyNote();
      });
  }

  function handleTestPresence() {
    var button = el.testPresence;
    setButtonBusy(button, true, 'Sending…');
    post('/api/presence/test')
      .then(function (result) {
        receive(result);
        showToast('Test status sent to Discord for a few seconds.', 'ok');
      })
      .catch(function (error) {
        showToast(error.message, 'error');
      })
      .then(function () {
        setButtonBusy(button, false);
        if (state) el.testPresence.disabled = !state.discord.configured;
      });
  }

  function handleReconnectDiscord() {
    var button = el.reconnectDiscord;
    setButtonBusy(button, true, 'Reconnecting…');
    post('/api/discord/reconnect')
      .then(function (result) {
        receive(result);
        showToast('Reconnecting to Discord.', 'ok');
      })
      .catch(function (error) {
        showToast(error.message, 'error');
      })
      .then(function () {
        setButtonBusy(button, false);
        if (state) el.reconnectDiscord.disabled = !state.discord.configured;
      });
  }

  function sendPlaybackControl(action) {
    if (playbackBusy || !state || !state.nowPlaying) return;
    playbackBusy = true;
    renderTransport(state.nowPlaying);
    post('/api/playback/control', { action: action })
      .then(function (result) {
        playbackBusy = false;
        applyServerState(result);
        window.setTimeout(poll, 260);
      })
      .catch(function (error) {
        playbackBusy = false;
        showToast(error.message, 'error');
        poll();
      });
  }

  function handleReconnectSpotify() {
    var button = el.reconnectSpotify;
    setButtonBusy(button, true, 'Reconnecting…');
    post('/api/spotify/reconnect')
      .then(function (result) {
        receive(result);
        showToast('Reconnecting to Spotify…', 'ok');
      })
      .catch(function (error) {
        showToast(error.message, 'error');
      })
      .then(function () {
        setButtonBusy(button, false);
      });
  }

  function handleStartupToggle() {
    if (startupBusy || !state || !state.startup || !state.startup.available) return;
    var wanted = !state.startup.enabled;
    startupBusy = true;
    renderSettings();
    post('/api/startup', { enabled: wanted })
      .then(function (result) {
        startupBusy = false;
        receive(result);
        showToast(
          wanted
            ? state.platform === 'linux'
              ? 'Lilt will start in the background when you sign in.'
              : 'Lilt will start with Windows, hidden in the tray.'
            : state.platform === 'linux'
              ? 'Lilt will not start at login any more.'
              : 'Lilt will not start with Windows any more.',
          'ok',
        );
      })
      .catch(function (error) {
        startupBusy = false;
        renderSettings();
        showToast(error.message, 'error');
      });
  }

  function handlePresenceToggle() {
    if (!state) return;
    var wanted = !(state.presence && state.presence.paused);
    el.presenceToggle.disabled = true;
    post('/api/presence/pause', { paused: wanted })
      .then(function (result) {
        el.presenceToggle.disabled = false;
        receive(result);
        showToast(wanted ? 'Discord presence paused.' : 'Discord presence resumed.', 'ok');
      })
      .catch(function (error) {
        el.presenceToggle.disabled = false;
        showToast(error.message, 'error');
      });
  }

  function handleAutoUpdateChange() {
    var wanted = el.prefAutoUpdate.checked;
    post('/api/config', { autoUpdateCheck: wanted })
      .then(function (result) {
        receive(result);
        showToast(wanted ? 'Lilt will check for updates automatically.' : 'Automatic update checks are off.', 'ok');
      })
      .catch(function (error) {
        el.prefAutoUpdate.checked = Boolean(state && state.config.autoUpdateCheck);
        showToast(error.message, 'error');
      });
  }

  function handleOpenOnPlayChange() {
    var wanted = el.prefOpenOnPlay.checked;
    post('/api/config', { openOnPlay: wanted })
      .then(function (result) {
        receive(result);
        showToast(wanted ? 'Lilt will open the dashboard when a song starts.' : 'Lilt will stay in the tray when songs start.', 'ok');
      })
      .catch(function (error) {
        el.prefOpenOnPlay.checked = Boolean(state && state.config.openOnPlay);
        showToast(error.message, 'error');
      });
  }

  function saveBooleanSetting(node, key, message) {
    var wanted = node.checked;
    var patch = {};
    patch[key] = wanted;
    post('/api/config', patch)
      .then(function (result) {
        receive(result);
        if (message) showToast(wanted ? message.on : message.off, 'ok');
      })
      .catch(function (error) {
        node.checked = Boolean(state && state.config && state.config[key]);
        showToast(error.message, 'error');
      });
  }

  function handleMiniPlayerChange() {
    saveBooleanSetting(el.prefMiniPlayer, 'miniPlayer', {
      on: 'Compact mini-player opened.',
      off: 'Compact mini-player closed.',
    });
  }

  function handleNotifyTrackChange() {
    saveBooleanSetting(el.prefNotifyTrack, 'notifyTrackChange', {
      on: 'Track-change notifications on.',
      off: 'Track-change notifications off.',
    });
  }

  function shortcutKeyLabel(key) {
    if (key === 'Left') return '← Left';
    if (key === 'Right') return '→ Right';
    if (key === 'Up') return '↑ Up';
    if (key === 'Down') return '↓ Down';
    return key;
  }

  function initShortcutSelects() {
    for (var i = 0; i < el.shortcutSelects.length; i++) {
      var select = el.shortcutSelects[i];
      select.textContent = '';
      var off = document.createElement('option');
      off.value = '';
      off.textContent = 'Off';
      select.appendChild(off);
      for (var k = 0; k < SHORTCUT_KEYS.length; k++) {
        var option = document.createElement('option');
        option.value = 'Ctrl+Alt+' + SHORTCUT_KEYS[k];
        option.textContent = 'Ctrl + Alt + ' + shortcutKeyLabel(SHORTCUT_KEYS[k]);
        select.appendChild(option);
      }
    }
  }

  function collectShortcuts() {
    var shortcuts = {};
    for (var i = 0; i < el.shortcutSelects.length; i++) {
      var select = el.shortcutSelects[i];
      shortcuts[select.dataset.shortcut] = select.value;
    }
    return shortcuts;
  }

  function handleShortcutChange() {
    if (shortcutsBusy) {
      renderSettings();
      return;
    }
    // Read every picker before re-rendering (re-rendering resets them to the
    // saved config while the request is in flight).
    var wantedShortcuts = collectShortcuts();
    shortcutsBusy = true;
    renderSettings();
    post('/api/config', { shortcuts: wantedShortcuts })
      .then(function (result) {
        shortcutsBusy = false;
        receive(result);
        showToast('Global shortcuts saved.', 'ok');
      })
      .catch(function (error) {
        shortcutsBusy = false;
        showToast(error.message, 'error');
        renderSettings();
        poll();
      });
  }

  function handleUpdateCheck() {
    if (updateBusy) return;
    updateBusy = 'check';
    renderUpdate();
    post('/api/update/check')
      .then(function (result) {
        updateBusy = '';
        applyServerState(result);
        var update = (result.data && result.data.update) || {};
        if (update.status === 'available') {
          updateToastShown = update.latestVersion || '';
          showToast('Lilt ' + update.latestVersion + ' is available.', 'ok');
        } else if (update.status === 'up-to-date') {
          showToast('Lilt ' + update.currentVersion + ' is up to date.', 'ok');
        } else if (update.status === 'error') {
          showToast(update.error || 'Could not check for updates.', 'error');
        }
      })
      .catch(function (error) {
        updateBusy = '';
        renderUpdate();
        showToast(error.message, 'error');
      });
  }

  function handleUpdateDownload() {
    if (updateBusy) return;
    updateBusy = 'download';
    renderUpdate();
    post('/api/update/download')
      .then(function (result) {
        updateBusy = '';
        applyServerState(result);
        var update = (result.data && result.data.update) || {};
        if (update.status === 'ready') {
          showToast('Update downloaded and verified. Restart Lilt to install it.', 'ok');
        }
      })
      .catch(function (error) {
        updateBusy = '';
        showToast(error.message, 'error');
        poll();
      });
  }

  function handleUpdateInstall() {
    if (updateBusy) return;
    updateBusy = 'install';
    renderUpdate();
    post('/api/update/install')
      .then(function (result) {
        updateBusy = '';
        applyServerState(result);
        showToast('Restarting Lilt to finish the update…', 'ok');
      })
      .catch(function (error) {
        updateBusy = '';
        renderUpdate();
        showToast(error.message, 'error');
        poll();
      });
  }

  function handleQuitClick() {
    if (!quitArmed) {
      quitArmed = true;
      el.quitLilt.textContent = 'Click again to quit';
      el.quitLilt.dataset.confirm = '1';
      window.clearTimeout(quitArmTimer);
      quitArmTimer = window.setTimeout(function () {
        quitArmed = false;
        el.quitLilt.textContent = 'Quit Lilt';
        el.quitLilt.dataset.confirm = '0';
      }, 5000);
      return;
    }
    window.clearTimeout(quitArmTimer);
    quitArmed = false;
    el.quitLilt.disabled = true;
    el.quitLilt.textContent = 'Quitting…';
    post('/api/app/quit')
      .then(function () {
        showToast('Closing Lilt…', 'ok');
      })
      .catch(function (error) {
        el.quitLilt.disabled = false;
        el.quitLilt.textContent = 'Quit Lilt';
        showToast(error.message, 'error');
      });
  }

  function diagnosticsText() {
    var lines = [];
    var version = (state && state.version) || '';
    lines.push('Lilt ' + version + ' diagnostics');
    lines.push('When: ' + new Date().toISOString());
    if (state) {
      lines.push('Dashboard: ' + (state.dashboardUrl || ''));
      lines.push('Data folder: ' + (state.dataDir || ''));
      lines.push('Backups: ' + (state.backupDir || ''));
      lines.push('Discord: ' + (state.discord.connected ? 'connected' : state.discord.configured ? state.discord.error || 'connecting' : 'not set up'));
      lines.push('Spotify: ' + (state.spotify.error ? state.spotify.error : state.spotify.detected ? 'detected' : 'not detected'));
      var update = state.update || {};
      lines.push('Update: ' + (update.status || 'idle') + (update.latestVersion ? ' (latest ' + update.latestVersion + ')' : '') + (update.error ? ' - ' + update.error : ''));
      var checks = (state.diagnostics && state.diagnostics.checks) || [];
      lines.push('');
      lines.push('Checks:');
      for (var i = 0; i < checks.length; i++) {
        lines.push('- ' + checks[i].label + ': ' + checks[i].headline + ' - ' + checks[i].detail);
      }
      var recent = (state.diagnostics && state.diagnostics.recent) || [];
      if (recent.length > 0) {
        lines.push('');
        lines.push('Recent log:');
        for (var j = 0; j < recent.length; j++) {
          lines.push('[' + String(recent[j].level || 'info').toUpperCase() + '] ' + (recent[j].message || ''));
        }
      }
    }
    return lines.join('\n');
  }

  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text);
    }
    return new Promise(function (resolve, reject) {
      var area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.top = '-1000px';
      document.body.appendChild(area);
      area.select();
      try {
        if (document.execCommand('copy')) resolve();
        else reject(new Error('Copy failed.'));
      } catch (error) {
        reject(error);
      }
      document.body.removeChild(area);
    });
  }

  function handleCopyDiagnostics(event) {
    var button = event.currentTarget;
    copyText(diagnosticsText())
      .then(function () {
        window.clearTimeout(copiedTimer);
        document.querySelectorAll('#copy-diagnostics, #copy-diagnostics-settings').forEach(function (node) {
          node.dataset.idle = node.textContent;
          node.textContent = 'Copied';
        });
        showToast('Diagnostics copied to the clipboard.', 'ok');
        copiedTimer = window.setTimeout(function () {
          document.querySelectorAll('#copy-diagnostics, #copy-diagnostics-settings').forEach(function (node) {
            if (node.dataset.idle) node.textContent = node.dataset.idle;
          });
        }, 1600);
      })
      .catch(function () {
        showToast('Could not copy diagnostics. Check the clipboard permission and try again.', 'error');
      });
    if (button) button.blur();
  }

  function handlePreferencesSubmit(event) {
    event.preventDefault();
    var button = byId('save-preferences');

    var delay = cleanNumber(el.prefDelay.value);
    if (!Number.isFinite(delay)) {
      markInvalid(el.prefDelay);
      el.prefDelay.focus();
      showToast('Lyric delay must be a whole number of milliseconds.', 'error');
      return;
    }

    var appearance = appearanceFromControls();
    var body = {
      showWhenPaused: el.prefPaused.checked,
      listenButton: el.prefButton.checked,
      links: el.prefLinks.checked,
      instrumentalText: el.prefInstrumental.value,
      lyricDelayMs: delay,
      statusDisplay: selectedStatusDisplay(),
      cardLayout: selectedCardLayout(),
      accent: appearance.accent,
      density: appearance.density,
      animateArtwork: appearance.animateArtwork,
      reducedMotion: appearance.reducedMotion,
    };

    setButtonBusy(button, true, 'Saving…');
    post('/api/config', body)
      .then(function (result) {
        preferencesDirty = false;
        clearInvalid(el.prefDelay);
        clearInvalid(el.prefInstrumental);
        receive(result);
        flashSaved(el.preferencesSaved);
        showToast('Preferences saved.', 'ok');
      })
      .catch(function (error) {
        markInvalidFor(error.message);
        showToast(error.message, 'error');
      })
      .then(function () {
        setButtonBusy(button, false);
      });
  }

  function handleStatisticsToggle() {
    if (statsToggleBusy) return;
    var wanted = el.prefStatistics.checked;
    statsToggleBusy = true;
    el.prefStatistics.disabled = true;
    post('/api/config', { statistics: wanted })
      .then(function (result) {
        statsToggleBusy = false;
        el.prefStatistics.disabled = false;
        statsKey = '';
        receive(result);
        showToast(
          wanted
            ? 'Listening statistics on. New plays are saved on this PC.'
            : 'Listening statistics off. Saved plays are kept.',
          'ok',
        );
      })
      .catch(function (error) {
        statsToggleBusy = false;
        el.prefStatistics.disabled = false;
        el.prefStatistics.checked = Boolean(state && state.config.statistics);
        showToast(error.message, 'error');
      });
  }

  var resetSpecs = {
    'reset-statistics': {
      scope: 'statistics',
      idle: 'Clear statistics',
      confirmLabel: 'Click again to clear',
      busy: 'Clearing…',
      confirmHint: 'This deletes all saved plays. Settings and logs stay. Click again to confirm.',
      done: 'Statistics cleared. Settings and logs were kept.',
    },
    'clear-logs': {
      scope: 'logs',
      idle: 'Clear logs',
      confirmLabel: 'Click again to clear',
      busy: 'Clearing…',
      confirmHint: 'This empties the log file. Settings and statistics stay. Click again to confirm.',
      done: 'Logs cleared. Settings and statistics were kept.',
    },
    'reset-everything': {
      scope: 'everything',
      idle: 'Reset everything…',
      confirmLabel: 'Click again to reset all',
      busy: 'Resetting…',
      confirmHint: 'This resets settings, deletes all plays and clears the log. Click again to confirm.',
      done: 'Everything reset. Settings are back to defaults.',
    },
  };

  function resetButtonFor(id) {
    if (id === 'reset-statistics') return el.resetStatistics;
    if (id === 'clear-logs') return el.clearLogs;
    return el.resetEverything;
  }

  function disarmReset(id) {
    var spec = resetSpecs[id];
    var button = resetButtonFor(id);
    window.clearTimeout(resetTimers[id]);
    resetTimers[id] = 0;
    if (!spec || !button || button.dataset.busy === '1') return;
    button.dataset.confirm = '0';
    button.textContent = spec.idle;
    el.resetHint.textContent = resetHintIdle;
    el.resetHint.dataset.tone = '';
  }

  function handleResetClick(event) {
    var button = event.currentTarget;
    var id = button.id;
    var spec = resetSpecs[id];
    if (!spec || button.dataset.busy === '1') return;

    if (button.dataset.confirm !== '1') {
      for (var otherId in resetSpecs) {
        if (otherId !== id && resetButtonFor(otherId).dataset.confirm === '1') disarmReset(otherId);
      }
      button.dataset.confirm = '1';
      button.textContent = spec.confirmLabel;
      el.resetHint.textContent = spec.confirmHint;
      el.resetHint.dataset.tone = 'warn';
      resetTimers[id] = window.setTimeout(function () {
        disarmReset(id);
      }, 6000);
      return;
    }

    window.clearTimeout(resetTimers[id]);
    resetTimers[id] = 0;
    button.dataset.confirm = '0';
    button.dataset.busy = '1';
    button.disabled = true;
    button.textContent = spec.busy;
    el.resetHint.textContent = resetHintIdle;
    el.resetHint.dataset.tone = '';

    post('/api/data/reset', { scope: spec.scope })
      .then(function (result) {
        if (spec.scope === 'everything') {
          preferencesDirty = false;
          connectionsDirty = false;
        }
        statsKey = '';
        diagKey = '';
        receive(result);
        showToast(spec.done, 'ok');
      })
      .catch(function (error) {
        showToast(error.message, 'error');
      })
      .then(function () {
        button.dataset.busy = '0';
        button.disabled = false;
        button.textContent = spec.idle;
      });
  }

  // ---------------------------------------------------------------------------
  // Tabs
  // ---------------------------------------------------------------------------

  var tabNames = [];
  for (var tabIndex = 0; tabIndex < el.tabs.length; tabIndex++) {
    if (el.tabs[tabIndex].dataset.tab) tabNames.push(el.tabs[tabIndex].dataset.tab);
  }
  var tabsContainer = el.tabs.length > 0 ? el.tabs[0].parentNode : null;
  var tabsBar = tabsContainer ? tabsContainer.parentNode : null;

  // Give the sticky tab bar its glass background only while it is stuck to
  // the top of the window, so it blends cleanly into the page at rest.
  function updateTabsBar() {
    if (!tabsBar || !tabsBar.classList) return;
    var stuck = tabsBar.getBoundingClientRect().top <= 1 && window.scrollY > 0;
    tabsBar.classList.toggle('is-stuck', stuck);
  }

  // Slide the gradient pill under the selected tab. It is positioned from the
  // real layout rectangles, so it also follows the 2x2 grid on narrow screens.
  function moveTabGlider() {
    if (!el.tabGlider || !el.tabs.length || !tabsContainer) return;
    var active = null;
    for (var i = 0; i < el.tabs.length; i++) {
      if (el.tabs[i].getAttribute('aria-selected') === 'true') {
        active = el.tabs[i];
        break;
      }
    }
    if (!active) return;
    var box = tabsContainer.getBoundingClientRect();
    var rect = active.getBoundingClientRect();
    var x = rect.left - box.left - tabsContainer.clientLeft + (tabsContainer.scrollLeft || 0);
    var y = rect.top - box.top - tabsContainer.clientTop;
    el.tabGlider.style.width = rect.width + 'px';
    el.tabGlider.style.height = rect.height + 'px';
    el.tabGlider.style.transform = 'translate(' + x + 'px, ' + y + 'px)';
  }

  function selectTab(name, options) {
    var wanted = tabNames.indexOf(name) === -1 ? 'now' : name;
    var focus = Boolean(options && options.focus);
    var selectedTab = null;
    for (var i = 0; i < el.tabs.length; i++) {
      var tab = el.tabs[i];
      var selected = tab.dataset.tab === wanted;
      tab.setAttribute('aria-selected', selected ? 'true' : 'false');
      tab.tabIndex = selected ? 0 : -1;
      if (selected) selectedTab = tab;
      if (selected && focus) tab.focus();
    }
    for (var p = 0; p < el.tabPanels.length; p++) {
      var panel = el.tabPanels[p];
      panel.hidden = panel.dataset.panel !== wanted;
    }
    if (selectedTab && tabsContainer && tabsContainer.scrollWidth > tabsContainer.clientWidth + 1) {
      var targetLeft = selectedTab.offsetLeft - (tabsContainer.clientWidth - selectedTab.offsetWidth) / 2;
      tabsContainer.scrollLeft = Math.max(0, targetLeft);
    }
    moveTabGlider();
    if (!options || options.updateHash !== false) {
      try {
        var target = wanted === 'now' ? location.pathname + location.search : '#' + wanted;
        if (location.pathname + location.search + location.hash !== target) {
          history.replaceState(null, '', target);
        }
      } catch (error) {
        // History can be unavailable in locked-down browsers; tabs still work.
      }
    }
    if (!options || options.scroll !== false) window.scrollTo(0, 0);
    updateTabsBar();
  }

  function handleTabClick(event) {
    selectTab(event.currentTarget.dataset.tab || 'now');
  }

  function handleTabKeydown(event) {
    var current = tabNames.indexOf(event.currentTarget.dataset.tab || 'now');
    var next = -1;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = (current + 1) % tabNames.length;
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = (current - 1 + tabNames.length) % tabNames.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = tabNames.length - 1;
    if (next === -1) return;
    event.preventDefault();
    selectTab(tabNames[next], { focus: true });
  }

  for (var tab = 0; tab < el.tabs.length; tab++) {
    el.tabs[tab].addEventListener('click', handleTabClick);
    el.tabs[tab].addEventListener('keydown', handleTabKeydown);
  }

  (function () {
    var initial = '';
    try {
      initial = location.hash.replace(/^#/, '');
    } catch (error) {
      initial = '';
    }
    selectTab(tabNames.indexOf(initial) === -1 ? 'now' : initial, { scroll: false, updateHash: false });
  })();

  window.addEventListener('resize', moveTabGlider);
  window.addEventListener('resize', updateTabsBar);
  window.addEventListener('scroll', updateTabsBar, { passive: true });
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(function () {
      moveTabGlider();
    });
  }
  window.requestAnimationFrame(function () {
    moveTabGlider();
    updateTabsBar();
    if (tabsContainer && tabsContainer.classList) tabsContainer.classList.add('tabs--ready');
  });

  // A hash typed into the address bar or followed from a link switches tabs too.
  window.addEventListener('hashchange', function () {
    var name = '';
    try {
      name = location.hash.replace(/^#/, '');
    } catch (error) {
      name = '';
    }
    selectTab(tabNames.indexOf(name) === -1 ? 'now' : name, { scroll: false, updateHash: false });
  });

  // ---------------------------------------------------------------------------
  // Wiring
  // ---------------------------------------------------------------------------

  resetHintIdle = el.resetHint.textContent;
  el.prefStatistics.addEventListener('change', handleStatisticsToggle);
  el.resetStatistics.addEventListener('click', handleResetClick);
  el.clearLogs.addEventListener('click', handleResetClick);
  el.resetEverything.addEventListener('click', handleResetClick);

  el.connectionsForm.addEventListener('submit', handleConnectionsSubmit);
  el.discordId.addEventListener('input', function () {
    connectionsDirty = true;
    clearInvalid(el.discordId);
  });
  el.testPresence.addEventListener('click', handleTestPresence);
  el.reconnectDiscord.addEventListener('click', handleReconnectDiscord);
  el.reconnectSpotify.addEventListener('click', handleReconnectSpotify);

  el.controlPrevious.addEventListener('click', function () {
    sendPlaybackControl('previous');
  });
  el.controlPlayPause.addEventListener('click', function () {
    sendPlaybackControl('playPause');
  });
  el.controlNext.addEventListener('click', function () {
    sendPlaybackControl('next');
  });
  el.updatePill.addEventListener('click', function () {
    selectTab('settings');
  });

  el.startupToggle.addEventListener('click', handleStartupToggle);
  el.presenceToggle.addEventListener('click', handlePresenceToggle);
  el.prefAutoUpdate.addEventListener('change', handleAutoUpdateChange);
  el.prefOpenOnPlay.addEventListener('change', handleOpenOnPlayChange);
  el.prefMiniPlayer.addEventListener('change', handleMiniPlayerChange);
  el.prefNotifyTrack.addEventListener('change', handleNotifyTrackChange);
  for (var sc = 0; sc < el.shortcutSelects.length; sc++) {
    el.shortcutSelects[sc].addEventListener('change', handleShortcutChange);
  }
  el.quitLilt.addEventListener('click', handleQuitClick);
  el.updateCheck.addEventListener('click', handleUpdateCheck);
  el.updateDownload.addEventListener('click', handleUpdateDownload);
  el.updateInstall.addEventListener('click', handleUpdateInstall);
  el.copyDiagnostics.addEventListener('click', handleCopyDiagnostics);
  el.copyDiagnosticsSettings.addEventListener('click', handleCopyDiagnostics);
  el.replayTour.addEventListener('click', function () {
    if (!tourActive) startTour();
  });
  el.tourNext.addEventListener('click', handleTourNext);
  el.tourBack.addEventListener('click', handleTourBack);
  el.tourSkip.addEventListener('click', closeTour);
  document.addEventListener('keydown', handleTourKeydown);

  el.seekSlider.addEventListener('input', handleSeekInput);
  el.seekSlider.addEventListener('change', handleSeekChange);

  el.preferencesForm.addEventListener('submit', handlePreferencesSubmit);
  el.preferencesForm.addEventListener('input', function (event) {
    preferencesDirty = true;
    if (event.target && event.target.classList) {
      clearInvalid(event.target);
    }
  });
  el.preferencesForm.addEventListener('change', function (event) {
    preferencesDirty = true;
    if (
      state &&
      event.target &&
      (event.target.name === 'pref-status-display' || event.target.name === 'pref-card-layout')
    ) {
      renderDiscordPreview();
    }
    if (
      event.target &&
      (event.target.name === 'pref-accent' ||
        event.target.name === 'pref-density' ||
        event.target.id === 'pref-art-anim' ||
        event.target.id === 'pref-reduced-motion')
    ) {
      applyAppearance(appearanceFromControls());
    }
  });

  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) poll();
  });
  window.addEventListener('pageshow', function () {
    poll();
  });

  // First load, then poll gently. Polling pauses while the tab is hidden.
  initShortcutSelects();
  poll();
  window.setInterval(poll, POLL_MS);
  drawProgress();
  window.setInterval(drawProgress, 100);
})();
