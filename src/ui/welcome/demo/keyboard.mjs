// Goes through the welcome screen by keyboard only, in headless Chrome: node src/ui/welcome/demo/keyboard.mjs <folder for screenshots>
// The real page, with its own security policy, on made-up samples and a stand-in for main. No app, no camera, nothing leaves this computer.
// The keys are sent into the headless page. No real key is pressed and no window opens.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { LIMITS } from '../../../../contracts/limits.ts';
import { WORDS } from '../../../../contracts/words.ts';

const here = dirname(fileURLToPath(import.meta.url)), out = process.argv[2], W = WORDS.welcome, T = WORDS.tray;
if (!out) { console.error('usage: node src/ui/welcome/demo/keyboard.mjs <folder for screenshots>'); process.exit(2); }
mkdirSync(out, { recursive: true });

const sample = (id, intendedEnglish) => ({ id, file: `${id}.mp4`, intendedEnglish, cutAtEnd: id === 'cut_off', sha256: '', durationSec: 4, made: '2026-12-31', reply: null });
const SAMPLES = [sample('ordinary', 'I finished work. I am going home now.'), sample('serious', 'Please keep this private. I am leaving my job.'), sample('cut_off', 'I can come on Monday but not on Tuesday.')];
const bundle = await build({ entryPoints: [join(here, '..', 'index.ts')], outdir: 'out', bundle: true, write: false, format: 'esm', platform: 'browser', target: 'chrome140', logLevel: 'warning' });
const built = end => bundle.outputFiles.find(f => f.path.endsWith(end)).contents;
let manifest = '[]';
const files = {
  '/welcome/index.html': ['text/html; charset=utf-8', await readFile(join(here, '..', 'index.html'))],
  '/welcome/index.js': ['text/javascript', built('.js')], '/welcome/index.css': ['text/css', built('.css')],
};
const server = createServer((q, r) => {
  const f = q.url === '/samples/manifest.json' ? ['application/json', manifest] : files[q.url];
  r.writeHead(f ? 200 : q.url === '/favicon.ico' ? 204 : 404, { 'content-type': f?.[0] ?? 'text/plain' }).end(f?.[1]);
});
await new Promise(ok => server.listen(0, '127.0.0.1', ok));
const base = `http://127.0.0.1:${server.address().port}`;

/** Stands in for main: keeps settings, knows one judge code, writes down every call. */
function bridge(settings) {
  const calls = [], heard = {};
  window.test = { calls, blocked: [], settings, send: (name, data) => { for (const f of heard[name] ?? []) f(data); } };
  addEventListener('securitypolicyviolation', e => { window.test.blocked.push(`${e.violatedDirective} ${e.blockedURI}`); });
  window.signstroke = {
    call: async (name, data) => {
      calls.push([name, data]);
      if (name === 'settings:get') return { ...settings };
      if (name === 'settings:set') { Object.assign(settings, data); return { ...settings }; }
      if (name === 'judge:code') { await new Promise(done => setTimeout(done, 150)); return data.code === 'right'; }
    },
    on: (name, f) => { (heard[name] ??= []).push(f); return () => { heard[name] = heard[name].filter(x => x !== f); }; },
  };
}

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const problems = []; let passed = 0;
async function open({ zoom = 1, samples = SAMPLES, consentAt = null, media = {} } = {}) {
  manifest = JSON.stringify(samples);
  const context = await browser.newContext({ viewport: { width: LIMITS.welcomeSize.width / zoom, height: LIMITS.welcomeSize.height / zoom }, deviceScaleFactor: zoom, ...media });
  const page = await context.newPage();
  page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') problems.push(m.text()); });
  page.on('pageerror', e => problems.push(e.message));
  page.on('request', q => { if (!q.url().startsWith(base)) problems.push(`outside request ${q.url()}`); });
  await page.addInitScript(bridge, { trigger: LIMITS.defaultTrigger, consentAt, startAtLogin: false });
  await page.goto(`${base}/welcome/index.html`); await page.waitForSelector('html[data-ready]');
  return page;
}
const focus = page => page.evaluate(() => { const e = document.activeElement; return e.labels?.[0]?.innerText || e.innerText || e.tagName; });
const calls = page => page.evaluate(() => window.test.calls.filter(c => c[0] !== 'settings:get'));
const press = async (page, ...keys) => { for (const k of keys) await page.keyboard.press(k); };
const shot = (page, name, fullPage = false) => page.screenshot({ path: join(out, `${name}.png`), fullPage });
/** Every Tab stop must be inside the window and have a ring. */
async function stop(page, text) {
  await press(page, 'Tab'); assert.match(await focus(page), new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
  const seen = await page.evaluate(() => { const e = document.activeElement, r = e.getBoundingClientRect(), s = getComputedStyle(e); return { ring: s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) >= 2, inside: r.bottom > 0 && r.top < innerHeight && r.left >= 0 && r.right <= innerWidth }; });
  assert.deepEqual(seen, { ring: true, inside: true }, text);
}
async function step(name, run) { try { await run(); passed++; console.log(`ok   ${name}`); } catch (e) { problems.push(`${name}: ${e.message}`); console.log(`FAIL ${name}: ${e.message}`); } }
/** Contrast of every text against the first solid colour behind it. */
const contrast = page => page.evaluate(() => {
  const rgb = c => c.match(/[\d.]+/g).map(Number), lum = c => { const [r, g, b] = c.map(v => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const low = [];
  for (const e of document.querySelectorAll('body *')) {
    if (![...e.childNodes].some(n => n.nodeType === 3 && n.data.trim()) || !e.checkVisibility()) continue;
    let b = e; while (b && (rgb(getComputedStyle(b).backgroundColor)[3] ?? 1) === 0) b = b.parentElement;
    const [x, y] = [lum(rgb(getComputedStyle(e).color)), lum(rgb(getComputedStyle(b ?? document.body).backgroundColor))].sort((p, q) => q - p), ratio = (x + 0.05) / (y + 0.05);
    if (ratio < 4.5) low.push(`${e.textContent.slice(0, 30)} ${ratio.toFixed(2)}`);
  }
  return low;
});
const wide = page => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

for (const zoom of [1, 2]) {
  const size = `${zoom * 100}`, page = await open({ zoom });
  await step(`${size}%: starts on the heading, and Enter, Space and Esc there do nothing`, async () => {
    assert.equal(await focus(page), W.heading); await shot(page, `${size}-1-start`); await shot(page, `${size}-2-whole-page`, true);
    await press(page, 'Enter', 'Space', 'Escape'); assert.deepEqual(await calls(page), []);
    assert.ok((await page.locator('.words').textContent()) === W.consent); await page.evaluate(() => scrollTo(0, 0));
  });
  await step(`${size}%: no sideways scrolling, contrast at least 4.5`, async () => { assert.equal(await wide(page), 0); assert.deepEqual(await contrast(page), []); });
  await step(`${size}%: order of the stops`, async () => {
    await stop(page, W.agree); await shot(page, `${size}-3-focus-agree`); await stop(page, W.notNow);
    for (const s of SAMPLES) await stop(page, W.samples[s.id]);
    await stop(page, W.practiceLabel); await stop(page, W.judgeQuestion); await stop(page, T.shortcutWin); await stop(page, T.startAtLogin);
    assert.deepEqual(await calls(page), []);
  });
  await step(`${size}%: a sample starts without consent, and its English lands in the practice box`, async () => {
    await press(page, 'Shift+Tab', 'Shift+Tab', 'Shift+Tab', 'Shift+Tab'); assert.match(await focus(page), new RegExp(`^${W.samples.cut_off}`));
    await press(page, 'Shift+Tab', 'Shift+Tab', 'Enter'); assert.deepEqual(await calls(page), [['sample:start', { sample: 'ordinary' }]]);
    await page.evaluate(text => window.test.send('practice:insert', { text }), SAMPLES[0].intendedEnglish);
    assert.equal(await page.locator('textarea').inputValue(), SAMPLES[0].intendedEnglish); assert.match(await focus(page), new RegExp(`^${W.samples.ordinary}`)); // the focus did not move
    await page.waitForTimeout(1000); await shot(page, `${size}-4-practice`);
    await press(page, 'Tab', 'Tab', 'Tab'); await page.keyboard.type(' Yes!'); await press(page, 'Escape'); assert.equal(await page.locator('textarea').inputValue(), `${SAMPLES[0].intendedEnglish} Yes!`);
  });
  await step(`${size}%: judge code, wrong and right`, async () => {
    await stop(page, W.judgeQuestion); await press(page, 'Enter'); await stop(page, W.judgeLabel); await press(page, 'Enter'); // empty: asks nothing
    await page.keyboard.type('wrong'); await press(page, 'Enter', 'Enter'); await page.waitForSelector('.answer[data-state="bad"]');
    assert.equal(await page.locator('.answer').textContent(), W.judgeBad); assert.equal(await focus(page), W.judgeLabel); await page.locator('.judge').scrollIntoViewIfNeeded(); await shot(page, `${size}-5-judge-wrong`);
    assert.deepEqual(await contrast(page), []);
    await page.keyboard.type('right'); assert.equal(await page.locator('.answer').textContent(), ''); // typing over it clears the message
    await stop(page, W.judgeUse); await press(page, 'Enter'); await page.waitForSelector('.answer[data-state="ok"]');
    assert.equal(await page.locator('.answer').textContent(), W.judgeOk); assert.equal(await page.locator('#judge-code').inputValue(), ''); await shot(page, `${size}-6-judge-right`);
    assert.deepEqual((await calls(page)).filter(c => c[0] === 'judge:code').map(c => c[1].code), ['wrong', 'right']);
  });
  await step(`${size}%: settings`, async () => {
    await stop(page, T.shortcutWin); await press(page, 'ArrowDown'); assert.equal(await focus(page), T.shortcutSpace); await stop(page, T.startAtLogin); await press(page, 'Space');
    await page.waitForTimeout(50); assert.deepEqual((await calls(page)).slice(-2), [['settings:set', { trigger: 'space' }], ['settings:set', { startAtLogin: true }]]); await shot(page, `${size}-7-settings`);
    await page.evaluate(() => { window.test.settings.trigger = 'win'; dispatchEvent(new Event('focus')); }); await page.waitForTimeout(50); assert.ok(await page.getByLabel(T.shortcutWin).isChecked()); // changed in the tray meanwhile
  });
  await step(`${size}%: Not now closes and gives no consent; I agree gives it, then closes`, async () => {
    const fresh = await open({ zoom }); await press(fresh, 'Tab', 'Tab', 'Enter'); assert.deepEqual(await calls(fresh), [['welcome:close', undefined]]);
    const yes = await open({ zoom }); await press(yes, 'Tab', 'Enter'); await yes.waitForTimeout(50); const c = await calls(yes);
    assert.deepEqual(c.map(x => x[0]), ['settings:set', 'welcome:close']); assert.ok(c[0][1].consentAt); await fresh.context().close(); await yes.context().close();
  });
  await step(`${size}%: opened again after consent: take it back`, async () => {
    const back = await open({ zoom, consentAt: '2026-12-31T00:00:00.000Z' }); await shot(back, `${size}-8-after-consent`); await stop(back, WORDS.review.close); await stop(back, T.withdraw); await press(back, 'Enter'); await back.waitForTimeout(50);
    assert.deepEqual(await calls(back), [['settings:set', { consentAt: null }]]); assert.equal(await focus(back), W.heading); await stop(back, W.agree); await back.context().close();
  });
  assert.deepEqual(await page.evaluate(() => window.test.blocked), []); await page.context().close();
}
await step('no samples, forced colours, reduced motion', async () => {
  const none = await open({ samples: [] }); assert.equal(await none.locator('.samples .note').textContent(), W.noSamples); await shot(none, '100-9-no-samples', true); await none.context().close();
  const forced = await open({ media: { forcedColors: 'active', reducedMotion: 'reduce' } }); await press(forced, 'Tab'); await forced.evaluate(() => window.test.send('practice:insert', { text: 'Hi.' }));
  assert.equal(await forced.evaluate(() => document.getAnimations().length), 0); await shot(forced, '100-10-forced-colors', true); await forced.context().close();
});
await browser.close(); server.close(); server.closeAllConnections();
if (problems.length) { console.error(`\n${problems.length} problems:\n${problems.join('\n')}`); process.exit(1); }
console.log(`\nwelcome keyboard run ok: ${passed} steps, no blocked or outside request. Screenshots: ${out}`);
