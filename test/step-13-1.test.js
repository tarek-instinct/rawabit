const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM, VirtualConsole } = require('jsdom');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const js = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
const KEY = 'rawabit.links';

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

function record(id, title, url, createdAt) {
  return { id, url, title, note: '', tags: [], favorite: false, createdAt };
}

const first = record('a', 'الأول', 'https://example.com/a', '2026-01-01T00:00:00.000Z');
const middle = {
  ...record('b', 'الأوسط', 'https://Example.com/Path', '2026-02-01T00:00:00.000Z'),
  note: 'ملاحظة',
  tags: ['عمل'],
  favorite: true
};
const last = record('c', 'الأخير', 'https://example.com/c', '2026-03-01T00:00:00.000Z');

test('deleteLinkById removes only the middle record with one write and keeps the others byte for byte', async () => {
  const storage = makeStorage(JSON.stringify([first, middle, last]));
  const dom = await boot(storage);
  const api = dom.window.Rawabit;

  assert.equal(typeof api.deleteLinkById, 'function');
  assert.equal(api.deleteLinkById('b'), true);

  assert.equal(storage.setCalls.length, 1, 'exactly one write');
  assert.equal(storage.setCalls[0][0], KEY);
  const stored = JSON.parse(storage.setCalls[0][1]);
  assert.deepEqual(stored, [first, last], 'order and all seven fields of the survivors are unchanged');
  assert.deepEqual(JSON.parse(JSON.stringify(stored)), [first, last]);
  assert.equal(stored.length, 2);
  assert.deepEqual(JSON.parse(JSON.stringify(api.loadLinks())), [first, last]);
  dom.window.close();
});

test('a missing id, a number and a differently cased id write nothing', async () => {
  const storage = makeStorage(JSON.stringify([first, middle, last]));
  const dom = await boot(storage);
  const api = dom.window.Rawabit;
  const before = storage.getItem(KEY);

  for (const id of ['missing', 'B', '', 1, undefined, null]) {
    assert.equal(api.deleteLinkById(id), false, `${String(id)} is not a stored id`);
  }
  assert.equal(storage.getItem(KEY), before, 'the stored text is byte-identical');
  assert.deepEqual(storage.setCalls, [], 'no rejected call reached setItem');
  assert.deepEqual(JSON.parse(JSON.stringify(api.loadLinks())), [first, middle, last]);
  dom.window.close();
});

test('corrupt JSON is treated as no links: no delete and no write', async () => {
  const storage = makeStorage('{not json');
  const dom = await boot(storage);
  const api = dom.window.Rawabit;
  const before = storage.getItem(KEY);

  assert.equal(api.deleteLinkById('b'), false);
  assert.equal(storage.getItem(KEY), before);
  assert.deepEqual(storage.setCalls, []);
  dom.window.close();
});

test('a failed setItem makes deleteLinkById return false without a stored change', async () => {
  const raw = JSON.stringify([first, middle, last]);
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

  assert.equal(dom.window.Rawabit.deleteLinkById('b'), false);
  assert.equal(attempts.length, 1, 'saveLinks attempted one write');
  assert.equal(storage.getItem(KEY), raw, 'no partial change was stored');
  dom.window.close();
});

test('deleting the first, the last and then the remaining record leaves an empty array', async () => {
  const storage = makeStorage(JSON.stringify([first, middle, last]));
  const dom = await boot(storage);
  const api = dom.window.Rawabit;

  assert.equal(api.deleteLinkById('a'), true);
  assert.equal(api.deleteLinkById('c'), true);
  assert.equal(api.deleteLinkById('b'), true);
  assert.equal(storage.setCalls.length, 3);
  assert.deepEqual(JSON.parse(storage.getItem(KEY)), []);
  assert.equal(api.deleteLinkById('b'), false, 'a second delete of the same id is harmless');
  assert.equal(storage.setCalls.length, 3, 'no extra write');
  dom.window.close();
});
