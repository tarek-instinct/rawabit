const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM, VirtualConsole } = require('jsdom');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const js = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
const STORAGE_KEY = 'rawabit.links';

function makeStorage(stored) {
  const map = Object.create(null);
  const setCalls = [];
  if (stored !== undefined) map[STORAGE_KEY] = stored;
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

function throwingStorage() {
  return {
    get setCalls() {
      return [];
    },
    getItem() {
      throw new Error('storage is blocked');
    },
    setItem() {
      throw new Error('storage is blocked');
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
      if (storage) {
        Object.defineProperty(window, 'localStorage', { value: storage, configurable: true });
      }
    }
  });
  for (let i = 0; i < 100 && dom.window.document.documentElement.dataset.appReady !== 'true'; i++) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.equal(dom.window.document.documentElement.dataset.appReady, 'true');
  assert.deepEqual(errors, [], 'app.js raised no jsdom error');
  return dom;
}

function record(id, title, url, createdAt) {
  return {
    id,
    url,
    title,
    note: '',
    tags: [],
    favorite: false,
    createdAt
  };
}

test('init renders every stored record once, newest createdAt first, without writing storage', async () => {
  const older = record('old', 'الأقدم', 'https://example.com/old', '2026-01-01T00:00:00.000Z');
  const newer = record('new', 'الأحدث', 'http://example.com/new', '2026-06-01T00:00:00.000Z');
  const storage = makeStorage(JSON.stringify([older, newer]));
  const dom = await boot(storage);
  const doc = dom.window.document;
  const items = doc.querySelectorAll('#links-list > li');

  assert.equal(items.length, 2, 'one card per stored link');
  assert.equal(items.length, JSON.parse(JSON.stringify(dom.window.Rawabit.loadLinks())).length);
  assert.equal(items[0].querySelector('a').textContent, 'الأحدث');
  assert.equal(items[0].querySelector('a').getAttribute('href'), 'http://example.com/new');
  assert.equal(items[1].querySelector('a').textContent, 'الأقدم');
  assert.equal(items[1].querySelector('a').getAttribute('href'), 'https://example.com/old');
  assert.deepEqual(storage.setCalls, [], 'rendering never called setItem');
  dom.window.close();
});

test('missing, empty, corrupt and throwing storage render an empty list with no writes', async () => {
  const cases = [
    makeStorage(),
    makeStorage('[]'),
    makeStorage('{not json'),
    makeStorage('{"url":"https://example.com"}'),
    throwingStorage()
  ];
  for (const storage of cases) {
    const dom = await boot(storage);
    assert.equal(dom.window.document.querySelectorAll('#links-list > li').length, 0);
    assert.deepEqual(storage.setCalls, []);
    dom.window.close();
  }
});

test('renderLinks is exported and renders into the existing list without writing', async () => {
  const storage = makeStorage(JSON.stringify([record('a', 'عنوان', 'javascript:alert(1)', '2026-01-01T00:00:00.000Z')]));
  const dom = await boot(storage);
  const api = dom.window.Rawabit;
  assert.equal(typeof api.renderLinks, 'function');

  const before = storage.getItem(STORAGE_KEY);
  api.renderLinks(api.loadLinks());
  const link = dom.window.document.querySelector('#links-list > li > a');
  assert.equal(link.textContent, 'عنوان');
  assert.equal(link.hasAttribute('href'), false, 'an unsafe url gets no href');
  assert.equal(storage.getItem(STORAGE_KEY), before, 'storage bytes are unchanged');
  assert.deepEqual(storage.setCalls, []);
  dom.window.close();
});
