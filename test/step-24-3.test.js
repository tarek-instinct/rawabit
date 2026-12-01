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
const WARNING = /محفوظ مسبقاً/;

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

function throwingStorage(raw) {
  const setCalls = [];
  return {
    get setCalls() {
      return setCalls.slice();
    },
    getItem() {
      return raw;
    },
    setItem(key, value) {
      setCalls.push([key, String(value)]);
      throw new Error('storage is full');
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

function record(id, url, title) {
  return {
    id,
    url,
    title,
    note: '',
    tags: [],
    favorite: false,
    createdAt: '2026-01-0' + id.slice(-1) + 'T00:00:00.000Z'
  };
}

const first = record('a1', 'https://example.com/one', 'الأول');
const second = record('b2', 'https://example.com/two', 'الثاني');

function submitForm(dom, values) {
  const doc = dom.window.document;
  for (const [id, value] of Object.entries(values)) doc.getElementById(id).value = value;
  doc.getElementById('add-link-form').dispatchEvent(
    new dom.window.Event('submit', { bubbles: true, cancelable: true })
  );
}

function startEditing(dom, id) {
  const button = Array.from(dom.window.document.querySelectorAll('#links-list button.link-edit'))
    .find((candidate) => candidate.getAttribute('data-id') === id);
  assert.ok(button, 'edit button for ' + id + ' exists');
  button.click();
}

function titles(dom) {
  return Array.from(dom.window.document.querySelectorAll('#links-list > li > a'),
    (anchor) => anchor.textContent);
}

test('duplicate detection warns on add and the save still happens exactly once', async () => {
  const storage = makeStorage(JSON.stringify([first, second]));
  const { dom, errors } = await boot(storage);
  const doc = dom.window.document;

  submitForm(dom, { url: first.url, title: 'مكرر', note: 'ملاحظة', tags: 'وسم، عمل' });

  assert.match(doc.getElementById('error-message').textContent, WARNING);
  assert.match(doc.getElementById('status-message').textContent, /تمت إضافة/);
  assert.equal(storage.setCalls.length, 1, 'the warning adds no write of its own');
  const stored = JSON.parse(storage.getItem(KEY));
  assert.equal(stored.length, 3);
  assert.equal(stored[2].url, first.url);
  assert.equal(stored[2].title, 'مكرر');
  assert.deepEqual(JSON.parse(JSON.stringify(stored[2].tags)), ['وسم', 'عمل']);
  assert.equal(titles(dom).length, 3);
  assert.deepEqual(new Set(JSON.parse(JSON.stringify(titles(dom)))),
    new Set(['الأول', 'الثاني', 'مكرر']), 'sorting may reorder cards by creation time');
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('duplicate detection on edit excludes the edited record but warns for another one', async () => {
  const storage = makeStorage(JSON.stringify([first, second]));
  const { dom, errors } = await boot(storage);
  const doc = dom.window.document;
  const raw = storage.getItem(KEY);

  startEditing(dom, 'b2');
  submitForm(dom, { url: second.url, title: 'الثاني بلا تغيير رابط', note: '', tags: '' });
  assert.equal(doc.getElementById('error-message').textContent, '', 'own URL is not a duplicate');
  assert.equal(storage.setCalls.length, 1);
  assert.equal(JSON.parse(storage.getItem(KEY))[1].url, second.url);

  startEditing(dom, 'b2');
  submitForm(dom, { url: first.url, title: 'الثاني إلى رابط الأول', note: '', tags: '' });
  assert.match(doc.getElementById('error-message').textContent, WARNING);
  assert.equal(storage.setCalls.length, 2, 'one write for the actual edit');
  const stored = JSON.parse(storage.getItem(KEY));
  assert.equal(stored.length, 2);
  assert.equal(stored[1].url, first.url);
  assert.equal(stored[1].id, 'b2');
  assert.equal(stored[1].favorite, false);
  assert.equal(stored[1].createdAt, second.createdAt);
  assert.notEqual(storage.getItem(KEY), raw);
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('a unique URL never warns in add or edit mode', async () => {
  const storage = makeStorage(JSON.stringify([first, second]));
  const { dom, errors } = await boot(storage);
  const doc = dom.window.document;

  submitForm(dom, { url: 'https://example.com/new', title: 'جديد', note: '', tags: '' });
  assert.equal(doc.getElementById('error-message').textContent, '');
  assert.match(doc.getElementById('status-message').textContent, /تمت إضافة/);

  startEditing(dom, 'a1');
  submitForm(dom, { url: 'https://example.com/edited', title: 'الأول معدّل', note: '', tags: '' });
  assert.equal(doc.getElementById('error-message').textContent, '');
  assert.match(doc.getElementById('status-message').textContent, /تم حفظ التعديل/);

  assert.equal(storage.setCalls.length, 2, 'one write per real save');
  const stored = JSON.parse(storage.getItem(KEY));
  assert.equal(stored.length, 3);
  assert.equal(stored[0].url, 'https://example.com/edited');
  assert.equal(stored[2].url, 'https://example.com/new');
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('invalid input writes nothing and keeps the ordinary Arabic validation error', async () => {
  const storage = makeStorage(JSON.stringify([first]));
  const { dom, errors } = await boot(storage);
  const doc = dom.window.document;

  submitForm(dom, { url: 'example.com/one', title: 'بدون رابط صحيح', note: '', tags: '' });
  assert.match(doc.getElementById('error-message').textContent, /رابط صحيح/);
  assert.doesNotMatch(doc.getElementById('error-message').textContent, WARNING);
  submitForm(dom, { url: '   ', title: 'بدون رابط', note: '', tags: '' });
  assert.match(doc.getElementById('error-message').textContent, /رابط صحيح/);
  submitForm(dom, { url: 'https://example.com/new', title: '   ', note: '', tags: '' });
  assert.match(doc.getElementById('error-message').textContent, /عنوان/);
  assert.deepEqual(storage.setCalls, []);
  assert.equal(JSON.parse(storage.getItem(KEY)).length, 1);
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('a failed duplicate save reports the Arabic storage error instead of hiding it', async () => {
  const raw = JSON.stringify([first]);
  const storage = throwingStorage(raw);
  const { dom, errors } = await boot(storage);
  const doc = dom.window.document;

  submitForm(dom, { url: first.url, title: 'مكرر', note: '', tags: '' });

  const error = doc.getElementById('error-message').textContent;
  assert.match(error, ARABIC);
  assert.match(error, /تعذر حفظ الرابط/);
  assert.doesNotMatch(error, WARNING, 'the failure replaces the non-blocking warning');
  assert.equal(storage.setCalls.length, 1, 'the failed write was attempted once');
  assert.equal(storage.getItem(), raw);
  assert.equal(JSON.parse(raw).length, 1);
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('a failed duplicate edit reports an Arabic error and stays in edit mode', async () => {
  const raw = JSON.stringify([first, second]);
  const storage = throwingStorage(raw);
  const { dom, errors } = await boot(storage);
  const doc = dom.window.document;
  startEditing(dom, 'b2');

  submitForm(dom, { url: first.url, title: 'الثاني معدّل', note: '', tags: '' });

  const error = doc.getElementById('error-message').textContent;
  assert.match(error, ARABIC);
  assert.match(error, /تعذر حفظ التعديل/);
  assert.doesNotMatch(error, WARNING);
  assert.equal(storage.setCalls.length, 1);
  assert.equal(storage.getItem(), raw);
  assert.equal(doc.getElementById('submit-button').textContent, 'حفظ التعديل');
  assert.equal(doc.getElementById('cancel-edit').hidden, false);
  assert.deepEqual(errors, []);
  dom.window.close();
});
