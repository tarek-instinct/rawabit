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
      Object.defineProperty(window, 'confirm', { value: () => true, configurable: true });
    }
  });
  for (let i = 0; i < 100 && dom.window.document.documentElement.dataset.appReady !== 'true'; i++) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.equal(dom.window.document.documentElement.dataset.appReady, 'true');
  assert.deepEqual(errors, []);
  return { dom, errors };
}

const DATES = {
  a: '2026-01-01T00:00:00.000Z',
  b: '2026-02-01T00:00:00.000Z',
  c: '2026-03-01T00:00:00.000Z'
};

function record(id, title) {
  return {
    id,
    url: 'https://example.com/' + id,
    title,
    note: '',
    tags: [],
    favorite: false,
    createdAt: DATES[id]
  };
}

function search(dom, value) {
  const input = dom.window.document.getElementById('search-input');
  input.value = value;
  input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
}

function submit(dom, values) {
  const doc = dom.window.document;
  for (const [id, value] of Object.entries(values)) doc.getElementById(id).value = value;
  doc.getElementById('add-link-form').dispatchEvent(
    new dom.window.Event('submit', { bubbles: true, cancelable: true }));
}

function cards(doc) {
  return Array.from(doc.querySelectorAll('#links-list > li > a'), (a) => a.textContent);
}

test('an empty store shows only the no-links message, while searching writes nothing', async () => {
  const storage = makeStorage();
  const { dom, errors } = await boot(storage);
  const doc = dom.window.document;
  const empty = doc.getElementById('empty-message');
  const noResults = doc.getElementById('search-empty-message');

  assert.equal(empty.getAttribute('role'), 'status');
  assert.equal(noResults.getAttribute('role'), 'status');
  assert.equal(empty.hidden, false);
  assert.equal(noResults.hidden, true);
  assert.match(empty.textContent, ARABIC);

  for (const query of ['', ' ', 'غياب', '(', '*']) search(dom, query);
  assert.equal(empty.hidden, false, 'the no-links message stays after searching an empty store');
  assert.equal(noResults.hidden, true);
  assert.deepEqual(storage.setCalls, [], 'search never writes');
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('zero matches shows a distinct Arabic no-results message and clearing restores the list', async () => {
  const storage = makeStorage(JSON.stringify([
    record('a', 'الأول'),
    record('b', 'الثاني')
  ]));
  const { dom, errors } = await boot(storage);
  const doc = dom.window.document;
  const empty = doc.getElementById('empty-message');
  const noResults = doc.getElementById('search-empty-message');

  assert.equal(empty.hidden, true, 'saved links exist');
  assert.equal(noResults.hidden, true);

  search(dom, 'غير موجود');
  assert.equal(doc.querySelectorAll('#links-list > li').length, 0);
  assert.equal(noResults.hidden, false, 'the no-results state follows the rendered count');
  assert.equal(empty.hidden, true, 'the no-links message is not reused');
  assert.match(noResults.textContent, ARABIC);
  assert.notEqual(noResults.textContent, empty.textContent, 'the two empty states differ');

  const raw = storage.getItem(KEY);
  assert.deepEqual(storage.setCalls, [], 'search wrote nothing');
  search(dom, '');
  assert.deepEqual(cards(doc), ['الثاني', 'الأول']);
  assert.equal(noResults.hidden, true);
  assert.equal(empty.hidden, true);
  assert.equal(storage.getItem(KEY), raw, 'clearing wrote nothing');
  assert.deepEqual(storage.setCalls, []);
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('renderLinks([]) still shows the no-links state and hides the no-results state', async () => {
  const storage = makeStorage(JSON.stringify([record('a', 'الأول')]));
  const { dom, errors } = await boot(storage);
  const doc = dom.window.document;

  dom.window.Rawabit.renderLinks([]);
  assert.equal(doc.getElementById('empty-message').hidden, false);
  assert.equal(doc.getElementById('search-empty-message').hidden, true);
  assert.deepEqual(storage.setCalls, []);
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('the query survives add and edit and follows the rendered count', async () => {
  const storage = makeStorage(JSON.stringify([record('a', 'قديم')]));
  const { dom, errors } = await boot(storage);
  const doc = dom.window.document;

  search(dom, 'هدف');
  assert.equal(doc.getElementById('search-empty-message').hidden, false);
  submit(dom, { url: 'https://example.com/b', title: 'غير مطابق', note: '', tags: '' });
  assert.equal(doc.getElementById('search-input').value, 'هدف', 'the query survives an add');
  assert.equal(doc.querySelectorAll('#links-list > li').length, 0);
  assert.equal(doc.getElementById('search-empty-message').hidden, false);

  submit(dom, { url: 'https://example.com/c', title: 'هدف جديد', note: '', tags: '' });
  assert.deepEqual(cards(doc), ['هدف جديد'], 'a matching add appears under the active query');
  assert.equal(doc.getElementById('search-empty-message').hidden, true);

  doc.querySelector('#links-list button.link-edit').click();
  submit(dom, { url: 'https://example.com/c', title: 'بعد التعديل', note: '', tags: '' });
  assert.equal(doc.getElementById('search-input').value, 'هدف', 'the query survives an edit');
  assert.equal(doc.querySelectorAll('#links-list > li').length, 0);
  assert.equal(doc.getElementById('search-empty-message').hidden, false);
  assert.equal(doc.getElementById('empty-message').hidden, true);
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('the query survives a delete and the no-results state replaces the empty list', async () => {
  const storage = makeStorage(JSON.stringify([record('a', 'عائد'), record('b', 'آخر')]));
  const { dom, errors } = await boot(storage);
  const doc = dom.window.document;

  search(dom, 'عائد');
  assert.deepEqual(cards(doc), ['عائد']);
  doc.querySelector('#links-list button.link-delete').click();

  assert.equal(doc.getElementById('search-input').value, 'عائد', 'the query survives a delete');
  assert.equal(doc.querySelectorAll('#links-list > li').length, 0);
  assert.equal(doc.getElementById('search-empty-message').hidden, false);
  assert.equal(doc.getElementById('empty-message').hidden, true, 'one record is still stored');

  search(dom, 'آخر');
  assert.deepEqual(cards(doc), ['آخر'], 'changing the query reveals the remaining record');
  assert.equal(doc.getElementById('search-empty-message').hidden, true);
  assert.deepEqual(errors, []);
  dom.window.close();
});
