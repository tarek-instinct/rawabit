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
    createdAt: '2026-01-01T00:00:00.000Z'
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

test('a duplicate URL on add warns in Arabic but is still saved exactly once', async () => {
  const storage = makeStorage(JSON.stringify([first]));
  const { dom, errors } = await boot(storage);
  const doc = dom.window.document;

  submitForm(dom, { url: '  https://example.com/one  ', title: 'رابط مكرر', note: '', tags: '' });

  const error = doc.getElementById('error-message');
  assert.match(error.textContent, WARNING);
  assert.match(error.textContent, ARABIC);
  assert.equal(error.getAttribute('role'), 'alert');
  assert.match(doc.getElementById('status-message').textContent, /تمت إضافة/);
  assert.equal(storage.setCalls.length, 1, 'the warning did not block the save');
  const stored = JSON.parse(storage.getItem(KEY));
  assert.equal(stored.length, 2);
  assert.equal(stored[1].url, 'https://example.com/one', 'Decision #5 keeps the trimmed typed URL');
  assert.equal(stored[1].title, 'رابط مكرر', 'the user input was not lost');
  assert.equal(doc.getElementById('url').value, '', 'the form was reset as on any successful add');
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('a unique URL on add shows no duplicate warning', async () => {
  const storage = makeStorage(JSON.stringify([first]));
  const { dom, errors } = await boot(storage);
  const doc = dom.window.document;

  submitForm(dom, { url: 'https://example.com/fresh', title: 'جديد', note: '', tags: '' });

  assert.equal(doc.getElementById('error-message').textContent, '');
  assert.match(doc.getElementById('status-message').textContent, /تمت إضافة/);
  assert.equal(storage.setCalls.length, 1);
  assert.equal(JSON.parse(storage.getItem(KEY)).length, 2);
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('a duplicate URL on edit warns in Arabic and still writes the edit once', async () => {
  const storage = makeStorage(JSON.stringify([first, second]));
  const { dom, errors } = await boot(storage);
  const doc = dom.window.document;
  startEditing(dom, 'b2');

  submitForm(dom, { url: 'https://example.com/one', title: 'الثاني معدّل', note: '', tags: '' });

  const error = doc.getElementById('error-message');
  assert.match(error.textContent, WARNING);
  assert.match(error.textContent, ARABIC);
  assert.match(doc.getElementById('status-message').textContent, /تم حفظ التعديل/);
  assert.equal(storage.setCalls.length, 1);
  const stored = JSON.parse(storage.getItem(KEY));
  assert.equal(stored.length, 2);
  assert.equal(stored[1].url, 'https://example.com/one');
  assert.equal(stored[1].title, 'الثاني معدّل');
  assert.equal(stored[1].id, 'b2', 'the edited id did not change');
  assert.equal(doc.getElementById('submit-button').textContent, 'إضافة', 'edit mode still ends normally');
  assert.equal(doc.getElementById('cancel-edit').hidden, true);
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('editing a record without changing its URL shows no warning', async () => {
  const storage = makeStorage(JSON.stringify([first, second]));
  const { dom, errors } = await boot(storage);
  const doc = dom.window.document;
  startEditing(dom, 'b2');

  submitForm(dom, { url: second.url, title: 'العنوان الجديد', note: '', tags: '' });

  assert.equal(doc.getElementById('error-message').textContent, '');
  assert.match(doc.getElementById('status-message').textContent, /تم حفظ التعديل/);
  assert.equal(storage.setCalls.length, 1);
  assert.equal(JSON.parse(storage.getItem(KEY))[1].title, 'العنوان الجديد');
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('the warning clears when the URL field is edited and on a later unique submit', async () => {
  const storage = makeStorage(JSON.stringify([first]));
  const { dom, errors } = await boot(storage);
  const doc = dom.window.document;

  submitForm(dom, { url: first.url, title: 'مكرر', note: '', tags: '' });
  assert.match(doc.getElementById('error-message').textContent, WARNING);
  const url = doc.getElementById('url');
  url.value = first.url + 'x';
  url.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  assert.equal(doc.getElementById('error-message').textContent, '', 'typing clears the warning');

  submitForm(dom, { url: first.url, title: 'مكرر مرة أخرى', note: '', tags: '' });
  assert.match(doc.getElementById('error-message').textContent, WARNING, 'the warning is shown again');
  submitForm(dom, { url: 'https://example.com/unique', title: 'فريد', note: '', tags: '' });
  assert.equal(doc.getElementById('error-message').textContent, '', 'a later unique submit clears it');
  assert.equal(storage.setCalls.length, 3, 'every submit saved exactly once');
  assert.deepEqual(errors, []);
  dom.window.close();
});
