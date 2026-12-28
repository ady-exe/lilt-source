/* Lilt dashboard — polls the local server and draws the page. */
(function () {
  'use strict';

  var POLL_MS = 400;

  function byId(id) {
    return document.getElementById(id);
  }

  var el = {
    now: byId('now'),
    glow: byId('now-glow'),
    eyebrow: byId('now-eyebrow-text'),
    badge: byId('now-badge'),
    artWrap: byId('now-art-wrap'),
    art: byId('now-art'),
    title: byId('now-title'),
    artist: byId('now-artist'),
    lyric: byId('now-lyric'),
    progress: byId('now-progress'),
    seek: byId('seek'),
    seekSlider: byId('seek-slider'),
    seekCaption: byId('seek-caption'),
    progressFill: byId('progress-fill'),
    timePos: byId('time-pos'),
    timeDur: byId('time-dur'),
    lyricsDetail: byId('lyrics-detail'),
    presenceNote: byId('presence-note'),
    pillSpotify: byId('pill-spotify'),
    pillSpotifyState: byId('pill-spotify-state'),
    pillDiscord: byId('pill-discord'),
    pillDiscordState: byId('pill-discord-state'),
    toast: byId('toast'),
    version: byId('version'),
    // Connections
    connectionsForm: byId('connections-form'),
    connectionsSaved: byId('connections-saved'),
    discordId: byId('discord-id'),
    testPresence: byId('test-presence'),
    reconnectDiscord: byId('reconnect-discord'),
    spotifyNote: byId('spotify-note'),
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
  };

  var state = null;
  var stateReceivedAt = 0;
  var sequenceCounter = 0;
  var lastAppliedSequence = 0;
  var pollInFlight = false;

  var connectionsDirty = false;
  var preferencesDirty = false;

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
    render();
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
    el.glow.style.backgroundImage = '';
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
      el.glow.style.backgroundImage = 'url("' + url.replace(/"/g, '%22') + '")';
    };
    loader.onerror = function () {
      // Covers both a failed request and an image that was previously cached as missing.
      if (token !== artToken) return;
      if (artUrl === url) artUrl = '';
      el.artWrap.dataset.hasArt = 'false';
      el.art.hidden = true;
      el.art.removeAttribute('src');
      el.glow.style.backgroundImage = '';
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

    renderProgressVisibility(nowPlaying.durationMs > 0);
    if (nowPlaying.durationMs > 0) {
      el.timeDur.textContent = formatTime(nowPlaying.durationMs);
      var maxSeconds = String(Math.max(1, Math.round(nowPlaying.durationMs / 1000)));
      if (el.seekSlider.max !== maxSeconds) el.seekSlider.max = maxSeconds;
    }
  }

  function renderPresenceNote() {
    var discord = state.discord;
    var presence = state.presence;
    var tone = '';
    var text = '';

    if (!discord.configured) {
      text = 'Add a Discord Application ID to go live';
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

  function render() {
    if (!state) return;
    renderPills();
    renderConnections();
    renderPreferences();
    renderDiscordPreview();
    renderSpotifyNote();
    renderNow();
    renderPresenceNote();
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
    window.requestAnimationFrame(drawProgress);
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

    var body = {
      showWhenPaused: el.prefPaused.checked,
      listenButton: el.prefButton.checked,
      links: el.prefLinks.checked,
      instrumentalText: el.prefInstrumental.value,
      lyricDelayMs: delay,
      statusDisplay: selectedStatusDisplay(),
      cardLayout: selectedCardLayout(),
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

  // ---------------------------------------------------------------------------
  // Wiring
  // ---------------------------------------------------------------------------

  el.connectionsForm.addEventListener('submit', handleConnectionsSubmit);
  el.discordId.addEventListener('input', function () {
    connectionsDirty = true;
    clearInvalid(el.discordId);
  });
  el.testPresence.addEventListener('click', handleTestPresence);
  el.reconnectDiscord.addEventListener('click', handleReconnectDiscord);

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
  });

  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) poll();
  });
  window.addEventListener('pageshow', function () {
    poll();
  });

  // First load, then poll gently. Polling pauses while the tab is hidden.
  poll();
  window.setInterval(poll, POLL_MS);
  window.requestAnimationFrame(drawProgress);
})();
