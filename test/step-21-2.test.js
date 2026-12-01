const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM, VirtualConsole } = require('jsdom');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const js = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
const KEY = 'rawabit.links';

function makeStorage(raw, throwOnWrite) {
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
      if (throwOnWrite) throw new Error('storage is full');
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

function record(id, title, tags, favorite) {
  return {
    id,
    url: 'https://example.com/' + id,
    title,
    note: 'ملاحظة ' + id,
    tags,
    favorite: favorite === true,
    createdAt: '2026-02-0' + id.length + 'T00:00:00.000Z'
  };
}

const a = record('a', 'الأول', ['عمل'], true);
const b = record('b', 'الثاني', ['منزل', 'عمل'], false);
const c = record('c', 'الثالث', ['عمل', 'عمل'], false);
const d = record('d', 'الرابع', [], false);
const e = record('e', 'الخامس', ['أخرى'], false);

test('deleteTag removes only that tag from every record and keeps every link with one write', async () => {
  const storage = makeStorage(JSON.stringify([a, b, c, d, e]));
  const { dom, errors } = await boot(storage);
  const api = dom.window.Rawabit;

  assert.equal(typeof api.deleteTag, 'function', 'the helper is exported');
  assert.equal(api.deleteTag('عمل'), true);
  assert.equal(storage.setCalls.length, 1, 'exactly one write');
  assert.equal(storage.setCalls[0][0], KEY);

  const stored = JSON.parse(storage.getItem(KEY));
  assert.equal(stored.length, 5, 'no link record was deleted');
  assert.deepEqual(stored.map((item) => item.id), ['a', 'b', 'c', 'd', 'e']);
  assert.deepEqual(stored, [
    { ...a, tags: [] },
    { ...b, tags: ['منزل'] },
    { ...c, tags: [] },
    d,
    e
  ], 'only the chosen tag changed; all other fields survive');
  for (const item of stored) {
    assert.deepEqual(Object.keys(item),
      ['id', 'url', 'title', 'note', 'tags', 'favorite', 'createdAt']);
  }
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('an absent, empty or non-string tag rejects with no write', async () => {
  const raw = JSON.stringify([a, b, d]);
  const storage = makeStorage(raw);
  const { dom, errors } = await boot(storage);
  const api = dom.window.Rawabit;

  for (const tag of ['غير موجود', '', '   ', null, 7, ['عمل']]) {
    assert.equal(api.deleteTag(tag), false, 'rejects ' + JSON.stringify(tag));
  }
  assert.equal(storage.getItem(KEY), raw, 'stored bytes are untouched');
  assert.deepEqual(storage.setCalls, []);
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('a failed storage write leaves the tag list unchanged', async () => {
  const raw = JSON.stringify([a, b]);
  const storage = makeStorage(raw, true);
  const { dom, errors } = await boot(storage);

  assert.equal(dom.window.Rawabit.deleteTag('عمل'), false);
  assert.equal(storage.setCalls.length, 1, 'the write was attempted once');
  assert.equal(storage.getItem(KEY), raw, 'storage still holds the original records');
  assert.deepEqual(JSON.parse(raw), [a, b]);
  assert.deepEqual(errors, []);
  dom.window.close();
});
