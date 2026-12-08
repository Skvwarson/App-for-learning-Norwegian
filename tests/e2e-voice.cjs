// Browser test for Norwegian audio: only real recordings play. The device's synthetic voice
// is never used, so without a recording nothing plays (and nothing warns about voices).
// Usage: start a static server on :8123, then  node tests/e2e-voice.cjs [screenshot-dir]
const { chromium } = require('playwright');
const assert = require('assert');

const BASE = process.env.BASE_URL || 'http://127.0.0.1:8123/';
const SHOTS = process.argv[2];

// Replace the browser's speech engine with a recorder and a configurable voice list.
const fakeSpeech = (voices) => `
  window.__spoken = [];
  window.SpeechSynthesisUtterance = class { constructor(t) { this.text = t; } };
  speechSynthesis.getVoices = () => ${JSON.stringify(voices)};
  speechSynthesis.speak = (u) => { window.__spoken.push({ text: u.text, voice: u.voice && u.voice.name, lang: u.lang }); setTimeout(() => u.onend && u.onend(), 5); };
  speechSynthesis.cancel = () => {};
`;

async function freshPage(browser, voices) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await ctx.addInitScript(fakeSpeech(voices));
  await ctx.addInitScript(() => localStorage.setItem('norsk-na.v1', JSON.stringify({ game: { onboarded: true, toured: true } })));
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(BASE);
  await page.waitForSelector('.today-card');
  return { page, errors, ctx };
}

const speak = (page, text) => page.evaluate(async (t) => (await import('/js/core/speech.js')).speak(t), text);

(async () => {
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });

  // 1. No recording: silence, even with a Norwegian device voice. No voice warning anywhere.
  {
    const { page, errors, ctx } = await freshPage(browser, [
      { name: 'Microsoft Pernille Online (Natural) - Norwegian (Bokmål) (Norway)', lang: 'nb-NO', voiceURI: 'pernille' },
      { name: 'Microsoft David', lang: 'en-US', voiceURI: 'david' },
    ]);
    const ok = await speak(page, 'Denne setningen har ikke noe opptak.');
    assert.equal(ok, false);
    assert.deepEqual(await page.evaluate(() => window.__spoken), []);
    await page.waitForTimeout(500);
    assert.equal(await page.$('.voice-card'), null);
    assert.equal(await page.$('text=No Norwegian voice on this device.'), null);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/v1-no-voice.png` });
    assert.deepEqual(errors, []);
    console.log('✓ no recording: silent, device voice never used, no warning');
    await ctx.close();
  }

  // 1b. Recorded dialogue lines play from audio/ even when the device has no Norwegian voice.
  {
    const { page, errors, ctx } = await freshPage(browser, [{ name: 'Microsoft David', lang: 'en-US', voiceURI: 'david' }]);
    const requested = [];
    page.on('request', (r) => { if (r.url().includes('/audio/') && !r.url().includes('/audio/sfx/')) requested.push(new URL(r.url()).pathname); });
    const ok = await speak(page, 'Hei! Jeg heter Lars. Hva heter du?');
    assert.equal(ok, true);
    assert.deepEqual(requested, ['/audio/u01/01.mp3']);
    assert.deepEqual(await page.evaluate(() => window.__spoken), []);
    assert.equal(await page.evaluate(async () => (await import('/js/core/speech.js')).hasRecording('«Ha det!»')), true);
    assert.deepEqual(errors, []);
    console.log('✓ recorded dialogue line played from audio/u01');
    await ctx.close();
  }

  // 2. Settings → Test voice plays a real recording, never the device voice.
  {
    const { page, errors, ctx } = await freshPage(browser, [{ name: 'Microsoft Jon - Norwegian (Bokmål)', lang: 'nb-NO', voiceURI: 'jon' }]);
    const requested = [];
    page.on('request', (r) => { if (r.url().includes('/audio/') && !r.url().includes('/audio/sfx/')) requested.push(new URL(r.url()).pathname); });
    await page.goto(BASE + '#/settings');
    await page.click('text=▶ Test voice');
    await page.waitForTimeout(800);
    assert.equal(requested.length, 1);
    assert.match(requested[0], /^\/audio\/.+\.mp3$/);
    assert.deepEqual(await page.evaluate(() => window.__spoken), []);
    assert.deepEqual(errors, []);
    console.log('✓ Test voice plays a recording:', requested[0]);
    await ctx.close();
  }

  await browser.close();
  console.log('All voice tests passed');
})().catch((e) => { console.error('FAILED', e); process.exit(1); });
