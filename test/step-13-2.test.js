const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM, VirtualConsole } = require('jsdom');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const js = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'styles.css'), 'utf8');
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
        value: confirmImpl,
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
  return dom;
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

function deleteButtons(dom) {
  return Array.from(dom.window.document.querySelectorAll('#links-list button.link-delete'));
}

function clickDelete(dom, id) {
  const button = deleteButtons(dom).find((candidate) => candidate.getAttribute('data-id') === id);
  assert.ok(button, `delete button ${id} exists`);
  button.click();
}

test('every card has a real Arabic delete button carrying its stored id', async () => {
  const dom = await boot(makeStorage(JSON.stringify([first, middle, last])), () => false);
  const buttons = deleteButtons(dom);

  assert.equal(buttons.length, 3);
  assert.deepEqual(buttons.map((button) => button.getAttribute('data-id')).sort(), ['a', 'b', 'c']);
  for (const button of buttons) {
    assert.equal(button.textContent, 'حذف');
    assert.equal(button.innerHTML, button.textContent, 'the label is set with textContent');
    assert.equal(button.getAttribute('type'), 'button');
    assert.match(button.textContent, ARABIC);
  }
  assert.match(css, /\.link-delete\s*\{/);
  assert.match(css, /direction:\s*rtl/);
  assert.doesNotMatch(js, /innerHTML|insertAdjacentHTML|outerHTML/);
  dom.window.close();
});

test('cancelling the Arabic confirmation keeps the card and writes nothing', async () => {
  const storage = makeStorage(JSON.stringify([first, middle, last]));
  const before = storage.getItem(KEY);
  const dialogs = [];
  const dom = await boot(storage, (message) => {
    dialogs.push(message);
    return false;
  });
  const doc = dom.window.document;

  clickDelete(dom, 'b');

  assert.equal(dialogs.length, 1, 'confirm was called once');
  assert.match(dialogs[0], ARABIC, 'the dialog is in Arabic');
  assert.ok(dialogs[0].includes(middle.title), 'the dialog contains the Arabic title');
  assert.equal(storage.getItem(KEY), before, 'stored bytes are unchanged');
  assert.deepEqual(storage.setCalls, [], 'no write on cancel');
  assert.deepEqual(cards(dom), [
    { title: 'الأخير', href: 'https://example.com/c' },
    { title: 'الأوسط', href: 'https://Example.com/Path' },
    { title: 'الأول', href: 'https://example.com/a' }
  ]);
  assert.equal(doc.querySelector('[role="status"]').textContent, '');
  dom.window.close();
});

test('accepting the confirmation removes only that card and renders the remaining links as text', async () => {
  const storage = makeStorage(JSON.stringify([first, middle, last]));
  const dialogs = [];
  const dom = await boot(storage, (message) => {
    dialogs.push(message);
    return true;
  });
  const doc = dom.window.document;

  clickDelete(dom, 'b');

  assert.equal(dialogs.length, 1);
  assert.match(dialogs[0], ARABIC);
  assert.ok(dialogs[0].includes('الأوسط'));
  assert.equal(storage.setCalls.length, 1, 'exactly one write');
  assert.deepEqual(JSON.parse(storage.getItem(KEY)), [first, last]);
  assert.deepEqual(cards(dom), [
    { title: 'الأخير', href: 'https://example.com/c' },
    { title: 'الأول', href: 'https://example.com/a' }
  ]);
  assert.equal(deleteButtons(dom).length, 2, 'only the clicked card is gone');
  assert.match(doc.querySelector('[role="status"]').textContent, ARABIC);
  assert.equal(doc.querySelector('[role="alert"]').textContent, '');
  assert.equal(doc.getElementById('empty-message').hidden, true);
  assert.deepEqual(doc.querySelectorAll('#links-list b, #links-list img, #links-list script').length, 0);
  dom.window.close();
});
