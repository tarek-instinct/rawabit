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

function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

test('collectTags returns unique string tags in first-seen order and writes nothing', async () => {
  const storage = makeStorage();
  const { dom, errors } = await boot(storage);
  const api = dom.window.Rawabit;
  const records = [
    record('a', 'أ', ['عمل', 'برمجة', 'عمل']),
    record('b', 'ب', ['برمجة', 'منزل']),
    record('c', 'ج', ['عمل'])
  ];

  assert.equal(typeof api.collectTags, 'function', 'the helper is exported');
  assert.equal(api.saveLinks(records), true, 'seeded through saveLinks');
  const afterSeed = storage.getItem(KEY);
  const writesAfterSeed = storage.setCalls.length;

  assert.deepEqual(plain(api.collectTags()), ['عمل', 'برمجة', 'منزل']);
  assert.equal(storage.getItem(KEY), afterSeed, 'collecting tags changed no stored bytes');
  assert.equal(storage.setCalls.length, writesAfterSeed, 'collecting tags wrote nothing');
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('case variants stay distinct and malformed records or tag entries are ignored', async () => {
  const storage = makeStorage();
  const { dom, errors } = await boot(storage);
  const api = dom.window.Rawabit;

  assert.equal(api.saveLinks([
    record('a', 'أ', ['Tag', 'tag', 'TAG']),
    record('b', 'ب', ['ok'])
  ]), true);
  assert.deepEqual(plain(api.collectTags()), ['Tag', 'tag', 'TAG', 'ok'],
    'same tag with different case stays a separate tag');

  const malformed = [
    null,
    'not a record',
    7,
    ['array record'],
    { id: 'no-tags' },
    record('bad', 'سيء', ['ok', 5, null, {}, ['nested'], 'ok'])
  ];
  assert.deepEqual(plain(api.collectTags(malformed)), ['ok'],
    'non-object records, missing tag arrays and non-string entries are skipped');
  assert.equal(storage.setCalls.length, 1, 'only the seed wrote');
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('empty, corrupt or non-array storage gives an empty tag list with no writes', async () => {
  for (const raw of [undefined, '{not json', '[]', '{"tags":["عمل"]}', 'null']) {
    const storage = makeStorage(raw);
    const { dom, errors } = await boot(storage);
    assert.deepEqual(plain(dom.window.Rawabit.collectTags()), []);
    assert.deepEqual(storage.setCalls, []);
    assert.deepEqual(errors, []);
    dom.window.close();
  }
});
