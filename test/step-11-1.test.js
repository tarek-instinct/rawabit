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

const DATES = {
  a: '2026-01-01T00:00:00.000Z',
  b: '2026-02-01T00:00:00.000Z',
  c: '2026-03-01T00:00:00.000Z'
};

function record(id, title) {
  return {
    id,
    url: 'https://example.com/' + id,
    title,
    note: 'ملاحظة ' + id,
    tags: [id],
    favorite: false,
    createdAt: DATES[id]
  };
}

function titles(doc) {
  return Array.from(doc.querySelectorAll('#links-list > li > a'), (a) => a.textContent);
}

function type(dom, value) {
  const input = dom.window.document.getElementById('search-input');
  input.value = value;
  input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
}

test('an Arabic labelled RTL text search input exists in the saved-links section', async () => {
  const storage = makeStorage(JSON.stringify([record('a', 'الأول'), record('b', 'الثاني')]));
  const { dom, errors } = await boot(storage);
  const doc = dom.window.document;

  assert.equal(doc.documentElement.lang, 'ar');
  assert.equal(doc.documentElement.dir, 'rtl');
  const input = doc.getElementById('search-input');
  assert.ok(input, 'the search input exists');
  assert.equal(input.tagName, 'INPUT');
  assert.equal(input.type, 'text');
  assert.ok(input.closest('section[aria-labelledby="links-heading"]'), 'it sits with the saved links');
  const label = doc.querySelector('label[for="search-input"]');
  assert.ok(label, 'a label points at the input');
  assert.match(label.textContent, ARABIC);
  assert.match(input.getAttribute('placeholder'), ARABIC);
  assert.deepEqual(storage.setCalls, [], 'init never writes');
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('input events re-render from loadLinks through renderLinks with no storage writes', async () => {
  const first = record('a', 'الأول');
  const second = record('b', 'الثاني');
  const storage = makeStorage(JSON.stringify([first, second]));
  const { dom, errors } = await boot(storage);
  const doc = dom.window.document;
  const api = dom.window.Rawabit;

  assert.equal(typeof api.handleSearchInput, 'function');
  assert.equal(typeof api.filterLinksByQuery, 'function');
  assert.equal(typeof api.renderLinks, 'function');
  assert.deepEqual(titles(doc), ['الثاني', 'الأول']);

  type(dom, 'الأول');
  assert.deepEqual(titles(doc), ['الأول'], 'typing narrows the rendered cards');

  type(dom, '');
  assert.deepEqual(titles(doc), ['الثاني', 'الأول'], 'clearing restores the full list');

  assert.equal(storage.getItem(KEY), JSON.stringify([first, second]), 'stored bytes are untouched');
  assert.deepEqual(storage.setCalls, [], 'search never calls setItem');
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('the listener is attached during init and stale card state is replaced on every event', async () => {
  const storage = makeStorage(JSON.stringify([
    record('a', 'الأول'),
    record('b', 'الثاني'),
    record('c', 'الثالث')
  ]));
  const { dom, errors } = await boot(storage);
  const doc = dom.window.document;

  type(dom, 'الثاني');
  assert.equal(doc.querySelectorAll('#links-list > li').length, 1);
  type(dom, 'الثالث');
  assert.deepEqual(titles(doc), ['الثالث'], 'the previous filtered set is replaced');
  type(dom, '   ');
  assert.equal(doc.querySelectorAll('#links-list > li').length, 3, 'whitespace-only input shows all');
  assert.deepEqual(storage.setCalls, []);
  assert.deepEqual(errors, []);
  dom.window.close();
});
