import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

const readSource = (relativePath: string) => readFileSync(resolve(import.meta.dirname, '..', relativePath), 'utf8');
const html = readSource('src/ui/dashboard.html');
const js = readSource('src/ui/dashboard.js');
const css = readSource('src/ui/dashboard.css');

test('dashboard tabs wire every tab button to one panel and open on Now playing', () => {
  const tabs: Array<{ name: string; label: string; tag: string; inner: string }> = [];
  const tabPattern = /<button\b[^>]*class="tab"[^>]*>([\s\S]*?)<\/button>/g;
  for (const match of html.matchAll(tabPattern)) {
    const tag = match[0];
    const inner = match[1] ?? '';
    const name = /data-tab="([a-z]+)"/.exec(tag)?.[1];
    assert.ok(name, 'every tab has a data-tab name');
    const label = inner.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
    tabs.push({ name, label, tag, inner });
  }
  assert.deepEqual(tabs.map((tab) => tab.name), ['now', 'customize', 'statistics', 'logs', 'settings']);
  assert.deepEqual(tabs.map((tab) => tab.label), ['Now playing', 'Customize', 'Statistics', 'Logs', 'Settings']);
  for (const tab of tabs) {
    assert.match(tab.inner, /^<svg\b[^>]*aria-hidden="true"[\s\S]*<\/svg><span>/, `${tab.name} has a decorative icon before its label`);
  }
  assert.match(html, /<div class="tabs" role="tablist" aria-label="Dashboard sections">/);
  assert.match(html, /<span class="tab-glider" id="tab-glider" aria-hidden="true"><\/span>/);

  const panels = new Map<string, string>();
  const panelPattern = /<div\b[^>]*class="tab-panel[^"]*"[^>]*>/g;
  for (const match of html.matchAll(panelPattern)) {
    const tag = match[0];
    const id = /id="panel-([a-z]+)"/.exec(tag)?.[1];
    assert.ok(id, 'every panel has a panel-* id');
    panels.set(id, tag);
  }
  assert.deepEqual([...panels.keys()], ['now', 'customize', 'statistics', 'logs', 'settings']);

  let selectedCount = 0;
  for (const tab of tabs) {
    assert.match(tab.tag, /role="tab"/, `${tab.name} has role=tab`);
    assert.match(tab.tag, new RegExp(`id="tab-${tab.name}"`), `${tab.name} has a tab id`);
    assert.match(tab.tag, new RegExp(`aria-controls="panel-${tab.name}"`), `${tab.name} controls its panel`);
    const selected = /aria-selected="true"/.test(tab.tag);
    assert.match(tab.tag, new RegExp(`aria-selected="${selected ? 'true' : 'false'}"`), `${tab.name} selection state`);
    if (selected) {
      selectedCount++;
      assert.equal(tab.name, 'now', 'only Now playing starts selected');
      assert.doesNotMatch(tab.tag, /tabindex="-1"/, 'the selected tab is in the tab order');
    } else {
      assert.match(tab.tag, /tabindex="-1"/, `${tab.name} is out of the tab order until selected`);
    }
    if (tab.name === 'now') assert.doesNotMatch(tab.tag, /\shidden(?=[\s>=])/, 'the selected tab is not hidden');
  }
  assert.equal(selectedCount, 1, 'exactly one tab starts selected');

  for (const [name, tag] of panels) {
    assert.match(tag, /role="tabpanel"/, `${name} panel has role=tabpanel`);
    assert.match(tag, new RegExp(`aria-labelledby="tab-${name}"`), `${name} panel is labelled by its tab`);
    assert.match(tag, new RegExp(`data-panel="${name}"`), `${name} panel has a data-panel name`);
    assert.match(tag, new RegExp(`id="panel-${name}"`), `${name} panel has the id its tab controls`);
    if (name === 'now') assert.doesNotMatch(tag, /\bhidden\b/, 'Now playing is visible first');
    else assert.match(tag, /\bhidden\b/, `${name} starts hidden`);
  }

  // Each panel holds the right section (flattened page structure).
  const panel = (name: string): string => {
    const start = html.indexOf(`id="panel-${name}"`);
    const next = name === 'logs' ? html.indexOf('</main>', start) : html.indexOf('<div class="tab-panel"', start + 1);
    return html.slice(start, next === -1 ? undefined : next);
  };
  assert.match(panel('now'), /<section class="now" id="now"/);
  assert.match(panel('now'), /id="control-previous"/);
  assert.match(panel('now'), /id="control-playpause"/);
  assert.match(panel('now'), /id="control-next"/);
  assert.match(panel('now'), /id="seek-slider"/);
  assert.match(panel('customize'), /id="preferences-form"/);
  assert.equal(panel('customize').includes('connections-form'), false, 'Connections moved to Settings');
  assert.match(panel('statistics'), /id="pref-statistics"/);
  assert.match(panel('statistics'), /id="stats-week"/);
  assert.match(panel('logs'), /id="diag-checks"/);
  assert.match(panel('logs'), /id="diag-log"/);
  assert.match(panel('logs'), /class="panel data-panel"/);
  assert.match(panel('logs'), /id="reset-everything"/);
  assert.match(panel('logs'), /id="reset-hint"/);
  assert.match(panel('logs'), /id="backup-dir"/);
  assert.match(panel('settings'), /id="connections-form"/);
  assert.match(panel('settings'), /id="discord-id"/);
  assert.match(panel('settings'), /id="setup-card"/);
  assert.match(panel('settings'), /id="startup-toggle"/);
  assert.match(panel('settings'), /id="pref-auto-update"/);
  assert.match(panel('settings'), /id="pref-open-on-play"/);
  assert.match(panel('settings'), /id="reconnect-discord"/);
  assert.match(panel('settings'), /id="reconnect-spotify"/);
  assert.match(panel('settings'), /id="open-browser-link"/);
  assert.match(panel('settings'), /id="quit-lilt"/);
  assert.match(panel('settings'), /id="update-check"/);
  assert.match(panel('settings'), /id="update-download"/);
  assert.match(panel('settings'), /id="update-install"/);
  assert.match(panel('settings'), /id="help-note"/);
  assert.equal(html.includes('Good to know'), false, 'the Good to know box was removed');
  assert.equal(html.includes('tips-panel'), false, 'the tips panel is gone');
  assert.equal(html.includes('class="layout"'), false, 'the old single-page layout wrapper is gone');
  assert.equal(html.includes('data-box'), false, 'Local data is its own panel in Logs');
});

test('every element id the dashboard script looks up exists once in the page', () => {
  const ids = new Set<string>();
  for (const match of html.matchAll(/\bid="([^"]+)"/g)) {
    const id = match[1] ?? '';
    assert.equal(ids.has(id), false, `duplicate id="${id}" in dashboard.html`);
    ids.add(id);
  }
  const lookedUp = new Set<string>();
  for (const match of js.matchAll(/\bbyId\('([^']+)'\)/g)) {
    lookedUp.add(match[1] ?? '');
  }
  assert.ok(lookedUp.size > 40, 'the script still looks up its elements by id');
  for (const id of lookedUp) {
    assert.equal(ids.has(id), true, `dashboard.js looks up #${id} but the page has no such id`);
  }
  // The tab/panel queries also need something to find.
  for (const selector of ['.tab', '.tab-panel']) {
    assert.ok(js.includes(`querySelectorAll('${selector}')`), `dashboard.js queries ${selector}`);
  }
});

test('dashboard script supports click, arrow-key, Home/End, hash and hashchange tab switching', () => {
  assert.match(js, /function selectTab\(name, options\)/);
  assert.match(js, /setAttribute\('aria-selected', selected \? 'true' : 'false'\)/);
  assert.match(js, /tab\.tabIndex = selected \? 0 : -1/);
  assert.match(js, /panel\.hidden = panel\.dataset\.panel !== wanted/);
  assert.match(js, /addEventListener\('click', handleTabClick\)/);
  assert.match(js, /addEventListener\('keydown', handleTabKeydown\)/);
  for (const key of ['ArrowRight', 'ArrowLeft', 'Home', 'End']) {
    assert.ok(js.includes(`'${key}'`), `keyboard handler knows ${key}`);
  }
  assert.match(js, /history\.replaceState\(null, '', target\)/);
  assert.match(js, /location\.hash/);
  assert.match(js, /addEventListener\('hashchange'/);
  assert.match(js, /window\.scrollTo\(0, 0\)/);
  // The active-tab pill glides between tabs and repositions when the layout changes.
  assert.match(js, /function moveTabGlider\(\)/);
  assert.match(js, /el\.tabGlider\.style\.transform/);
  assert.match(js, /addEventListener\('resize', moveTabGlider\)/);
  assert.match(js, /classList\.add\('tabs--ready'\)/);
  // The sticky tab bar only gets its glass background while stuck to the top.
  assert.match(js, /function updateTabsBar\(\)/);
  assert.match(js, /classList\.toggle\('is-stuck', stuck\)/);
  assert.match(js, /addEventListener\('scroll', updateTabsBar, \{ passive: true \}\)/);
  // The dashboard reflects the tray's presence pause in its status note.
  assert.ok(js.includes('Discord presence paused from the tray icon'));
});

test('dashboard styles define the tab bar, panel animation and responsive grids', () => {
  for (const selector of ['.tabs-bar', '.tabs', '.tab-glider', '.tab', '.tab[aria-selected="true"]', '.tab-panel:not([hidden])', '.settings-grid', '.logs-grid', '.panels', '.transport', '.transport-main', '.update-card', '.setup-card']) {
    assert.ok(css.includes(selector), `dashboard.css styles ${selector}`);
  }
  assert.match(css, /@keyframes tab-in/);
  assert.match(css, /\.tabs:not\(\.tabs--ready\)\s+\.tab-glider\s*\{[^}]*transition:\s*none/);
  assert.match(css, /\.tab-panel--now\s*\{[^}]*width:\s*min\(100%,\s*820px\)/);
  assert.match(css, /::-webkit-scrollbar-thumb/);
  assert.match(css, /\.tabs-bar\s*\{[^}]*position:\s*sticky/);
  assert.match(css, /\.tabs-bar\.is-stuck\s*\{/);
  assert.equal(css.includes('.tips-panel'), false, 'the tips panel styles are gone');
  assert.equal(css.includes('.customize-grid'), false, 'the old Customize split layout is gone');
  assert.match(css, /\.preferences-panel\s*\{[^}]*width:\s*min\(100%,\s*880px\)/);
  assert.match(css, /@media \(max-width: 900px\)\s*\{[^}]*\.settings-grid\s*\{[^}]*grid-template-columns:\s*minmax\(0, 1fr\)/);
  assert.match(css, /@media \(max-width: 620px\)\s*\{[\s\S]*?\.tabs\s*\{[^}]*display:\s*flex[^}]*overflow-x:\s*auto/);
});

test('dashboard script wires playback controls, Settings, updates and diagnostics copy', () => {
  for (const handler of [
    'function sendPlaybackControl(action)',
    'function handleStartupToggle()',
    'function handlePresenceToggle()',
    'function handleAutoUpdateChange()',
    'function handleOpenOnPlayChange()',
    'function handleUpdateCheck()',
    'function handleUpdateDownload()',
    'function handleUpdateInstall()',
    'function handleQuitClick()',
    'function handleCopyDiagnostics(event)',
    'function renderUpdate()',
    'function renderSettings()',
    'function renderTransport(nowPlaying)',
  ]) {
    assert.ok(js.includes(handler), `dashboard.js defines ${handler}`);
  }
  assert.match(js, /\/api\/playback\/control/);
  assert.match(js, /\/api\/spotify\/reconnect/);
  assert.match(js, /\/api\/startup/);
  assert.match(js, /\/api\/update\/check/);
  assert.match(js, /\/api\/update\/download/);
  assert.match(js, /\/api\/update\/install/);
  assert.match(js, /\/api\/app\/quit/);
  assert.match(js, /\/api\/presence\/pause/);
  // First launch with no Application ID opens Settings so setup is front and centre.
  assert.match(js, /if \(!hasHash && !state\.config\.discordClientId\) \{\s*selectTab\('settings'/);
  // The glider follows the active tab even when the mobile tab strip is scrolled.
  assert.match(js, /\(tabsContainer\.scrollLeft \|\| 0\)/);
});

test('first-run tour is skippable, remembered and replayable from Settings', () => {
  assert.match(html, /<div class="tour" id="tour" hidden>/);
  assert.match(html, /id="tour-spotlight"/);
  assert.match(html, /id="tour-card"[^>]*role="dialog"[^>]*aria-modal="true"/);
  assert.match(html, /id="tour-skip"/);
  assert.match(html, /id="tour-back"/);
  assert.match(html, /id="tour-next"/);
  assert.match(html, /id="replay-tour"/);
  // Tour steps cover the main parts of the app and switch tabs as needed.
  for (const target of ["'#now'", "'.tabs-bar'", "'#connections-form'", "'#updates-panel'"]) {
    assert.ok(js.includes(`target: ${target}`), `tour highlights ${target}`);
  }
  assert.match(js, /var TOUR_KEY = 'lilt\.tour\.v1'/);
  assert.match(js, /localStorage\.setItem\(TOUR_KEY, '1'\)/);
  assert.match(js, /function maybeStartTour\(\)/);
  assert.match(js, /function startTour\(\)/);
  assert.match(js, /function closeTour\(\)/);
  assert.match(js, /function handleTourNext\(\)/);
  assert.match(js, /function handleTourBack\(\)/);
  assert.match(js, /function positionTourCard\(\)/);
  assert.match(js, /function handleTourKeydown\(event\)/);
  assert.match(js, /event\.key === 'Escape'/);
  assert.match(js, /event\.key === 'ArrowRight'/);
  assert.match(js, /maybeStartTour\(\)/);
  assert.match(js, /window\.setTimeout\(function \(\) \{\s*maybeStartTour\(\);/);
  assert.match(js, /el\.replayTour\.addEventListener\('click'/);
  assert.match(js, /el\.tourSkip\.addEventListener\('click', closeTour\)/);
  assert.match(js, /document\.addEventListener\('keydown', handleTourKeydown\)/);
  assert.match(js, /if \(step\.tab && tabNames\.indexOf\(step\.tab\) !== -1\)/);
  assert.match(css, /\.tour-spotlight\s*\{/);
  assert.match(css, /\.tour\.has-spot \.tour-shade\s*\{[^}]*display:\s*none/);
  assert.match(css, /@media \(max-width: 640px\)\s*\{[\s\S]*?\.tour-card/);
  // The tour opens tabs without clobbering the address bar until it closes.
  assert.match(js, /selectTab\(step\.tab, \{ scroll: false, updateHash: false \}\)/);
  // Progress no longer runs a 60 fps animation loop; a 100 ms timer drives it.
  assert.equal(js.includes('requestAnimationFrame(drawProgress)'), false);
  assert.match(js, /window\.setInterval\(drawProgress, 100\)/);
  // The heavy blur/backdrop layers were removed to keep the WebView renderer light.
  assert.equal(css.includes('backdrop-filter'), false);
  assert.equal(css.includes('.orb'), false);
  assert.equal(html.includes('orb-one'), false);
});

test('Customize offers accent, density, artwork animation and reduced motion', () => {
  for (const value of ['coral', 'violet', 'mint', 'amber', 'sky']) {
    assert.match(html, new RegExp(`name="pref-accent" value="${value}"`), `accent choice ${value}`);
  }
  assert.match(html, /name="pref-density" value="comfortable"/);
  assert.match(html, /name="pref-density" value="compact"/);
  assert.match(html, /id="pref-art-anim"/);
  assert.match(html, /id="pref-reduced-motion"/);
  assert.match(html, /<fieldset class="style-picker appearance-picker">/);
  // Sensible defaults stay: coral accent, comfortable density, gentle art motion on.
  assert.match(js, /function applyAppearance\(appearance\)/);
  assert.match(js, /root\.dataset\.accent = appearance\.accent \|\| 'coral'/);
  assert.match(js, /root\.dataset\.density = appearance\.density \|\| 'comfortable'/);
  assert.match(js, /root\.dataset\.artAnim = appearance\.animateArtwork \? 'true' : 'false'/);
  assert.match(js, /root\.dataset\.reducedMotion = appearance\.reducedMotion \? 'true' : 'false'/);
  assert.match(js, /accent: appearance\.accent,\s*density: appearance\.density,\s*animateArtwork: appearance\.animateArtwork,\s*reducedMotion: appearance\.reducedMotion/);
  assert.match(js, /event\.target\.name === 'pref-accent'/);
  assert.match(js, /applyAppearance\(appearanceFromControls\(\)\)/);
  // CSS themes and motion switches.
  for (const theme of ['coral', 'violet', 'mint', 'amber', 'sky']) {
    if (theme === 'coral') assert.match(css, /--accent:\s*#ff7a8a/);
    else assert.match(css, new RegExp(`html\\[data-accent="${theme}"\\]`), `css theme ${theme}`);
  }
  assert.match(css, /html\[data-density="compact"\] \.page/);
  assert.match(css, /html\[data-art-anim="true"\] \.now\[data-mode="playing"\] \.art img/);
  assert.match(css, /@keyframes art-float/);
  assert.match(css, /html\[data-reduced-motion="true"\] \*/);
  assert.match(css, /animation: none !important;\s*transition: none !important;/);
  assert.match(css, /\.accent-dot\s*\{/);
  assert.match(css, /\.density-options\s*\{/);
  assert.match(css, /\.shortcut-row select\s*\{/);
  // Accent variables replace the old hard-coded primary gradients.
  assert.match(css, /var\(--accent-soft\) 0%, var\(--accent\) 54%, var\(--accent-2\) 125%/);
  assert.match(css, /rgba\(var\(--accent-rgb\), 0\.72\)/);
});

test('Recently played rows show artwork, track, artist and listening time', () => {
  assert.match(html, /<h3>Recently played<\/h3>/);
  assert.match(js, /function renderHistory\(entries\)/);
  assert.match(js, /art\.className = 'history-art'/);
  assert.match(js, /art\.dataset\.hasArt = entry\.artworkUrl \? 'true' : 'false'/);
  assert.match(js, /artImg\.src = entry\.artworkUrl/);
  assert.match(js, /artImg\.loading = 'lazy'/);
  assert.match(js, /addEventListener\('error'/);
  assert.match(js, /'Listened ' \+ formatDuration\(entry\.listenedMs\)/);
  assert.match(js, /li\.appendChild\(art\)/);
  assert.match(css, /\.history-item\s*\{[^}]*grid-template-columns:\s*42px minmax\(0, 1fr\) auto/);
  assert.match(css, /\.history-art\s*\{/);
  assert.match(css, /\.history-art\[data-has-art="false"\] img\s*\{[^}]*display:\s*none/);
});

test('Settings and tray-adjacent toggles wire the mini-player, notifications and global shortcuts', () => {
  assert.match(html, /id="pref-mini-player"/);
  assert.match(html, /id="pref-notify-track"/);
  assert.match(html, /id="shortcut-play-pause" data-shortcut="playPause"/);
  assert.match(html, /id="shortcut-next" data-shortcut="next"/);
  assert.match(html, /id="shortcut-previous" data-shortcut="previous"/);
  assert.match(html, /id="shortcut-toggle-window" data-shortcut="toggleWindow"/);
  assert.match(html, /id="shortcut-toggle-presence" data-shortcut="togglePresence"/);
  assert.match(js, /function handleMiniPlayerChange\(\)/);
  assert.match(js, /function handleNotifyTrackChange\(\)/);
  assert.match(js, /saveBooleanSetting\(el\.prefMiniPlayer, 'miniPlayer'/);
  assert.match(js, /saveBooleanSetting\(el\.prefNotifyTrack, 'notifyTrackChange'/);
  assert.match(js, /function initShortcutSelects\(\)/);
  assert.match(js, /function collectShortcuts\(\)/);
  assert.match(js, /function handleShortcutChange\(\)/);
  assert.match(js, /option\.value = 'Ctrl\+Alt\+' \+ SHORTCUT_KEYS\[k\]/);
  assert.match(js, /option\.textContent = 'Ctrl \+ Alt \+ ' \+ shortcutKeyLabel/);
  assert.match(js, /patch\[key\] = wanted;\s*post\('\/api\/config', patch\)/);
  assert.match(js, /initShortcutSelects\(\);\s*poll\(\);/);
  // The picker values are read before re-rendering the (temporarily reset) selects.
  assert.match(js, /var wantedShortcuts = collectShortcuts\(\);\s*shortcutsBusy = true;\s*renderSettings\(\);\s*post\('\/api\/config', \{ shortcuts: wantedShortcuts \}\)/);
  // The selected radio fallback keeps a value even before the first state arrives.
  assert.match(js, /function selectedRadioValue\(inputs, fallback\)/);
});
