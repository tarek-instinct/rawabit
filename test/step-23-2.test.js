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

function cards(doc) {
  return Array.from(doc.querySelectorAll('#links-list > li > a'), (a) => a.textContent);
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

function tagButton(dom, tag) {
  const button = Array.from(dom.window.document.querySelectorAll('#tag-controls > button'))
    .find((item) => item.getAttribute('data-tag') === tag);
  assert.ok(button, 'tag control for ' + tag + ' exists');
  return button;
}

test('only a boolean true favorite passes the filter, with storage untouched', async () => {
  const links = [
    record('a1', 'مفضلة حقيقية', true),
    record('b2', 'رقم واحد', 1),
    record('c3', 'نص صحيح', 'true'),
    record('d4', 'غير مفضلة', false)
  ];
  const storage = makeStorage(JSON.stringify(links));
  const { dom, errors } = await boot(storage);
  const doc = dom.window.document;
  const raw = storage.getItem(KEY);

  assert.deepEqual(cards(doc), ['غير مفضلة', 'نص صحيح', 'رقم واحد', 'مفضلة حقيقية']);
  setFavorites(dom, true);
  assert.deepEqual(cards(doc), ['مفضلة حقيقية'], 'neither 1 nor "true" is a favorite');
  dom.window.Rawabit.renderLinks(dom.window.Rawabit.loadLinks());
  assert.deepEqual(cards(doc), ['مفضلة حقيقية'], 'renderLinks itself applies the filter');

  setFavorites(dom, false);
  assert.equal(cards(doc).length, 4, 'turning the filter off renders all records');
  assert.equal(storage.getItem(KEY), raw, 'display filtering changed no stored bytes');
  assert.deepEqual(storage.setCalls, []);
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('no favorites shows a distinct Arabic empty state from the filtered count', async () => {
  const storage = makeStorage(JSON.stringify([record('a1', 'الأول', false)]));
  const { dom, errors } = await boot(storage);
  const doc = dom.window.document;
  const noFavorites = doc.getElementById('favorites-empty-message');
  const empty = doc.getElementById('empty-message');
  const noResults = doc.getElementById('search-empty-message');

  assert.equal(noFavorites.getAttribute('role'), 'status');
  assert.equal(noFavorites.hidden, true);
  setFavorites(dom, true);
  assert.equal(doc.querySelectorAll('#links-list > li').length, 0);
  assert.equal(noFavorites.hidden, false);
  assert.match(noFavorites.textContent, ARABIC);
  assert.notEqual(noFavorites.textContent, empty.textContent);
  assert.notEqual(noFavorites.textContent, noResults.textContent);
  assert.equal(empty.hidden, true, 'links are stored, so the no-links message stays hidden');
  assert.equal(noResults.hidden, true, 'the distinct favorites message replaces the no-results one');

  setFavorites(dom, false);
  assert.deepEqual(cards(doc), ['الأول']);
  assert.equal(noFavorites.hidden, true);
  assert.equal(empty.hidden, true);
  assert.deepEqual(storage.setCalls, []);
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('favorites compose with the stored search query and tag filter without writes', async () => {
  const links = [
    record('a1', 'هدف في العمل', true, ['عمل']),
    record('b2', 'منزل', true, ['منزل']),
    record('c3', 'هدف آخر', false, ['عمل'])
  ];
  const storage = makeStorage(JSON.stringify(links));
  const { dom, errors } = await boot(storage);
  const doc = dom.window.document;
  const raw = storage.getItem(KEY);

  setFavorites(dom, true);
  assert.deepEqual(cards(doc), ['منزل', 'هدف في العمل']);
  search(dom, 'هدف');
  assert.deepEqual(cards(doc), ['هدف في العمل']);
  tagButton(dom, 'منزل').click();
  assert.equal(doc.querySelectorAll('#links-list > li').length, 0);
  assert.equal(doc.getElementById('search-empty-message').hidden, false);
  assert.equal(doc.getElementById('favorites-empty-message').hidden, true,
    'favorites exist, so this is a no-results state');

  search(dom, '');
  assert.deepEqual(cards(doc), ['منزل'], 'the tag and favorites filters still both apply');
  tagButton(dom, 'منزل').click();
  assert.deepEqual(cards(doc), ['منزل', 'هدف في العمل'], 'releasing the tag keeps favorites on');
  assert.equal(storage.getItem(KEY), raw);
  assert.deepEqual(storage.setCalls, []);
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('unfavoriting a visible card in favorites-only mode removes it at once', async () => {
  const storage = makeStorage(JSON.stringify([
    record('a1', 'الأولى', true),
    record('b2', 'الثانية', false)
  ]));
  const { dom, errors } = await boot(storage);
  const doc = dom.window.document;

  setFavorites(dom, true);
  assert.deepEqual(cards(doc), ['الأولى']);
  doc.querySelector('#links-list button.link-favorite[data-id="a1"]').click();

  assert.equal(doc.getElementById('favorites-only').checked, true, 'the display filter stays on');
  assert.equal(doc.querySelectorAll('#links-list > li').length, 0);
  assert.equal(doc.getElementById('favorites-empty-message').hidden, false);
  assert.equal(storage.setCalls.length, 1, 'the favorite toggle writes exactly once');
  const stored = JSON.parse(storage.getItem(KEY));
  assert.equal(stored[0].favorite, false, 'the stored boolean was flipped');
  setFavorites(dom, false);
  assert.deepEqual(cards(doc), ['الثانية', 'الأولى']);
  assert.deepEqual(errors, []);
  dom.window.close();
});
