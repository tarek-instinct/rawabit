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

function legacy(tags) {
  return {
    id: 'old-1',
    url: 'https://example.com/old',
    title: 'القديم',
    note: 'ملاحظة قديمة',
    tags: tags,
    favorite: true,
    createdAt: '2026-01-01T00:00:00.000Z'
  };
}

function submitForm(dom, values) {
  const doc = dom.window.document;
  for (const [name, value] of Object.entries(values)) doc.getElementById(name).value = value;
  doc.getElementById('add-link-form').dispatchEvent(
    new dom.window.Event('submit', { bubbles: true, cancelable: true })
  );
}

function cards(dom) {
  return Array.from(dom.window.document.querySelectorAll('#links-list > li'),
    (item) => item.querySelector('a').textContent);
}

test('a legacy record with tags ["ok", 5] no longer blocks adding a link', async () => {
  const original = legacy(['ok', 5]);
  const raw = JSON.stringify([original]);
  const storage = makeStorage(raw);
  const { dom, errors } = await boot(storage);
  const doc = dom.window.document;

  assert.equal(storage.getItem(KEY), raw, 'reading legacy data wrote nothing');
  assert.equal(storage.setCalls.length, 0);
  assert.deepEqual(JSON.parse(JSON.stringify(dom.window.Rawabit.loadLinks()[0].tags)), ['ok']);

  submitForm(dom, {
    url: 'https://example.com/new',
    title: 'جديد',
    note: '',
    tags: 'وسم'
  });

  assert.equal(doc.getElementById('error-message').textContent, '', 'no save error is shown');
  assert.match(doc.querySelector('[role="status"]').textContent, /تمت إضافة/);
  assert.equal(storage.setCalls.length, 1, 'exactly one write happened');
  const stored = JSON.parse(storage.getItem(KEY));
  assert.equal(stored.length, 2);
  assert.deepEqual(stored[0], { ...original, tags: ['ok'] }, 'the old record survives with clean tags');
  assert.deepEqual(Object.keys(stored[0]),
    ['id', 'url', 'title', 'note', 'tags', 'favorite', 'createdAt'], 'canonical field order kept');
  assert.equal(stored[1].title, 'جديد');
  assert.deepEqual(stored[1].tags, ['وسم']);
  assert.deepEqual(new Set(cards(dom)), new Set(['القديم', 'جديد']));
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('null, object, number and array tag entries are dropped while string tags remain', async () => {
  const original = legacy(['ok', null, {}, 5, 'ثاني', true, ['nested'], '']);
  const storage = makeStorage(JSON.stringify([original]));
  const { dom, errors } = await boot(storage);

  assert.deepEqual(JSON.parse(JSON.stringify(dom.window.Rawabit.loadLinks()[0].tags)),
    ['ok', 'ثاني', '']);

  submitForm(dom, { url: 'https://example.com/new', title: 'جديد', note: '', tags: '' });

  assert.equal(storage.setCalls.length, 1);
  const stored = JSON.parse(storage.getItem(KEY));
  assert.equal(stored.length, 2);
  assert.deepEqual(stored[0].tags, ['ok', 'ثاني', '']);
  assert.equal(stored[0].id, 'old-1');
  assert.equal(stored[0].favorite, true);
  assert.equal(dom.window.document.getElementById('error-message').textContent, '');
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('editing a legacy record with mixed tags succeeds and keeps its id, favorite and createdAt', async () => {
  const original = legacy(['ok', 5]);
  const storage = makeStorage(JSON.stringify([original]));
  const { dom, errors } = await boot(storage);
  const doc = dom.window.document;

  const editButton = Array.from(doc.querySelectorAll('#links-list button.link-edit'))
    .find((button) => button.getAttribute('data-id') === 'old-1');
  assert.ok(editButton);
  editButton.click();
  assert.equal(doc.getElementById('tags').value, 'ok');
  assert.equal(doc.getElementById('submit-button').textContent, 'حفظ التعديل');

  submitForm(dom, {
    url: 'https://example.com/old',
    title: 'القديم معدّل',
    note: 'ملاحظة جديدة',
    tags: 'أول، ثاني'
  });

  assert.equal(doc.getElementById('error-message').textContent, '');
  assert.match(doc.querySelector('[role="status"]').textContent, /تم حفظ التعديل/);
  assert.equal(storage.setCalls.length, 1);
  const stored = JSON.parse(storage.getItem(KEY));
  assert.deepEqual(stored, [{
    id: 'old-1',
    url: 'https://example.com/old',
    title: 'القديم معدّل',
    note: 'ملاحظة جديدة',
    tags: ['أول', 'ثاني'],
    favorite: true,
    createdAt: '2026-01-01T00:00:00.000Z'
  }]);
  assert.match(storage.getItem(KEY), ARABIC);
  assert.deepEqual(errors, []);
  dom.window.close();
});
