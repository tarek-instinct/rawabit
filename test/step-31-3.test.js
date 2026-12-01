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
      if (throwOnWrite) throw new Error('storage write failed');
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

async function importFile(dom, contents) {
  const input = dom.window.document.getElementById('import-file');
  const file = new dom.window.File([contents], 'links.json', { type: 'application/json' });
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  return {
    result: await dom.window.Rawabit.handleImportChange({ currentTarget: input }),
    input
  };
}

test('an invalid file reports an Arabic error and leaves links untouched', async () => {
  const existing = record('a1');
  const raw = JSON.stringify([existing]);
  const storage = makeStorage(raw);
  const { dom, errors } = await boot(storage);
  const doc = dom.window.document;

  for (const text of ['{not json', '{"id":"a1"}', JSON.stringify([{ ...existing, favorite: 'yes' }])]) {
    const { result, input } = await importFile(dom, text);
    assert.equal(result, false);
    const error = doc.getElementById('error-message').textContent;
    assert.match(error, ARABIC);
    assert.match(error, /غير صالح/);
    assert.equal(doc.getElementById('status-message').textContent, '');
    assert.equal(input.value, '', 'the field is cleared after a failure too');
    assert.equal(storage.getItem(KEY), raw);
    assert.deepEqual(storage.setCalls, []);
  }
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('duplicate ids are skipped without overwriting stored records', async () => {
  const edited = record('a1', { title: 'العنوان المعدل من المستخدم' });
  const storage = makeStorage(JSON.stringify([edited]));
  const { dom, errors } = await boot(storage);
  const doc = dom.window.document;
  const imported = record('b2', { title: 'مستورد جديد' });
  const clash = record('a1', { title: 'محاولة bookkeeping' });
  const duplicateInFile = record('b2', { title: 'نسخة مكررة' });

  const { result } = await importFile(dom,
    JSON.stringify([clash, imported, duplicateInFile]));

  assert.equal(result, true);
  assert.equal(doc.getElementById('error-message').textContent, '');
  const status = doc.getElementById('status-message').textContent;
  assert.match(status, /تم استيراد 1/);
  assert.match(status, /تم تخطي 2/);
  assert.match(status, ARABIC);
  assert.equal(storage.setCalls.length, 1, 'one write on success');
  const stored = JSON.parse(storage.getItem(KEY));
  assert.deepEqual(stored, [edited, imported], 'existing edits are never overwritten');
  assert.equal(stored[0].title, 'العنوان المعدل من المستخدم');
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('a failed save shows an Arabic error and does not change the store', async () => {
  const existing = record('a1');
  const raw = JSON.stringify([existing]);
  const storage = makeStorage(raw, true);
  const { dom, errors } = await boot(storage);
  const doc = dom.window.document;

  const { result } = await importFile(dom, JSON.stringify([record('b2')]));

  assert.equal(result, false);
  assert.match(doc.getElementById('error-message').textContent, ARABIC);
  assert.match(doc.getElementById('error-message').textContent, /تعذر حفظ/);
  assert.equal(doc.getElementById('status-message').textContent, '');
  assert.equal(storage.getItem(KEY), raw, 'no partial write');
  assert.equal(storage.setCalls.length, 1, 'a single failed write was attempted');
  const titles = Array.from(doc.querySelectorAll('#links-list > li > a'), (a) => a.textContent);
  assert.deepEqual(titles, ['عنوان a1'], 'the visible list still matches storage');
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('unreadable storage is an error instead of an empty successful import', async () => {
  const storage = makeStorage('{not json');
  const { dom, errors } = await boot(storage);
  const doc = dom.window.document;

  const { result } = await importFile(dom, JSON.stringify([record('b2')]));

  assert.equal(result, false);
  assert.match(doc.getElementById('error-message').textContent, ARABIC);
  assert.match(doc.getElementById('error-message').textContent, /تالفة/);
  assert.equal(doc.getElementById('status-message').textContent, '');
  assert.deepEqual(storage.setCalls, []);
  assert.equal(storage.getItem(KEY), '{not json');
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('a successful import refreshes the list, tag controls and active search', async () => {
  const storage = makeStorage(JSON.stringify([record('a1')]));
  const { dom, errors } = await boot(storage);
  const doc = dom.window.document;
  const search = doc.getElementById('search-input');
  search.value = 'مستورد';
  search.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  assert.equal(doc.querySelectorAll('#links-list > li').length, 0, 'search hides the old link');

  const { result } = await importFile(dom, JSON.stringify([
    record('b2', { title: 'رابط مستورد', tags: ['جديد'] }),
    record('c3', { title: 'لا يطابق البحث', tags: ['آخر'] })
  ]));

  assert.equal(result, true);
  const titles = Array.from(doc.querySelectorAll('#links-list > li > a'), (a) => a.textContent);
  assert.deepEqual(titles, ['رابط مستورد'], 'only search matches are rendered');
  const tags = Array.from(doc.querySelectorAll('#tag-controls > button'),
    (button) => button.textContent);
  assert.ok(tags.some((text) => text.includes('جديد')), 'new tags appear in the controls');
  assert.equal(storage.setCalls.length, 1);
  assert.deepEqual(errors, []);
  dom.window.close();
});
