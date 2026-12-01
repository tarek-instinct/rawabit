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

function record(id, url, tags) {
  return {
    id,
    url,
    title: 'عنوان ' + id,
    note: 'ملاحظة ' + id,
    tags,
    favorite: id === 'b2',
    createdAt: '2026-01-0' + id.slice(-1) + 'T00:00:00.000Z'
  };
}

const first = record('a1', 'https://Example.com/Path', ['عمل']);
const second = record('b2', '  http://example.com/two  ', []);

test('serializeLinks returns pretty JSON identical to loadLinks and writes nothing', async () => {
  const raw = JSON.stringify([first, second]);
  const storage = makeStorage(raw);
  const { dom, errors } = await boot(storage);
  const serializeLinks = dom.window.Rawabit.serializeLinks;
  assert.equal(typeof serializeLinks, 'function');

  const result = serializeLinks();
  const links = dom.window.Rawabit.loadLinks();
  assert.equal(typeof result.json, 'string');
  assert.equal(result.json, JSON.stringify(links, null, 2), 'same array as loadLinks');
  assert.deepEqual(JSON.parse(JSON.stringify(JSON.parse(result.json))),
    JSON.parse(JSON.stringify(links)));
  assert.equal(result.count, 2);
  assert.equal(result.excluded, 0);
  assert.deepEqual(Object.keys(JSON.parse(result.json)[0]),
    ['id', 'url', 'title', 'note', 'tags', 'favorite', 'createdAt']);
  assert.equal(JSON.parse(result.json)[0].url, 'https://Example.com/Path',
    'the URL is kept exactly as typed after trimming');
  assert.equal(JSON.parse(result.json)[1].url, '  http://example.com/two  ');
  assert.equal(storage.getItem(KEY), raw, 'serialisation is read-only');
  assert.deepEqual(storage.setCalls, []);
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('serializeLinks yields a valid empty array for empty or missing storage', async () => {
  for (const raw of [undefined, null, JSON.stringify([])]) {
    const storage = makeStorage(raw);
    const { dom, errors } = await boot(storage);
    const result = dom.window.Rawabit.serializeLinks();

    assert.equal(result.json, JSON.stringify([], null, 2));
    assert.deepEqual(JSON.parse(result.json), []);
    assert.equal(result.count, 0);
    assert.equal(result.excluded, 0);
    assert.deepEqual(storage.setCalls, []);
    assert.deepEqual(errors, []);
    dom.window.close();
  }
});

test('serializeLinks keeps normalized legacy tags in canonical field order', async () => {
  const untagged = { ...first, tags: undefined };
  const mixed = { ...second, tags: ['ok', 5, 'ثاني'] };
  delete untagged.tags;
  const storage = makeStorage(JSON.stringify([untagged, mixed]));
  const { dom, errors } = await boot(storage);
  const raw = storage.getItem(KEY);

  const result = dom.window.Rawabit.serializeLinks();
  const exported = JSON.parse(result.json);

  assert.equal(result.count, 2);
  assert.equal(result.excluded, 0);
  assert.deepEqual(exported[0].tags, [], 'missing tags become an empty array');
  assert.deepEqual(exported[1].tags, ['ok', 'ثاني'], 'non-string tags are filtered in memory');
  for (const entry of exported) {
    assert.deepEqual(Object.keys(entry),
      ['id', 'url', 'title', 'note', 'tags', 'favorite', 'createdAt']);
  }
  assert.equal(storage.getItem(KEY), raw, 'normalisation never writes storage');
  assert.deepEqual(storage.setCalls, []);
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('serializeLinks reports records still invalid after normalization instead of dropping them silently', async () => {
  const broken = { ...first, favorite: 'yes', tags: ['ok', 5] };
  const storage = makeStorage(JSON.stringify([second, broken, null]));
  const { dom, errors } = await boot(storage);
  const raw = storage.getItem(KEY);

  const result = dom.window.Rawabit.serializeLinks();
  const exported = JSON.parse(result.json);

  assert.equal(result.count, 1, 'only the valid record is exported');
  assert.equal(result.excluded, 2, 'the two malformed records are counted');
  assert.deepEqual(exported, [JSON.parse(JSON.stringify(dom.window.Rawabit.loadLinks()[0]))]);
  assert.equal(typeof result.json, 'string');
  assert.equal(storage.getItem(KEY), raw);
  assert.deepEqual(storage.setCalls, []);
  assert.deepEqual(errors, []);
  dom.window.close();
});
