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
    spotifyId: byId('spotify-id'),
    redirectUri: byId('redirect-uri'),
    copyRedirect: byId('copy-redirect'),
    connectSpotify: byId('connect-spotify'),
    disconnectSpotify: byId('disconnect-spotify'),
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
      clearInvalid(el.spotifyId);
      markInvalid(el.discordId);
      el.discordId.focus();
    } else if (lower.indexOf('spotify') !== -1) {
      clearInvalid(el.discordId);
      markInvalid(el.spotifyId);
      el.spotifyId.focus();
    } else if (lower.indexOf('delay') !== -1) {
      markInvalid(el.prefDelay);
      el.prefDelay.focus();
    } else if (lower.indexOf('instrumental') !== -1) {
      markInvalid(el.prefInstrumental);
      el.prefInstrumental.focus();
    } else if (lower.indexOf('client id') !== -1) {
      markInvalid(el.spotifyId);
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
    var spotifyText = 'Not set up';
    var spotifyTitle = 'Add your Spotify Client ID to connect.';

    if (spotify.configured) {
      if (spotify.needsLogin) {
        spotifyTone = 'bad';
        spotifyText = 'Sign in again';
        spotifyTitle = spotify.error || 'Your Spotify session expired.';
      } else if (spotify.loggedIn && spotify.connected) {
        spotifyTone = 'ok';
        spotifyText = 'Listening';
        spotifyTitle = 'Spotify playback is connected.';
      } else if (spotify.loggedIn) {
        spotifyTone = 'warn';
        spotifyText = spotify.error ? 'Reconnecting' : 'Connecting';
        spotifyTitle = spotify.error || 'Waiting for Spotify…';
      } else {
        spotifyText = 'Not connected';
        spotifyTitle = 'Press Connect Spotify to sign in.';
      }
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

    if (!spotify.configured) {
      text = 'Add your Spotify Client ID above and save it, then press Connect Spotify.';
    } else if (spotify.needsLogin) {
      tone = 'bad';
      text = (spotify.error || 'Your Spotify session expired.') + ' Press Connect Spotify to sign in again.';
    } else if (spotify.loggedIn) {
      if (spotify.error) {
        tone = 'warn';
        text = spotify.error;
      } else {
        tone = 'ok';
        text = 'Spotify is connected. Play a song in the Spotify app and its lyric will appear here.';
      }
    } else {
      text = 'Press Connect Spotify to sign in. Your browser will open Spotify’s consent page.';
    }

    if (el.spotifyNote.textContent !== text) el.spotifyNote.textContent = text;
    el.spotifyNote.dataset.tone = tone;

    var connectLabel = spotify.loggedIn ? 'Reconnect Spotify' : 'Connect Spotify';
    if (el.connectSpotify.dataset.idleLabel !== connectLabel) {
      el.connectSpotify.dataset.idleLabel = connectLabel;
      if (!el.connectSpotify.disabled) el.connectSpotify.textContent = connectLabel;
    }
    el.disconnectSpotify.hidden = !spotify.loggedIn;
    el.testPresence.disabled = !state.discord.configured;
    el.reconnectDiscord.disabled = !state.discord.configured;
  }

  function renderConnections() {
    var config = state.config;
    if (!connectionsDirty) {
      if (el.discordId.value !== config.discordClientId) el.discordId.value = config.discordClientId;
      if (el.spotifyId.value !== config.spotifyClientId) el.spotifyId.value = config.spotifyClientId;
    }
    if (el.redirectUri.textContent !== state.redirectUri) el.redirectUri.textContent = state.redirectUri;
  }

  function renderPreferences() {
    if (preferencesDirty) return;
    var config = state.config;
    el.prefPaused.checked = Boolean(config.showWhenPaused);
    el.prefButton.checked = Boolean(config.listenButton);
    el.prefLinks.checked = Boolean(config.links);
    if (document.activeElement !== el.prefInstrumental) el.prefInstrumental.value = config.instrumentalText;
    if (document.activeElement !== el.prefDelay) el.prefDelay.value = String(config.lyricDelayMs);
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
  }

  function renderNow() {
    var nowPlaying = state.nowPlaying;

    if (!nowPlaying) {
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
        setText(el.artist, 'artist', 'Start a song in Spotify and it will appear here.');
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

    setMode(mode);
    setText(el.badge, 'badge', mode === 'paused' ? 'Paused' : mode === 'loading' ? 'Finding lyrics' : 'Playing');
    setText(el.title, 'title', track.title);
    setText(el.artist, 'artist', track.artist);
    el.title.title = track.title;
    el.artist.title = track.album ? track.album : track.artist;
    showArt(track.artworkUrl);

    if (lyrics.line !== shown.lyric) swapLyric(lyrics.line);
    renderLyricsDetail(lyrics.status, lyrics.detail);

    renderProgressVisibility(nowPlaying.durationMs > 0);
    if (nowPlaying.durationMs > 0) {
      el.timeDur.textContent = formatTime(nowPlaying.durationMs);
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
      var position = nowPlaying.positionMs;
      if (nowPlaying.isPlaying) position += performance.now() - stateReceivedAt;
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
      }
    }
    window.requestAnimationFrame(drawProgress);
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
      spotifyClientId: el.spotifyId.value.trim(),
    };
    return post('/api/config', body).then(function (result) {
      connectionsDirty = false;
      clearInvalid(el.discordId);
      clearInvalid(el.spotifyId);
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

  function handleConnectSpotify() {
    var button = el.connectSpotify;
    if (button.disabled) return;
    setButtonBusy(button, true, 'Connecting…');
    saveConnections()
      .then(function () {
        window.location.assign('/api/spotify/login');
      })
      .catch(function (error) {
        markInvalidFor(error.message);
        showToast(error.message, 'error');
        setButtonBusy(button, false);
        renderSpotifyNote();
      });
  }

  function handleDisconnectSpotify() {
    if (!window.confirm('Disconnect Spotify from Lilt? Your lyrics will stop until you connect again.')) return;
    el.disconnectSpotify.disabled = true;
    post('/api/spotify/logout')
      .then(function (result) {
        receive(result);
        showToast('Spotify disconnected.', 'ok');
      })
      .catch(function (error) {
        showToast(error.message, 'error');
      })
      .then(function () {
        el.disconnectSpotify.disabled = false;
        renderSpotifyNote();
      });
  }

  function handleCopyRedirect() {
    var text = el.redirectUri.textContent || '';
    var button = el.copyRedirect;
    var done = function (ok) {
      button.textContent = ok ? 'Copied' : 'Copy failed';
      window.clearTimeout(Number(button.dataset.timer || 0));
      button.dataset.timer = String(
        window.setTimeout(function () {
          button.textContent = 'Copy';
        }, 1500),
      );
    };

    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(
        function () {
          done(true);
        },
        function () {
          done(copyWithSelection(text));
        },
      );
    } else {
      done(copyWithSelection(text));
    }
  }

  function copyWithSelection(text) {
    try {
      var area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      var ok = document.execCommand('copy');
      document.body.removeChild(area);
      return ok;
    } catch (error) {
      return false;
    }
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
  el.spotifyId.addEventListener('input', function () {
    connectionsDirty = true;
    clearInvalid(el.spotifyId);
  });
  el.connectSpotify.addEventListener('click', handleConnectSpotify);
  el.disconnectSpotify.addEventListener('click', handleDisconnectSpotify);
  el.copyRedirect.addEventListener('click', handleCopyRedirect);
  el.testPresence.addEventListener('click', handleTestPresence);
  el.reconnectDiscord.addEventListener('click', handleReconnectDiscord);

  el.preferencesForm.addEventListener('submit', handlePreferencesSubmit);
  el.preferencesForm.addEventListener('input', function (event) {
    preferencesDirty = true;
    if (event.target && event.target.classList) {
      clearInvalid(event.target);
    }
  });
  el.preferencesForm.addEventListener('change', function () {
    preferencesDirty = true;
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
