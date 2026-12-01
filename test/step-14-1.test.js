const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM, VirtualConsole } = require('jsdom');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const js = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
const KEY = 'rawabit.links';
const FIELDS = ['id', 'url', 'title', 'note', 'tags', 'favorite', 'createdAt'];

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
    },
    removeItem(key) {
      delete map[key];
    },
    clear() {
      for (const key of Object.keys(map)) delete map[key];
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
  return dom;
}

function record(id, title, favorite, createdAt) {
  return {
    id,
    url: 'https://example.com/' + id,
    title,
    note: 'ملاحظة ' + id,
    tags: ['وسم', id],
    favorite,
    createdAt
  };
}

const target = record('a', 'الرابط أ', false, '2026-01-01T00:00:00.000Z');
const keptTrue = record('b', 'الرابط ب', true, '2026-02-01T00:00:00.000Z');
const keptFalse = record('c', 'الرابط ج', false, '2026-03-01T00:00:00.000Z');
const records = [target, keptTrue, keptFalse];

test('toggleFavoriteById flips only the chosen record and writes exactly once', async () => {
  const storage = makeStorage(JSON.stringify(records));
  const dom = await boot(storage);
  const api = dom.window.Rawabit;

  assert.equal(typeof api.toggleFavoriteById, 'function', 'the helper is exported');
  assert.equal(api.toggleFavoriteById('a'), true);

  assert.equal(storage.setCalls.length, 1, 'exactly one write');
  assert.equal(storage.setCalls[0][0], KEY);
  const stored = JSON.parse(JSON.stringify(JSON.parse(storage.setCalls[0][1])));
  const expected = JSON.parse(JSON.stringify(records));
  expected[0].favorite = true;
  assert.deepEqual(stored, expected, 'only the favorite boolean of record a changed');
  assert.deepEqual(Object.keys(stored[0]), FIELDS, 'no field was added or removed');
  assert.deepEqual(JSON.parse(JSON.stringify(api.loadLinks())), expected);
  dom.window.close();
});

test('a second call flips the record back with one more write', async () => {
  const storage = makeStorage(JSON.stringify(records));
  const dom = await boot(storage);
  const api = dom.window.Rawabit;

  assert.equal(api.toggleFavoriteById('a'), true);
  assert.equal(api.toggleFavoriteById('a'), true);
  assert.equal(storage.setCalls.length, 2, 'one write per accepted call');
  const stored = JSON.parse(JSON.stringify(JSON.parse(storage.getItem(KEY))));
  const expected = JSON.parse(JSON.stringify(records));
  assert.deepEqual(stored, expected, 'two flips restore the original record');
  assert.equal(stored[0].favorite, false);
  dom.window.close();
});

test('a missing id or a non-string id writes nothing and returns false', async () => {
  const storage = makeStorage(JSON.stringify(records));
  const dom = await boot(storage);
  const api = dom.window.Rawabit;
  const before = storage.getItem(KEY);

  for (const id of ['missing', 'A', '', 1, undefined, null]) {
    assert.equal(api.toggleFavoriteById(id), false, String(id) + ' is not a stored id');
  }
  assert.equal(storage.getItem(KEY), before, 'stored bytes are unchanged');
  assert.deepEqual(storage.setCalls, [], 'no rejected call reached setItem');
  assert.deepEqual(JSON.parse(JSON.stringify(api.loadLinks())), records);
  dom.window.close();
});

test('an invalid stored array or an invalid record writes nothing', async () => {
  const badJson = makeStorage('{not json');
  const badPage = await boot(badJson);
  assert.equal(badPage.window.Rawabit.toggleFavoriteById('a'), false);
  assert.deepEqual(badJson.setCalls, []);
  badPage.window.close();

  const broken = JSON.parse(JSON.stringify(records));
  delete broken[0].note;
  const badRecord = makeStorage(JSON.stringify(broken));
  const badRecordPage = await boot(badRecord);
  assert.equal(badRecordPage.window.Rawabit.toggleFavoriteById('a'), false);
  assert.deepEqual(badRecord.setCalls, []);
  badRecordPage.window.close();
});

test('a failed setItem returns false and stores no partial change', async () => {
  const raw = JSON.stringify(records);
  const attempts = [];
  const storage = {
    getItem(key) {
      return key === KEY ? raw : null;
    },
    setItem(key, value) {
      attempts.push([key, String(value)]);
      throw new Error('storage is full');
    }
  };
  const dom = await boot(storage);

  assert.equal(dom.window.Rawabit.toggleFavoriteById('a'), false);
  assert.equal(attempts.length, 1, 'saveLinks attempted one write');
  assert.equal(storage.getItem(KEY), raw);
  dom.window.close();
});
