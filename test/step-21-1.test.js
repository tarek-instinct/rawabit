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

function record(id, title, tags, favorite) {
  return {
    id,
    url: 'https://example.com/' + id,
    title,
    note: 'ملاحظة ' + id,
    tags,
    favorite: favorite === true,
    createdAt: '2026-0' + id.length + '-01T00:00:00.000Z'
  };
}

function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

const a = record('a', 'الأول', ['عمل', 'برمجة', 'عمل'], true);
const b = record('b', 'الثاني', ['عمل'], false);
const c = record('c', 'الثالث', ['منزل'], false);
const d = record('d', 'الرابع', [], false);

test('renameTag replaces the tag in every record, de-duplicates and writes once', async () => {
  const storage = makeStorage(JSON.stringify([a, b, c, d]));
  const { dom, errors } = await boot(storage);
  const api = dom.window.Rawabit;
  const rawBefore = storage.getItem(KEY);

  assert.equal(typeof api.renameTag, 'function', 'the helper is exported');
  assert.equal(api.renameTag('عمل', '  وسم جديد  '), true);
  assert.equal(storage.setCalls.length, 1, 'exactly one write');
  assert.equal(storage.setCalls[0][0], KEY);

  const stored = JSON.parse(storage.getItem(KEY));
  assert.deepEqual(stored, [
    { ...a, tags: ['وسم جديد', 'برمجة'] },
    { ...b, tags: ['وسم جديد'] },
    c,
    d
  ], 'only the renamed tag changed and duplicates are dropped');
  for (const item of stored) {
    assert.deepEqual(Object.keys(item),
      ['id', 'url', 'title', 'note', 'tags', 'favorite', 'createdAt']);
  }
  assert.deepEqual(plain(api.loadLinks()), stored, 'the stored list is what loadLinks returns');
  assert.notEqual(storage.getItem(KEY), rawBefore);
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('a new name already present in the same link is not duplicated', async () => {
  const storage = makeStorage(JSON.stringify([record('a', 'الأول', ['عمل', 'هدف', 'عمل'])]));
  const { dom, errors } = await boot(storage);

  assert.equal(dom.window.Rawabit.renameTag('عمل', 'هدف'), true);
  assert.deepEqual(JSON.parse(storage.getItem(KEY))[0].tags, ['هدف']);
  assert.equal(storage.setCalls.length, 1);
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('empty, whitespace, multi-value or missing inputs and an absent old tag reject with no write', async () => {
  const raw = JSON.stringify([a, b]);
  const storage = makeStorage(raw);
  const { dom, errors } = await boot(storage);
  const api = dom.window.Rawabit;

  for (const [oldTag, newTag] of [
    ['عمل', ''],
    ['عمل', '   '],
    ['عمل', 'أول، ثاني'],
    ['عمل', null],
    ['   ', 'جديد'],
    ['غير موجود', 'جديد'],
    [null, 'جديد']
  ]) {
    assert.equal(api.renameTag(oldTag, newTag), false,
      'rejects ' + JSON.stringify([oldTag, newTag]));
  }
  assert.equal(storage.getItem(KEY), raw, 'stored bytes are untouched');
  assert.deepEqual(storage.setCalls, [], 'invalid input never writes');
  assert.deepEqual(plain(api.loadLinks()), [a, b]);
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('renaming a tag also normalizes legacy malformed tag entries in the one write', async () => {
  const legacy = { ...record('old', 'القديم', ['عمل', 5, 'منزل']), note: 'ملاحظة قديمة' };
  const storage = makeStorage(JSON.stringify([legacy, b]));
  const { dom, errors } = await boot(storage);
  const api = dom.window.Rawabit;

  assert.deepEqual(plain(api.loadLinks()[0].tags), ['عمل', 'منزل']);
  assert.equal(api.renameTag('عمل', 'شغل'), true);

  const stored = JSON.parse(storage.getItem(KEY));
  assert.equal(storage.setCalls.length, 1);
  assert.equal(stored.length, 2, 'no record was dropped');
  assert.deepEqual(stored[0], { ...legacy, tags: ['شغل', 'منزل'] });
  assert.deepEqual(stored[1], { ...b, tags: ['شغل'] });
  assert.deepEqual(errors, []);
  dom.window.close();
});
