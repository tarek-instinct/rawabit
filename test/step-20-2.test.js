const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM, VirtualConsole } = require('jsdom');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const js = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
const KEY = 'rawabit.links';
const ARABIC = /[\u0600-\u06FF]/;
const MARKUP_TAG = '<img src=x onerror="alert(1)">';

function makeStorage(raw) {
  const map = Object.create(null);
  const setCalls = [];
  if (raw !== undefined) map[KEY] = raw;
  return {
    get setCalls() {
      return setCalls.slice();
    },
    getItem(key) {
      return Object.prototype.hasOwnProperty.call(map, key) ? map[key] : null;
    },
    setItem(key, value) {
      setCalls.push([key, String(value)]);
      map[key] = String(value);
    }
  };
}

async function boot(storage) {
  const inlined = html.replace('<script src="app.js"></script>', `<script>${js}</script>`);
  const errors = [];
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', (error) => errors.push(error));
  const dom = new JSDOM(inlined, {
    runScripts: 'dangerously',
    url: 'https://rawabit.test/',
    virtualConsole,
    beforeParse(window) {
      Object.defineProperty(window, 'localStorage', { value: storage, configurable: true });
    }
  });
  for (let i = 0; i < 100 && dom.window.document.documentElement.dataset.appReady !== 'true'; i++) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.equal(dom.window.document.documentElement.dataset.appReady, 'true');
  assert.deepEqual(errors, []);
  return { dom, errors };
}

function record(id, title, tags) {
  return {
    id,
    url: 'https://example.com/' + id,
    title,
    note: '',
    tags,
    favorite: false,
    createdAt: '2026-01-01T00:00:00.000Z'
  };
}

function buttons(dom) {
  return Array.from(dom.window.document.querySelectorAll('#tag-controls > button'));
}

test('one Arabic RTL button is rendered per unique tag with data-tag and aria-pressed', async () => {
  const records = [
    record('a', 'أ', ['عمل', 'برمجة', 'عمل']),
    record('b', 'ب', ['منزل', 'عمل']),
    record('c', 'ج', [])
  ];
  const storage = makeStorage(JSON.stringify(records));
  const { dom, errors } = await boot(storage);
  const doc = dom.window.document;
  const found = buttons(dom);

  assert.equal(found.length, 3, 'one button per unique tag, duplicates collapsed');
  assert.deepEqual(found.map((button) => button.getAttribute('data-tag')), ['عمل', 'برمجة', 'منزل']);
  for (const button of found) {
    assert.equal(button.getAttribute('type'), 'button');
    assert.equal(button.getAttribute('aria-pressed'), 'false');
    assert.match(button.textContent, ARABIC, 'label contains Arabic text');
    assert.equal(button.ownerDocument.documentElement.lang, 'ar');
    assert.equal(button.ownerDocument.documentElement.dir, 'rtl');
  }
  assert.equal(doc.getElementById('tag-filter').hidden, false);
  assert.deepEqual(storage.setCalls, [], 'rendering controls wrote nothing');
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('tag text is inserted with textContent, so markup in a tag cannot inject nodes', async () => {
  const storage = makeStorage(JSON.stringify([record('a', 'أ', [MARKUP_TAG, 'عمل'])]));
  const { dom, errors } = await boot(storage);
  const doc = dom.window.document;
  const found = buttons(dom);

  assert.equal(found.length, 2);
  const risky = found.find((button) => button.getAttribute('data-tag') === MARKUP_TAG);
  assert.ok(risky, 'the markup-looking tag still has its own control');
  assert.ok(risky.textContent.includes(MARKUP_TAG), 'the markup is shown as literal text');
  assert.equal(doc.querySelector('#tag-controls img'), null, 'no element was injected');
  assert.doesNotMatch(js, /innerHTML/, 'app.js never uses innerHTML');
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('no tag bar appears when no link has tags', async () => {
  for (const raw of [undefined, JSON.stringify([record('a', 'أ', [])])]) {
    const storage = makeStorage(raw);
    const { dom, errors } = await boot(storage);
    assert.equal(dom.window.document.getElementById('tag-filter').hidden, true);
    assert.deepEqual(buttons(dom), []);
    assert.deepEqual(errors, []);
    dom.window.close();
  }
});
