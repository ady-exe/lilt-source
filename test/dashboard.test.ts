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
  assert.deepEqual(tabs.map((tab) => tab.name), ['now', 'customize', 'statistics', 'logs']);
  assert.deepEqual(tabs.map((tab) => tab.label), ['Now playing', 'Customize', 'Statistics', 'Logs']);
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
  assert.deepEqual([...panels.keys()], ['now', 'customize', 'statistics', 'logs']);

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
  assert.match(panel('customize'), /id="connections-form"/);
  assert.match(panel('customize'), /id="preferences-form"/);
  assert.match(panel('statistics'), /id="pref-statistics"/);
  assert.match(panel('statistics'), /id="stats-week"/);
  assert.match(panel('logs'), /id="diag-checks"/);
  assert.match(panel('logs'), /id="diag-log"/);
  assert.match(panel('logs'), /class="panel data-panel"/);
  assert.match(panel('logs'), /id="reset-everything"/);
  assert.match(panel('logs'), /id="reset-hint"/);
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
  for (const selector of ['.tabs-bar', '.tabs', '.tab-glider', '.tab', '.tab[aria-selected="true"]', '.tab-panel:not([hidden])', '.customize-grid', '.logs-grid', '.panels']) {
    assert.ok(css.includes(selector), `dashboard.css styles ${selector}`);
  }
  assert.match(css, /@keyframes tab-in/);
  assert.match(css, /\.tabs:not\(\.tabs--ready\)\s+\.tab-glider\s*\{[^}]*transition:\s*none/);
  assert.match(css, /\.tab-panel--now\s*\{[^}]*width:\s*min\(100%,\s*820px\)/);
  assert.match(css, /::-webkit-scrollbar-thumb/);
  assert.match(css, /\.tabs-bar\s*\{[^}]*position:\s*sticky/);
  assert.match(css, /\.tabs-bar\.is-stuck\s*\{/);
  assert.match(css, /\.tips-panel/);
  // The "Good to know" card sits in the Customize tab's left column.
  assert.match(html, /<div class="customize-side">[\s\S]*id="connections-form"[\s\S]*<aside class="panel tips-panel"/);
  assert.match(css, /@media \(max-width: 900px\)\s*\{[^}]*\.customize-grid[\s\S]*?\.logs-grid\s*\{[^}]*grid-template-columns:\s*minmax\(0, 1fr\)/);
  assert.match(css, /@media \(max-width: 620px\)\s*\{[\s\S]*?\.tabs\s*\{[^}]*display:\s*grid[^}]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/);
});
