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

function record(id, title, createdAt, tags, favorite) {
  return {
    id,
    url: 'https://example.com/' + id,
    title,
    note: '',
    tags: tags || [],
    favorite: favorite === true,
    createdAt
  };
}

function cards(doc) {
  return Array.from(doc.querySelectorAll('#links-list > li > a'), (a) => a.textContent);
}

function ids(doc) {
  return Array.from(doc.querySelectorAll('#links-list > li > button.link-edit'),
    (button) => button.getAttribute('data-id'));
}

function setSort(dom, value) {
  const control = dom.window.document.getElementById('sort-order');
  control.value = value;
  control.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
}

function submitForm(dom, values) {
  const doc = dom.window.document;
  for (const [id, value] of Object.entries(values)) doc.getElementById(id).value = value;
  doc.getElementById('add-link-form').dispatchEvent(
    new dom.window.Event('submit', { bubbles: true, cancelable: true }));
}

const a = record('a1', 'ألف', '2000-01-01T00:00:00.000Z');
const b = record('b2', 'باء', '2000-01-03T00:00:00.000Z');
const c = record('c3', 'تاء', '2000-01-02T00:00:00.000Z');

test('every option reorders cards and a fresh document returns to the default', async () => {
  const storage = makeStorage(JSON.stringify([c, a, b]));
  const first = await boot(storage);
  const firstDoc = first.dom.window.document;

  assert.deepEqual(cards(firstDoc), ['باء', 'تاء', 'ألف'], 'newest is the default');
  setSort(first.dom, 'oldest');
  assert.deepEqual(cards(firstDoc), ['ألف', 'تاء', 'باء'], 'oldest first reverses creation order');
  setSort(first.dom, 'title');
  assert.deepEqual(cards(firstDoc), ['ألف', 'باء', 'تاء'], 'title order uses Arabic collation');
  assert.deepEqual(storage.setCalls, [], 'changing options writes nothing');

  const second = await boot(storage);
  const secondDoc = second.dom.window.document;
  assert.equal(secondDoc.getElementById('sort-order').value, 'newest',
    'the sort choice is display-only and is not persisted');
  assert.deepEqual(cards(secondDoc), ['باء', 'تاء', 'ألف']);
  assert.deepEqual(storage.setCalls, []);
  assert.deepEqual(first.errors, []);
  assert.deepEqual(second.errors, []);
  first.dom.window.close();
  second.dom.window.close();
});

test('ties stay stable through repeated changes and no write reaches storage', async () => {
  const tied = [
    record('z9', 'متماثل', '2000-01-01T00:00:00.000Z'),
    record('a1', 'متماثل', '2000-01-01T00:00:00.000Z'),
    record('m5', 'متماثل', '2000-01-01T00:00:00.000Z')
  ];
  const storage = makeStorage(JSON.stringify(tied));
  const { dom, errors } = await boot(storage);
  const doc = dom.window.document;
  const raw = storage.getItem(KEY);

  for (let i = 0; i < 20; i += 1) {
    setSort(dom, i % 2 === 0 ? 'oldest' : 'title');
    assert.deepEqual(ids(doc), ['a1', 'm5', 'z9'], 'the id tie-break never follows storage order');
  }
  setSort(dom, 'newest');
  assert.deepEqual(ids(doc), ['a1', 'm5', 'z9']);
  assert.equal(doc.getElementById('sort-order').value, 'newest');
  assert.equal(storage.getItem(KEY), raw);
  assert.deepEqual(storage.setCalls, []);
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('the chosen order survives adding and editing a link', async () => {
  const storage = makeStorage(JSON.stringify([b, a]));
  const { dom, errors } = await boot(storage);
  const doc = dom.window.document;

  setSort(dom, 'oldest');
  assert.deepEqual(ids(doc), ['a1', 'b2']);

  submitForm(dom, {
    url: 'https://example.com/new',
    title: 'ألف جديد',
    note: '',
    tags: ''
  });
  assert.equal(doc.getElementById('error-message').textContent, '');
  assert.equal(doc.getElementById('sort-order').value, 'oldest', 'adding keeps the chosen order');
  assert.deepEqual(cards(doc), ['ألف', 'باء', 'ألف جديد'], 'the new link joins at the end');
  assert.equal(storage.setCalls.length, 1);

  doc.querySelector('#links-list button.link-edit[data-id="a1"]').click();
  submitForm(dom, {
    url: 'https://example.com/a1',
    title: 'ألف بعد التعديل',
    note: '',
    tags: 'عمل'
  });
  assert.equal(doc.getElementById('error-message').textContent, '');
  assert.deepEqual(cards(doc), ['ألف بعد التعديل', 'باء', 'ألف جديد'],
    'editing keeps the original creation time and the chosen order');
  assert.equal(storage.setCalls.length, 2);
  const stored = JSON.parse(JSON.stringify(dom.window.Rawabit.loadLinks()));
  assert.equal(stored.find((link) => link.id === 'a1').createdAt, a.createdAt);

  setSort(dom, 'title');
  assert.deepEqual(cards(doc), ['ألف بعد التعديل', 'ألف جديد', 'باء'],
    'switching order after the edits reorders every card');
  assert.equal(storage.setCalls.length, 2, 'switching order still writes nothing');
  assert.deepEqual(errors, []);
  dom.window.close();
});
