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
      if (throwOnWrite) throw new Error('storage is full');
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

async function boot(storage, confirmImpl) {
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
      Object.defineProperty(window, 'confirm', {
        value: confirmImpl || (() => true),
        configurable: true,
        writable: true
      });
    }
  });
  for (let i = 0; i < 100 && dom.window.document.documentElement.dataset.appReady !== 'true'; i++) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.equal(dom.window.document.documentElement.dataset.appReady, 'true');
  assert.deepEqual(errors, []);
  return { dom, errors };
}

function record(id, title, url) {
  return { id, url, title, note: '', tags: [], favorite: false, createdAt: '2026-01-01T00:00:00.000Z' };
}

const first = record('a', 'الأول', 'https://example.com/a');
const second = record('b', 'الثاني', 'https://example.com/b');

function clickById(dom, id, className) {
  const button = Array.from(dom.window.document.querySelectorAll(`#links-list button.${className}`))
    .find((candidate) => candidate.getAttribute('data-id') === id);
  assert.ok(button, `${className} button ${id} exists`);
  button.click();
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

test('a failed delete save shows an Arabic error and keeps the record and the list', async () => {
  const raw = JSON.stringify([first, second]);
  const storage = makeStorage(raw, true);
  const { dom, errors } = await boot(storage);
  const doc = dom.window.document;

  clickById(dom, 'b', 'link-delete');

  const error = doc.getElementById('error-message').textContent;
  assert.match(error, ARABIC, 'an Arabic error is shown');
  assert.match(error, /حذف/, 'the error is about deleting');
  assert.equal(doc.querySelector('[role="status"]').textContent, '', 'no success message without a save');
  assert.equal(storage.setCalls.length, 1);
  assert.equal(storage.getItem(KEY), raw, 'the rejected write changed nothing');
  assert.deepEqual(cards(dom), ['الأول', 'الثاني']);
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('deleting the record under edit returns the form to add mode before the next submit', async () => {
  const storage = makeStorage(JSON.stringify([first, second]));
  const { dom, errors } = await boot(storage);
  const doc = dom.window.document;

  clickById(dom, 'a', 'link-edit');
  assert.equal(doc.getElementById('submit-button').textContent, 'حفظ التعديل');
  assert.equal(doc.getElementById('cancel-edit').hidden, false);
  assert.equal(doc.getElementById('url').value, first.url);

  clickById(dom, 'a', 'link-delete');

  assert.equal(doc.getElementById('submit-button').textContent, 'إضافة');
  assert.equal(doc.getElementById('cancel-edit').hidden, true);
  assert.equal(doc.getElementById('add-link-heading').textContent, 'إضافة رابط');
  assert.equal(doc.getElementById('url').value, '');
  assert.equal(doc.getElementById('title').value, '');
  assert.equal(doc.getElementById('error-message').textContent, '');
  assert.match(doc.querySelector('[role="status"]').textContent, /تم حذف الرابط/);
  assert.deepEqual(cards(dom), ['الثاني']);

  submitForm(dom, { url: 'https://example.com/new', title: 'جديد', note: '', tags: '' });

  const stored = JSON.parse(storage.getItem(KEY));
  assert.equal(stored.length, 2);
  const added = stored.find((link) => link.title === 'جديد');
  assert.ok(added);
  assert.notEqual(added.id, 'a', 'the next submit adds a new record instead of updating the deleted id');
  assert.ok(stored.some((link) => link.id === 'b'), 'the other record survives');
  assert.equal(doc.getElementById('error-message').textContent, '');
  assert.equal(storage.setCalls.length, 2, 'delete then add, with no write to a deleted id');
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('deleting another record while editing keeps the edit target and its form values', async () => {
  const storage = makeStorage(JSON.stringify([first, second]));
  const { dom, errors } = await boot(storage);
  const doc = dom.window.document;

  clickById(dom, 'a', 'link-edit');
  clickById(dom, 'b', 'link-delete');

  assert.equal(doc.getElementById('submit-button').textContent, 'حفظ التعديل');
  assert.equal(doc.getElementById('cancel-edit').hidden, false);
  assert.equal(doc.getElementById('url').value, first.url);
  assert.deepEqual(cards(dom), ['الأول']);

  submitForm(dom, { url: first.url, title: 'الأول معدّل', note: '', tags: '' });

  const stored = JSON.parse(storage.getItem(KEY));
  assert.deepEqual(stored, [{ ...first, title: 'الأول معدّل' }]);
  assert.equal(storage.setCalls.length, 2);
  assert.deepEqual(errors, []);
  dom.window.close();
});
