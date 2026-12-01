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

function record(id, overrides) {
  return Object.assign({
    id: id,
    url: 'https://example.com/' + id,
    title: 'عنوان ' + id,
    note: 'ملاحظة ' + id,
    tags: ['عمل'],
    favorite: false,
    createdAt: '2026-01-01T00:00:00.000Z'
  }, overrides || {});
}

function chooseFile(dom, name, contents) {
  const input = dom.window.document.getElementById('import-file');
  const file = new dom.window.File([contents], name, { type: 'application/json' });
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  return input;
}

async function importFile(dom, name, contents) {
  const input = chooseFile(dom, name, contents);
  const result = await dom.window.Rawabit.handleImportChange({ currentTarget: input });
  return { result, input };
}

test('the RTL shell has a labelled Arabic JSON file input wired into init', async () => {
  const storage = makeStorage();
  const { dom, errors } = await boot(storage);
  const doc = dom.window.document;
  const input = doc.getElementById('import-file');

  assert.equal(doc.documentElement.lang, 'ar');
  assert.equal(doc.documentElement.dir, 'rtl');
  assert.ok(input, 'file input exists');
  assert.equal(input.type, 'file');
  assert.match(input.getAttribute('accept'), /json/i);
  const label = doc.querySelector('label[for="import-file"]');
  assert.ok(label, 'a label points at the file input');
  assert.match(label.textContent, ARABIC);
  assert.match(input.getAttribute('aria-label'), ARABIC);

  const file = new dom.window.File([JSON.stringify([record('a1')])], 'links.json',
    { type: 'application/json' });
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  input.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
  for (let i = 0; i < 100 && storage.setCalls.length === 0; i++) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.equal(storage.setCalls.length, 1, 'the init listener performs the import');
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('importing a JSON file merges records with one write and Arabic success', async () => {
  const existing = record('a1');
  const storage = makeStorage(JSON.stringify([existing]));
  const { dom, errors } = await boot(storage);
  const doc = dom.window.document;
  const incoming = record('b2', {
    url: ' https://Example.com/Imported ',
    tags: ['ثاني'],
    favorite: true
  });
  const expected = { ...incoming, url: 'https://Example.com/Imported' };

  const { result, input } = await importFile(dom, 'links.json', JSON.stringify([incoming]));

  assert.equal(result, true);
  assert.equal(doc.getElementById('error-message').textContent, '');
  assert.match(doc.getElementById('status-message').textContent, /تم استيراد 1/);
  assert.match(doc.getElementById('status-message').textContent, ARABIC);
  assert.equal(input.value, '', 'the file field is cleared for a second pick');
  assert.equal(storage.setCalls.length, 1, 'exactly one write');
  assert.equal(storage.getItem(KEY), JSON.stringify([existing, expected]));
  assert.deepEqual(JSON.parse(storage.getItem(KEY)), [existing, expected]);
  const stored = JSON.parse(storage.getItem(KEY));
  assert.equal(stored[1].url, 'https://Example.com/Imported', 'URL trimmed on import');
  assert.deepEqual(Object.keys(stored[1]),
    ['id', 'url', 'title', 'note', 'tags', 'favorite', 'createdAt']);
  const titles = Array.from(doc.querySelectorAll('#links-list > li > a'), (a) => a.textContent);
  assert.deepEqual(new Set(titles), new Set(['عنوان a1', 'عنوان b2']), 'list refreshed');
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('empty and oversized files show Arabic errors, write nothing and clear the field', async () => {
  const storage = makeStorage(JSON.stringify([record('a1')]));
  const { dom, errors } = await boot(storage);
  const doc = dom.window.document;
  const raw = storage.getItem(KEY);

  const empty = await importFile(dom, 'empty.json', '');
  assert.equal(empty.result, false);
  assert.match(doc.getElementById('error-message').textContent, ARABIC);
  assert.equal(doc.getElementById('status-message').textContent, '');
  assert.equal(empty.input.value, '');
  assert.deepEqual(storage.setCalls, []);

  const big = await importFile(dom, 'big.json', 'x'.repeat(1024 * 1024 + 1));
  assert.equal(big.result, false);
  assert.match(doc.getElementById('error-message').textContent, ARABIC);
  assert.equal(big.input.value, '');
  assert.equal(storage.getItem(KEY), raw);
  assert.deepEqual(storage.setCalls, []);
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('an exported backup imports into an empty store with normalized legacy tags', async () => {
  const legacy = record('a1', { tags: ['ok', 5, 'ثاني'] });
  const source = makeStorage(JSON.stringify([legacy]));
  const sourceDom = (await boot(source)).dom;
  const backup = sourceDom.window.Rawabit.serializeLinks().json;
  sourceDom.window.close();

  const storage = makeStorage();
  const { dom, errors } = await boot(storage);
  const { result } = await importFile(dom, 'backup.json', backup);

  assert.equal(result, true);
  assert.equal(storage.setCalls.length, 1);
  const stored = JSON.parse(storage.getItem(KEY));
  assert.equal(stored.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(dom.window.Rawabit.loadLinks())), stored);
  assert.deepEqual(stored[0].tags, ['ok', 'ثاني']);
  assert.match(dom.window.document.getElementById('status-message').textContent, ARABIC);
  assert.deepEqual(errors, []);
  dom.window.close();
});
