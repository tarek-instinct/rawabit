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

function record(id) {
  return {
    id: id,
    url: 'https://Example.com/' + id,
    title: 'عنوان ' + id,
    note: 'ملاحظة ' + id,
    tags: ['عمل'],
    favorite: id === 'b2',
    createdAt: '2026-01-01T00:00:00.000Z'
  };
}

test('parseImport rejects malformed text and non-arrays without writing', async () => {
  const storage = makeStorage(JSON.stringify([record('a1')]));
  const { dom, errors } = await boot(storage);
  const parseImport = dom.window.Rawabit.parseImport;
  assert.equal(typeof parseImport, 'function');
  const raw = storage.getItem(KEY);

  for (const text of ['', '{not json', 'undefined', 'null', '{}', '"text"', '12']) {
    assert.equal(parseImport(text), null, 'rejected: ' + text);
  }
  assert.equal(parseImport(null), null);
  assert.equal(parseImport(undefined), null);

  assert.equal(storage.getItem(KEY), raw);
  assert.deepEqual(storage.setCalls, []);
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('parseImport rejects a file when any record is invalid, all or nothing', async () => {
  const storage = makeStorage(JSON.stringify([record('a1')]));
  const { dom, errors } = await boot(storage);
  const parseImport = dom.window.Rawabit.parseImport;
  const valid = record('a1');
  const invalid = [
    null,
    42,
    'text',
    [],
    { ...valid, id: '' },
    { ...valid, id: undefined },
    { ...valid, url: 5 },
    { ...valid, url: 'javascript:alert(1)' },
    { ...valid, url: 'data:text/html,<script>alert(1)</script>' },
    { ...valid, url: 'ftp://example.com/file' },
    { ...valid, url: 'example.com/path' },
    { ...valid, url: '   ' },
    { ...valid, title: null },
    { ...valid, note: [] },
    { ...valid, favorite: 'yes' },
    { ...valid, createdAt: 7 }
  ];

  for (const bad of invalid) {
    const parsed = parseImport(JSON.stringify([valid, bad]));
    assert.equal(parsed, null, 'whole file rejected for ' + JSON.stringify(bad));
  }
  assert.equal(storage.setCalls.length, 0);
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('parseImport returns normalized valid records in canonical order and trims URLs', async () => {
  const storage = makeStorage();
  const { dom, errors } = await boot(storage);
  const parseImport = dom.window.Rawabit.parseImport;
  const first = { ...record('a1'), tags: ['ok', 5, 'ثاني'] };
  const second = { ...record('b2'), tags: undefined, url: '  https://Example.com/Path  ' };
  delete second.tags;
  const third = { ...record('c3'), tags: 'عمل' };

  const result = parseImport(JSON.stringify([first, second, third]));

  assert.equal(Array.isArray(result), true);
  assert.equal(result.length, 3);
  for (const entry of result) {
    assert.equal(dom.window.Rawabit.isValidRecord(entry), true);
    assert.deepEqual(Object.keys(entry),
      ['id', 'url', 'title', 'note', 'tags', 'favorite', 'createdAt']);
  }
  assert.deepEqual(JSON.parse(JSON.stringify(result[0].tags)), ['ok', 'ثاني']);
  assert.deepEqual(JSON.parse(JSON.stringify(result[1].tags)), []);
  assert.deepEqual(JSON.parse(JSON.stringify(result[2].tags)), [], 'a string tag field is normalized');
  assert.equal(result[1].url, 'https://Example.com/Path');
  assert.deepEqual(JSON.parse(JSON.stringify(parseImport('[]'))), []);
  assert.equal(storage.getItem(KEY), null);
  assert.deepEqual(storage.setCalls, []);
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('an exported backup round-trips through parseImport unchanged', async () => {
  const original = { ...record('a1'), tags: ['ok', 5] };
  const storage = makeStorage(JSON.stringify([original]));
  const { dom, errors } = await boot(storage);
  const exported = dom.window.Rawabit.serializeLinks();
  const imported = dom.window.Rawabit.parseImport(exported.json);

  assert.deepEqual(JSON.parse(JSON.stringify(imported)),
    JSON.parse(JSON.stringify(dom.window.Rawabit.loadLinks())));
  assert.equal(imported.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(imported[0].tags)), ['ok']);
  assert.equal(storage.getItem(KEY), JSON.stringify([original]), 'import stays read-only');
  assert.deepEqual(storage.setCalls, []);
  assert.deepEqual(errors, []);
  dom.window.close();
});
