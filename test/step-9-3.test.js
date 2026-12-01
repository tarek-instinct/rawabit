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

function submit(dom, values) {
  const doc = dom.window.document;
  for (const [id, value] of Object.entries(values)) doc.getElementById(id).value = value;
  doc.getElementById('add-link-form').dispatchEvent(
    new dom.window.Event('submit', { bubbles: true, cancelable: true })
  );
}

function record(id, title, url, createdAt) {
  return { id, url, title, note: '', tags: [], favorite: false, createdAt };
}

function cards(dom) {
  return Array.from(dom.window.document.querySelectorAll('#links-list > li'), (li) => ({
    title: li.querySelector('a').textContent,
    href: li.querySelector('a').getAttribute('href')
  }));
}

test('a valid add writes once and shows the new card without a reload', async () => {
  const storage = makeStorage();
  const dom = await boot(storage);
  submit(dom, {
    url: 'https://Example.com/New',
    title: 'جديد',
    note: 'ملاحظة',
    tags: 'عمل, منزل'
  });

  const doc = dom.window.document;
  assert.equal(storage.setCalls.length, 1, 'exactly one storage write');
  const stored = JSON.parse(storage.setCalls[0][1]);
  assert.equal(stored.length, 1);
  assert.equal(cards(dom).length, stored.length);
  assert.deepEqual(cards(dom), [{ title: 'جديد', href: 'https://Example.com/New' }]);
  assert.equal(doc.querySelectorAll('#links-list > li').length, 1);
  assert.equal(doc.getElementById('empty-message').hidden, true);
  assert.match(doc.querySelector('[role="status"]').textContent, ARABIC);
  dom.window.close();
});

test('a fresh jsdom over the same store renders the same cards after reload', async () => {
  const storage = makeStorage();
  const first = await boot(storage);
  submit(first, { url: 'https://example.com/one', title: 'واحد', note: '', tags: '' });
  submit(first, { url: 'http://example.com/two', title: 'اثنان', note: '', tags: '' });
  const expected = cards(first);
  assert.equal(expected.length, 2);
  const storedRaw = storage.getItem(KEY);
  first.window.close();

  const second = await boot(storage);
  assert.deepEqual(cards(second), expected);
  assert.deepEqual(storage.setCalls.length, 2, 'reload itself wrote nothing');
  assert.equal(storage.getItem(KEY), storedRaw);
  second.window.close();
});

test('a render-only call writes nothing and leaves stored records byte-identical', async () => {
  const records = [
    record('a', 'أ', 'https://example.com/a', '2026-01-01T00:00:00.000Z'),
    record('b', 'ب', 'https://example.com/b', '2026-02-01T00:00:00.000Z')
  ];
  const storage = makeStorage(JSON.stringify(records));
  const dom = await boot(storage);
  const api = dom.window.Rawabit;
  const before = storage.getItem(KEY);

  api.renderLinks(api.loadLinks());
  api.renderLinks(JSON.parse(JSON.stringify(api.loadLinks())));

  assert.equal(storage.getItem(KEY), before, 'bytes are unchanged');
  assert.deepEqual(storage.setCalls, []);
  assert.equal(dom.window.document.querySelectorAll('#links-list > li').length, 2, 'no duplicates');
  assert.deepEqual(JSON.parse(JSON.stringify(api.loadLinks())), records, 'records are untouched');
  dom.window.close();
});

test('the Arabic empty state is shown for an empty store and hidden once links exist', async () => {
  const emptyStorage = makeStorage();
  const empty = await boot(emptyStorage);
  const message = empty.window.document.getElementById('empty-message');
  assert.ok(message, 'a role=status empty-state element exists');
  assert.equal(message.getAttribute('role'), 'status');
  assert.equal(message.hidden, false);
  assert.match(message.textContent, ARABIC);
  assert.match(message.textContent, /لا توجد روابط/);
  submit(empty, { url: 'https://example.com/a', title: 'أ', note: '', tags: '' });
  assert.equal(message.hidden, true, 'adding a link hides the empty state');
  empty.window.Rawabit.renderLinks([]);
  assert.equal(message.hidden, false, 'rendering an empty list shows it again');
  empty.window.close();

  const filledStorage = makeStorage(JSON.stringify([record('a', 'أ', 'https://example.com/a', '2026-01-01T00:00:00.000Z')]));
  const filled = await boot(filledStorage);
  assert.equal(filled.window.document.getElementById('empty-message').hidden, true);
  filled.window.close();
});
