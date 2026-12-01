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

async function boot(storage, markup) {
  const page = markup || html;
  const inlined = page.replace('<script src="app.js"></script>', `<script>${js}</script>`);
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

function record(id, title, day) {
  return {
    id,
    url: 'https://example.com/' + id,
    title,
    note: '',
    tags: [],
    favorite: false,
    createdAt: '2026-01-0' + day + 'T00:00:00.000Z'
  };
}

const links = [record('a1', 'ألف', 1), record('b2', 'باء', 3), record('c3', 'تاء', 2)];

function cards(doc) {
  return Array.from(doc.querySelectorAll('#links-list > li > a'), (a) => a.textContent);
}

function setSort(dom, value) {
  const control = dom.window.document.getElementById('sort-order');
  control.value = value;
  control.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
}

test('an Arabic RTL sort control offers newest, oldest and title with newest selected', async () => {
  const storage = makeStorage(JSON.stringify(links));
  const { dom, errors } = await boot(storage);
  const doc = dom.window.document;
  const control = doc.getElementById('sort-order');

  assert.equal(doc.documentElement.lang, 'ar');
  assert.equal(doc.documentElement.dir, 'rtl');
  assert.ok(control, 'the sort control exists');
  assert.equal(control.tagName, 'SELECT');
  assert.equal(control.getAttribute('aria-controls'), 'links-list');
  const label = doc.querySelector('label[for="sort-order"]');
  assert.ok(label, 'a label points at the sort control');
  assert.match(label.textContent, ARABIC);
  assert.deepEqual(
    Array.from(control.options, (option) => [option.value, option.textContent]),
    [['newest', 'الأحدث أولاً'], ['oldest', 'الأقدم أولاً'], ['title', 'حسب العنوان']]
  );
  assert.equal(control.value, 'newest', 'newest first is the default');
  assert.deepEqual(cards(doc), ['باء', 'تاء', 'ألف'], 'the default keeps creation-time order');
  assert.deepEqual(storage.setCalls, []);
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('each option changes the first rendered card without writing to storage', async () => {
  const storage = makeStorage(JSON.stringify(links));
  const { dom, errors } = await boot(storage);
  const doc = dom.window.document;
  const raw = storage.getItem(KEY);

  setSort(dom, 'oldest');
  assert.equal(cards(doc)[0], 'ألف', 'oldest first puts the earliest card first');
  assert.deepEqual(cards(doc), ['ألف', 'تاء', 'باء']);

  setSort(dom, 'title');
  assert.equal(cards(doc)[0], 'ألف', 'title order starts with the first Arabic title');
  assert.deepEqual(cards(doc), ['ألف', 'باء', 'تاء'], 'Arabic titles use Arabic collation');

  setSort(dom, 'newest');
  assert.equal(cards(doc)[0], 'باء', 'the default order comes back');
  assert.deepEqual(cards(doc), ['باء', 'تاء', 'ألف']);

  assert.equal(storage.getItem(KEY), raw, 'sorting changed no stored bytes');
  assert.deepEqual(storage.setCalls, [], 'sorting never writes');
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('init and the sort handler still work when the control is absent', async () => {
  const markup = html.replace(
    /<div class="search-field">\s*<label for="sort-order">.*?<\/label>\s*<select id="sort-order"[\s\S]*?<\/select>\s*<\/div>/,
    ''
  );
  assert.equal(markup.includes('id="sort-order"'), false, 'the test removed the control');
  const storage = makeStorage(JSON.stringify(links));
  const { dom, errors } = await boot(storage, markup);

  assert.deepEqual(cards(dom.window.document), ['باء', 'تاء', 'ألف']);
  assert.equal(dom.window.Rawabit.getSortOrder(), 'newest');
  assert.equal(dom.window.Rawabit.handleSortChange(), true);
  assert.deepEqual(cards(dom.window.document), ['باء', 'تاء', 'ألف']);
  assert.deepEqual(storage.setCalls, []);
  assert.deepEqual(errors, []);
  dom.window.close();
});
