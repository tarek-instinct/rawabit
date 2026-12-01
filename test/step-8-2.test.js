const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM, VirtualConsole } = require('jsdom');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const css = fs.readFileSync(path.join(root, 'styles.css'), 'utf8');
const js = fs.readFileSync(path.join(root, 'app.js'), 'utf8');

async function waitReady(dom) {
  for (let i = 0; i < 100; i++) {
    if (dom.window.document.documentElement.dataset.appReady === 'true') return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error('app.js did not set data-app-ready');
}

test('index.html references the local stylesheet and plain script', () => {
  assert.match(html, /<link[^>]+rel="stylesheet"[^>]+href="styles\.css"/);
  assert.match(html, /<script[^>]+src="app\.js"[^>]*><\/script>/);
  assert.doesNotMatch(html, /type\s*=\s*["']module["']/);
});

test('index.html loads no external http(s) resource', () => {
  const urls = [...html.matchAll(/(?:src|href)\s*=\s*["']([^"']+)["']/gi)].map((m) => m[1]);
  assert.equal(urls.filter((url) => /^https?:\/\//i.test(url)).length, 0);
});

test('styles.css uses logical properties, no left float or alignment', () => {
  assert.match(css, /margin-inline/);
  assert.match(css, /padding-inline/);
  assert.doesNotMatch(css, /float\s*:\s*left/i);
  assert.doesNotMatch(css, /text-align\s*:\s*left/i);
});

test('app.js runs in jsdom without throwing and marks the document ready', async () => {
  const errors = [];
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', (error) => errors.push(error));
  const inlined = html.replace('<script src="app.js"></script>', `<script>${js}</script>`);
  const dom = new JSDOM(inlined, { runScripts: 'dangerously', virtualConsole, url: 'https://rawabit.test/' });
  await waitReady(dom);
  assert.equal(dom.window.document.documentElement.dataset.appReady, 'true');
  assert.deepEqual(errors, []);
  dom.window.close();
});
