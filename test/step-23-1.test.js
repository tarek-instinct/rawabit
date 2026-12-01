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

async function boot(storage, markup) {
  const page = markup || html;
  const inlined = page.replace('<script src="app.js"></script>', `<script>${js}</script>`);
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

function record(id, title, favorite) {
  return {
    id,
    url: 'https://example.com/' + id,
    title,
    note: '',
    tags: [],
    favorite,
    createdAt: '2026-01-0' + id + 'T00:00:00.000Z'
  };
}

function cards(doc) {
  return Array.from(doc.querySelectorAll('#links-list > li > a'), (a) => a.textContent);
}

function toggleFavorites(dom, checked) {
  const control = dom.window.document.getElementById('favorites-only');
  control.checked = checked;
  control.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
}

test('an Arabic RTL favorites-only checkbox exists and is off by default', async () => {
  const storage = makeStorage(JSON.stringify([record('1', 'الأول', true), record('2', 'الثاني', false)]));
  const { dom, errors } = await boot(storage);
  const doc = dom.window.document;
  const control = doc.getElementById('favorites-only');

  assert.equal(doc.documentElement.lang, 'ar');
  assert.equal(doc.documentElement.dir, 'rtl');
  assert.ok(control, 'the favorites-only control exists');
  assert.equal(control.tagName, 'INPUT');
  assert.equal(control.getAttribute('type'), 'checkbox');
  assert.equal(control.checked, false, 'the control starts off');
  assert.equal(control.getAttribute('aria-controls'), 'links-list');
  const label = doc.querySelector('label[for="favorites-only"]');
  assert.ok(label, 'a label points at the control');
  assert.match(label.textContent, ARABIC);
  assert.deepEqual(cards(doc), ['الثاني', 'الأول'], 'all links show while the control is off');
  assert.deepEqual(storage.setCalls, []);
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('changing the control re-renders the list and changes it back without writing', async () => {
  const storage = makeStorage(JSON.stringify([record('1', 'الأول', true), record('2', 'الثاني', false)]));
  const { dom, errors } = await boot(storage);
  const doc = dom.window.document;
  const raw = storage.getItem(KEY);

  toggleFavorites(dom, true);
  assert.deepEqual(cards(doc), ['الأول'], 'only the favorite card is rendered');
  toggleFavorites(dom, false);
  assert.deepEqual(cards(doc), ['الثاني', 'الأول'], 'clearing the control restores every card');

  assert.equal(storage.getItem(KEY), raw, 'toggling changed no stored bytes');
  assert.deepEqual(storage.setCalls, [], 'toggling never wrote to storage');
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('init and refreshView still work when the favorites control is absent', async () => {
  const markup = html.replace(
    /<div class="search-field">\s*<label for="favorites-only">.*?<\/label>\s*<input id="favorites-only"[^>]*>\s*<\/div>/,
    ''
  );
  assert.equal(markup.includes('id="favorites-only"'), false, 'the test removed the control');
  const storage = makeStorage(JSON.stringify([record('1', 'الأول', true)]));
  const { dom, errors } = await boot(storage, markup);

  assert.deepEqual(cards(dom.window.document), ['الأول']);
  assert.equal(dom.window.Rawabit.filterLinksByFavorite(dom.window.Rawabit.loadLinks()).length, 1);
  assert.equal(dom.window.Rawabit.handleFavoritesChange(), true);
  assert.deepEqual(storage.setCalls, []);
  assert.deepEqual(errors, []);
  dom.window.close();
});
