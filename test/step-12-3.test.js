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
    },
    removeItem(key) {
      delete map[key];
    },
    clear() {
      for (const key of Object.keys(map)) delete map[key];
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
  return dom;
}

function record(id, title, url, createdAt) {
  return { id, url, title, note: '', tags: [], favorite: false, createdAt };
}

const first = record('a', 'الأول', 'https://example.com/a', '2026-01-01T00:00:00.000Z');
const second = {
  ...record('b', 'الثاني', 'https://Example.com/Path', '2026-02-01T00:00:00.000Z'),
  note: 'ملاحظة قديمة',
  tags: ['قديم'],
  favorite: true
};
const third = record('c', 'الثالث', 'https://example.com/c', '2026-03-01T00:00:00.000Z');

function startEditing(dom, id) {
  const buttons = Array.from(dom.window.document.querySelectorAll('#links-list button.link-edit'));
  const button = buttons.find((candidate) => candidate.getAttribute('data-id') === id);
  assert.ok(button, `edit button ${id} exists`);
  button.click();
}

function submitForm(dom, values) {
  const doc = dom.window.document;
  for (const [id, value] of Object.entries(values)) doc.getElementById(id).value = value;
  doc.getElementById('add-link-form').dispatchEvent(
    new dom.window.Event('submit', { bubbles: true, cancelable: true })
  );
}

function cards(dom) {
  return Array.from(dom.window.document.querySelectorAll('#links-list > li'), (li) => ({
    title: li.querySelector('a').textContent,
    href: li.querySelector('a').getAttribute('href')
  }));
}

test('an edit writes once, refreshes the list in place and shows an Arabic status', async () => {
  const storage = makeStorage(JSON.stringify([first, second, third]));
  const dom = await boot(storage);
  const doc = dom.window.document;
  startEditing(dom, 'b');

  submitForm(dom, {
    url: '  http://New.Example.com/A?x=1  ',
    title: '  الثاني المعدّل  ',
    note: '  ملاحظة جديدة  ',
    tags: ' عمل , منزل،عمل '
  });

  assert.equal(storage.setCalls.length, 1, 'exactly one write for the edit');
  const stored = JSON.parse(storage.getItem(KEY));
  assert.equal(stored.length, 3, 'no record was added or duplicated');
  const expected = [
    first,
    {
      ...second,
      url: 'http://New.Example.com/A?x=1',
      title: 'الثاني المعدّل',
      note: 'ملاحظة جديدة',
      tags: ['عمل', 'منزل']
    },
    third
  ];
  assert.deepEqual(stored, expected, 'storage order and the other records are untouched');
  assert.deepEqual(cards(dom), [
    { title: 'الثالث', href: 'https://example.com/c' },
    { title: 'الثاني المعدّل', href: 'http://New.Example.com/A?x=1' },
    { title: 'الأول', href: 'https://example.com/a' }
  ]);
  assert.match(doc.querySelector('[role="status"]').textContent, ARABIC);
  assert.equal(doc.querySelector('[role="alert"]').textContent, '');
  assert.equal(doc.getElementById('empty-message').hidden, true);
  assert.equal(doc.getElementById('cancel-edit').hidden, true, 'add mode is restored');
  assert.equal(doc.getElementById('submit-button').textContent, 'إضافة');
  for (const id of ['url', 'title', 'note', 'tags']) assert.equal(doc.getElementById(id).value, '');
  dom.window.close();
});

test('the edited record survives a fresh jsdom reload over the same store', async () => {
  const storage = makeStorage(JSON.stringify([first, second, third]));
  const firstDom = await boot(storage);
  startEditing(firstDom, 'b');
  submitForm(firstDom, {
    url: 'https://example.com/edited',
    title: 'بعد التعديل',
    note: 'ملاحظة',
    tags: 'عمل'
  });
  const expectedCards = cards(firstDom);
  const raw = storage.getItem(KEY);
  firstDom.window.close();

  const secondDom = await boot(storage);
  assert.deepEqual(cards(secondDom), expectedCards);
  assert.equal(storage.getItem(KEY), raw, 'reload itself wrote nothing');
  assert.equal(storage.setCalls.length, 1, 'no extra writes after reload');
  const stored = JSON.parse(raw);
  assert.equal(stored[1].id, 'b');
  assert.equal(stored[1].favorite, true);
  assert.equal(stored[1].createdAt, second.createdAt);
  assert.deepEqual(JSON.parse(JSON.stringify([stored[0], stored[2]])), [first, third]);
  assert.equal(secondDom.window.document.querySelectorAll('#links-list button.link-edit').length, 3);
  secondDom.window.close();
});

test('an invalid title in edit mode keeps the old record, shows Arabic error and writes nothing', async () => {
  const storage = makeStorage(JSON.stringify([first, second, third]));
  const dom = await boot(storage);
  const doc = dom.window.document;
  const before = storage.getItem(KEY);
  startEditing(dom, 'b');

  submitForm(dom, { url: 'https://example.com/edited', title: '   ', note: '', tags: '' });

  assert.deepEqual(storage.setCalls, [], 'no write on invalid input');
  assert.equal(storage.getItem(KEY), before, 'stored bytes are unchanged');
  assert.match(doc.querySelector('[role="alert"]').textContent, ARABIC);
  assert.equal(doc.querySelector('[role="status"]').textContent, '');
  assert.equal(doc.getElementById('cancel-edit').hidden, false, 'edit mode is kept for a retry');
  assert.equal(doc.getElementById('submit-button').textContent, 'حفظ التعديل');
  assert.deepEqual(cards(dom), [
    { title: 'الثالث', href: 'https://example.com/c' },
    { title: 'الثاني', href: 'https://Example.com/Path' },
    { title: 'الأول', href: 'https://example.com/a' }
  ]);
  dom.window.close();
});

test('an invalid URL in edit mode also rejects without writing', async () => {
  const storage = makeStorage(JSON.stringify([first, second, third]));
  const dom = await boot(storage);
  const before = storage.getItem(KEY);
  startEditing(dom, 'a');

  submitForm(dom, { url: 'javascript:alert(1)', title: 'عنوان', note: '', tags: '' });

  assert.deepEqual(storage.setCalls, []);
  assert.equal(storage.getItem(KEY), before);
  assert.match(dom.window.document.querySelector('[role="alert"]').textContent, ARABIC);
  assert.equal(dom.window.__xss, undefined);
  dom.window.close();
});

test('a failed write in edit mode reports an Arabic error and keeps the old record', async () => {
  const raw = JSON.stringify([first, second, third]);
  const attempts = [];
  const storage = {
    getItem(key) {
      return key === KEY ? raw : null;
    },
    setItem(key, value) {
      attempts.push([key, String(value)]);
      throw new Error('storage is full');
    }
  };
  const dom = await boot(storage);
  startEditing(dom, 'b');

  submitForm(dom, { url: 'https://example.com/edited', title: 'عنوان جديد', note: '', tags: '' });

  assert.equal(attempts.length, 1, 'one attempted write');
  assert.equal(storage.getItem(KEY), raw, 'no partial change was stored');
  assert.match(dom.window.document.querySelector('[role="alert"]').textContent, ARABIC);
  assert.equal(dom.window.document.getElementById('cancel-edit').hidden, false);
  dom.window.close();
});

test('after a successful edit the form returns to add mode for the next record', async () => {
  const storage = makeStorage(JSON.stringify([first, second, third]));
  const dom = await boot(storage);
  startEditing(dom, 'a');
  submitForm(dom, { url: 'https://example.com/edited-a', title: 'أ معدّل', note: '', tags: '' });
  assert.equal(storage.setCalls.length, 1);

  submitForm(dom, { url: 'https://example.com/d', title: 'رابع', note: '', tags: '' });
  assert.equal(storage.setCalls.length, 2);
  const stored = JSON.parse(storage.getItem(KEY));
  assert.equal(stored.length, 4);
  assert.equal(stored[3].title, 'رابع');
  assert.equal(stored[0].title, 'أ معدّل');
  assert.deepEqual(JSON.parse(JSON.stringify(stored.slice(1, 3))), [second, third]);
  assert.equal(stored[3].url, 'https://example.com/d');
  dom.window.close();
});
