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
      Object.defineProperty(window, 'confirm', { value: () => true, configurable: true });
    }
  });
  for (let i = 0; i < 100 && dom.window.document.documentElement.dataset.appReady !== 'true'; i++) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.equal(dom.window.document.documentElement.dataset.appReady, 'true');
  assert.deepEqual(errors, []);
  return { dom, errors };
}

function record(id, title, favorite, tags) {
  return {
    id,
    url: 'https://example.com/' + id,
    title,
    note: '',
    tags: tags || [],
    favorite,
    createdAt: '2026-01-0' + id.slice(-1) + 'T00:00:00.000Z'
  };
}

const a = record('a1', 'الأولى', true, ['عمل']);
const b = record('b2', 'الثانية', true);
const c = record('c3', 'الثالثة', false);

function cards(doc) {
  return Array.from(doc.querySelectorAll('#links-list > li > a'), (anchor) => anchor.textContent);
}

function setFavorites(dom, checked) {
  const control = dom.window.document.getElementById('favorites-only');
  control.checked = checked;
  control.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
}

function search(dom, value) {
  const input = dom.window.document.getElementById('search-input');
  input.value = value;
  input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
}

function submitForm(dom, values) {
  const doc = dom.window.document;
  for (const [id, value] of Object.entries(values)) doc.getElementById(id).value = value;
  doc.getElementById('add-link-form').dispatchEvent(
    new dom.window.Event('submit', { bubbles: true, cancelable: true }));
}

function cardButton(doc, id, className) {
  const button = doc.querySelector('#links-list button.' + className + '[data-id="' + id + '"]');
  assert.ok(button, className + ' button for ' + id + ' exists');
  button.click();
}

test('a fresh document starts with the filter off even when favorites are stored', async () => {
  const storage = makeStorage(JSON.stringify([a, b, c]));
  const first = await boot(storage);
  const doc = first.dom.window.document;

  assert.equal(doc.getElementById('favorites-only').checked, false);
  assert.deepEqual(cards(doc), ['الثالثة', 'الثانية', 'الأولى']);
  setFavorites(first.dom, true);
  assert.deepEqual(cards(doc), ['الثانية', 'الأولى']);
  assert.deepEqual(storage.setCalls, []);

  const second = await boot(storage);
  assert.equal(second.dom.window.document.getElementById('favorites-only').checked, false,
    'the control state is not persisted across documents');
  assert.deepEqual(cards(second.dom.window.document), ['الثالثة', 'الثانية', 'الأولى']);
  assert.deepEqual(storage.setCalls, []);
  assert.deepEqual(first.errors, []);
  assert.deepEqual(second.errors, []);
  first.dom.window.close();
  second.dom.window.close();
});

test('no links, no favorites and no matches have three distinct Arabic states', async () => {
  const emptyStorage = makeStorage();
  const emptyDom = (await boot(emptyStorage)).dom;
  const emptyDoc = emptyDom.window.document;
  setFavorites(emptyDom, true);
  assert.equal(emptyDoc.getElementById('empty-message').hidden, false,
    'an empty store shows the no-links message');
  assert.equal(emptyDoc.getElementById('favorites-empty-message').hidden, true);
  assert.equal(emptyDoc.getElementById('search-empty-message').hidden, true);
  assert.match(emptyDoc.getElementById('empty-message').textContent, ARABIC);

  const storage = makeStorage(JSON.stringify([c]));
  const { dom, errors } = await boot(storage);
  const doc = dom.window.document;
  const noFavorites = doc.getElementById('favorites-empty-message');
  setFavorites(dom, true);
  assert.equal(noFavorites.hidden, false);
  assert.match(noFavorites.textContent, ARABIC);
  assert.notEqual(noFavorites.textContent, doc.getElementById('empty-message').textContent);
  assert.notEqual(noFavorites.textContent, doc.getElementById('search-empty-message').textContent);
  assert.equal(doc.getElementById('empty-message').hidden, true);
  assert.equal(doc.getElementById('search-empty-message').hidden, true);

  const matchedStorage = makeStorage(JSON.stringify([a, c]));
  const matched = await boot(matchedStorage);
  setFavorites(matched.dom, true);
  search(matched.dom, 'غير موجود');
  assert.deepEqual(cards(matched.dom.window.document), []);
  assert.equal(matched.dom.window.document.getElementById('search-empty-message').hidden, false);
  assert.equal(matched.dom.window.document.getElementById('favorites-empty-message').hidden, true);
  assert.equal(matched.dom.window.document.getElementById('empty-message').hidden, true);

  assert.deepEqual(storage.setCalls, []);
  assert.deepEqual(matchedStorage.setCalls, []);
  assert.deepEqual(errors, []);
  emptyDom.window.close();
  dom.window.close();
  matched.dom.window.close();
});

test('the filter survives add, edit and delete and follows favorite toggles', async () => {
  const storage = makeStorage(JSON.stringify([a, b, c]));
  const { dom, errors } = await boot(storage);
  const doc = dom.window.document;
  const control = doc.getElementById('favorites-only');

  setFavorites(dom, true);
  assert.deepEqual(cards(doc), ['الثانية', 'الأولى']);

  submitForm(dom, {
    url: 'https://example.com/new',
    title: 'جديد',
    note: '',
    tags: ''
  });
  assert.equal(doc.getElementById('error-message').textContent, '');
  assert.equal(control.checked, true, 'adding keeps the favorites filter on');
  assert.deepEqual(cards(doc), ['الثانية', 'الأولى'], 'a new non-favorite stays hidden');
  assert.equal(storage.setCalls.length, 1);

  cardButton(doc, 'a1', 'link-edit');
  submitForm(dom, {
    url: 'https://example.com/a1',
    title: 'الأولى بعد التعديل',
    note: '',
    tags: 'عمل'
  });
  assert.equal(doc.getElementById('error-message').textContent, '');
  assert.deepEqual(cards(doc), ['الثانية', 'الأولى بعد التعديل'], 'editing keeps favorite true');
  assert.equal(storage.setCalls.length, 2);

  cardButton(doc, 'a1', 'link-favorite');
  assert.deepEqual(cards(doc), ['الثانية'], 'unfavoriting removes the card immediately');
  assert.equal(doc.getElementById('favorites-empty-message').hidden, true);
  assert.equal(storage.setCalls.length, 3);

  setFavorites(dom, false);
  cardButton(doc, 'c3', 'link-favorite');
  assert.equal(storage.setCalls.length, 4);
  setFavorites(dom, true);
  assert.deepEqual(cards(doc), ['الثالثة', 'الثانية'], 'a newly favored card joins the filter');

  cardButton(doc, 'b2', 'link-delete');
  assert.equal(control.checked, true, 'deleting keeps the favorites filter on');
  assert.deepEqual(cards(doc), ['الثالثة']);
  assert.equal(storage.setCalls.length, 5);

  const stored = JSON.parse(JSON.stringify(dom.window.Rawabit.loadLinks()));
  assert.equal(stored.length, 3, 'the added link and the deletion were stored');
  assert.equal(stored.find((link) => link.id === 'a1').favorite, false);
  assert.equal(stored.find((link) => link.id === 'c3').favorite, true);
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('repeated filter toggles write nothing and leave stored favorite values intact', async () => {
  const storage = makeStorage(JSON.stringify([a, b, c]));
  const { dom, errors } = await boot(storage);
  const doc = dom.window.document;
  const raw = storage.getItem(KEY);

  for (let i = 0; i < 20; i += 1) {
    setFavorites(dom, i % 2 === 0);
  }
  assert.equal(doc.getElementById('favorites-only').checked, false);
  assert.deepEqual(cards(doc), ['الثالثة', 'الثانية', 'الأولى']);
  assert.equal(storage.getItem(KEY), raw);
  assert.deepEqual(storage.setCalls, []);
  assert.deepEqual(errors, []);
  dom.window.close();
});
