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

function record(id, title, url, createdAt) {
  return { id, url, title, note: '', tags: [], favorite: false, createdAt };
}

const first = record('a', 'الأول', 'https://example.com/a', '2026-01-01T00:00:00.000Z');
const middle = {
  ...record('b', 'الأوسط', 'https://Example.com/Path', '2026-02-01T00:00:00.000Z'),
  note: 'ملاحظة',
  tags: ['عمل'],
  favorite: true
};
const last = record('c', 'الأخير', 'https://example.com/c', '2026-03-01T00:00:00.000Z');

function cards(dom) {
  return Array.from(dom.window.document.querySelectorAll('#links-list > li'), (li) => ({
    title: li.querySelector('a').textContent,
    href: li.querySelector('a').getAttribute('href')
  }));
}

function clickDelete(dom, id) {
  const button = Array.from(dom.window.document.querySelectorAll('#links-list button.link-delete'))
    .find((candidate) => candidate.getAttribute('data-id') === id);
  assert.ok(button, `delete button ${id} exists`);
  button.click();
  return button;
}

test('an accepted delete survives a fresh jsdom reload without rewriting the survivors', async () => {
  const storage = makeStorage(JSON.stringify([first, middle, last]));
  const firstPage = (await boot(storage)).dom;
  const doc = firstPage.window.document;

  clickDelete(firstPage, 'b');

  assert.match(doc.querySelector('[role="status"]').textContent, ARABIC);
  assert.equal(storage.setCalls.length, 1);
  const raw = storage.getItem(KEY);
  const expectedCards = cards(firstPage);
  const expected = JSON.parse(raw);
  firstPage.window.close();

  const secondPage = (await boot(storage)).dom;
  assert.deepEqual(cards(secondPage), expectedCards, 'only the remaining links render on load');
  assert.equal(storage.getItem(KEY), raw, 'reload itself wrote nothing');
  assert.equal(storage.setCalls.length, 1, 'no extra writes after reload');
  assert.deepEqual(JSON.parse(JSON.stringify(expected)), [first, last]);
  assert.equal(secondPage.window.document.getElementById('empty-message').hidden, true);
  assert.deepEqual(
    Array.from(secondPage.window.document.querySelectorAll('#links-list button.link-delete'),
      (button) => button.getAttribute('data-id')).sort(),
    ['a', 'c'],
    'surviving ids are stable'
  );
  secondPage.window.close();
});

test('a cancelled delete leaves ids stable and shows no stale item after reload', async () => {
  const storage = makeStorage(JSON.stringify([first, middle, last]));
  const before = storage.getItem(KEY);
  const firstPage = (await boot(storage, () => false)).dom;

  clickDelete(firstPage, 'b');

  assert.equal(storage.setCalls.length, 0);
  assert.equal(storage.getItem(KEY), before, 'stored bytes are unchanged');
  assert.equal(firstPage.window.document.querySelector('[role="status"]').textContent, '');
  const expectedCards = cards(firstPage);
  firstPage.window.close();

  const secondPage = (await boot(storage, () => false)).dom;
  assert.deepEqual(cards(secondPage), expectedCards);
  assert.deepEqual(
    Array.from(secondPage.window.document.querySelectorAll('#links-list button.link-delete'),
      (button) => button.getAttribute('data-id')).sort(),
    ['a', 'b', 'c']
  );
  secondPage.window.close();
});

test('deleting the last link shows the Arabic empty state and a second delete of the same id is harmless', async () => {
  const storage = makeStorage(JSON.stringify([middle]));
  const firstPage = (await boot(storage)).dom;
  const staleButton = clickDelete(firstPage, 'b');
  const doc = firstPage.window.document;

  assert.deepEqual(JSON.parse(storage.getItem(KEY)), []);
  assert.equal(storage.setCalls.length, 1);
  assert.equal(doc.querySelectorAll('#links-list > li').length, 0);
  assert.equal(doc.getElementById('empty-message').hidden, false);
  assert.match(doc.getElementById('empty-message').textContent, /لا توجد روابط/);
  assert.match(doc.getElementById('empty-message').textContent, ARABIC);
  assert.match(doc.querySelector('[role="status"]').textContent, ARABIC);

  assert.equal(firstPage.window.Rawabit.deleteLinkById('b'), false, 'the API tolerates a repeated id');
  staleButton.click();
  assert.equal(storage.setCalls.length, 1, 'a stale button performs no extra write');
  assert.match(doc.querySelector('[role="status"]').textContent, ARABIC);
  firstPage.window.close();

  const secondPage = (await boot(storage)).dom;
  assert.equal(secondPage.window.document.querySelectorAll('#links-list > li').length, 0);
  assert.equal(secondPage.window.document.getElementById('empty-message').hidden, false);
  secondPage.window.close();
});

test('a failed save shows no success status and keeps the record for a retry', async () => {
  const raw = JSON.stringify([first, middle, last]);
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
  const { dom, errors } = await boot(storage);
  const doc = dom.window.document;

  clickDelete(dom, 'b');

  assert.equal(attempts.length, 1);
  assert.equal(storage.getItem(KEY), raw);
  assert.equal(doc.querySelector('[role="status"]').textContent, '', 'no success message without a save');
  assert.deepEqual(cards(dom), [
    { title: 'الأخير', href: 'https://example.com/c' },
    { title: 'الأوسط', href: 'https://Example.com/Path' },
    { title: 'الأول', href: 'https://example.com/a' }
  ]);
  assert.deepEqual(errors, []);
  dom.window.close();
});
