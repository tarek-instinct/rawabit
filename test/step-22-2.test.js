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

function record(id, title, day, tags, favorite) {
  return {
    id,
    url: 'https://example.com/' + id,
    title,
    note: '',
    tags: tags || [],
    favorite: favorite === true,
    createdAt: '2026-01-0' + day + 'T00:00:00.000Z'
  };
}

function cards(doc) {
  return Array.from(doc.querySelectorAll('#links-list > li > a'), (a) => a.textContent);
}

function ids(doc) {
  return Array.from(doc.querySelectorAll('#links-list > li > button.link-edit'),
    (button) => button.getAttribute('data-id'));
}

function chooseSort(dom, value) {
  dom.window.document.getElementById('sort-order').value = value;
}

function sortedIds(dom, value) {
  chooseSort(dom, value);
  const loaded = dom.window.Rawabit.loadLinks();
  const ordered = dom.window.Rawabit.sortLinks(loaded);
  return Array.from(ordered, (link) => link.id);
}

function search(dom, value) {
  const input = dom.window.document.getElementById('search-input');
  input.value = value;
  input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
}

function tagButton(dom, tag) {
  const button = Array.from(dom.window.document.querySelectorAll('#tag-controls > button'))
    .find((item) => item.getAttribute('data-tag') === tag);
  assert.ok(button, 'tag control for ' + tag + ' exists');
  return button;
}

test('sortLinks orders a copy by createdAt or title and leaves the input untouched', async () => {
  const links = [record('b2', 'باء', 3), record('a1', 'ألف', 1), record('c3', 'تاء', 2)];
  const storage = makeStorage(JSON.stringify(links));
  const { dom, errors } = await boot(storage);
  const raw = storage.getItem(KEY);
  const loaded = dom.window.Rawabit.loadLinks();

  assert.deepEqual(sortedIds(dom, 'newest'), ['b2', 'c3', 'a1']);
  assert.deepEqual(sortedIds(dom, 'oldest'), ['a1', 'c3', 'b2']);
  assert.deepEqual(sortedIds(dom, 'title'), ['a1', 'b2', 'c3'], 'titles use Arabic collation');

  const ordered = dom.window.Rawabit.sortLinks(loaded);
  assert.notStrictEqual(ordered, loaded, 'sortLinks returns a new array');
  assert.deepEqual(JSON.parse(JSON.stringify(loaded)),
    JSON.parse(JSON.stringify(links)), 'the loaded array keeps its stored order');
  assert.deepEqual(JSON.parse(JSON.stringify(ordered)),
    JSON.parse(JSON.stringify([record('a1', 'ألف', 1), record('b2', 'باء', 3), record('c3', 'تاء', 2)])));
  assert.equal(storage.getItem(KEY), raw, 'no stored bytes changed');
  assert.deepEqual(storage.setCalls, []);
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('equal createdAt values use an id tie-break independent of storage order', async () => {
  const links = [record('z9', 'متماثل', 1), record('a1', 'متماثل', 1), record('m5', 'متماثل', 1)];
  const forward = await boot(makeStorage(JSON.stringify(links)));
  const reversed = await boot(makeStorage(JSON.stringify(links.slice().reverse())));

  for (const order of ['newest', 'oldest', 'title']) {
    assert.deepEqual(sortedIds(forward.dom, order), ['a1', 'm5', 'z9'], order + ' is stable');
    assert.deepEqual(sortedIds(reversed.dom, order), ['a1', 'm5', 'z9'],
      order + ' does not depend on storage order');
  }
  assert.deepEqual(forward.errors, []);
  assert.deepEqual(reversed.errors, []);
  forward.dom.window.close();
  reversed.dom.window.close();
});

test('missing and non-string createdAt values do not break sorting', async () => {
  const links = [
    { id: 'n', url: 'https://example.com/n', title: 'عنوان', note: '', tags: [], favorite: false, createdAt: null },
    record('v', 'عنوان', 2),
    { id: 'x', url: 'https://example.com/x', title: 'عنوان', note: '', tags: [], favorite: false, createdAt: 123 },
    { id: 'm', url: 'https://example.com/m', title: 'عنوان', note: '', tags: [], favorite: false },
    { id: 's', url: 'https://example.com/s', title: null, note: '', tags: [], favorite: false, createdAt: 'bad' }
  ];
  const storage = makeStorage(JSON.stringify(links));
  const { dom, errors } = await boot(storage);

  assert.deepEqual(sortedIds(dom, 'newest'), ['s', 'v', 'm', 'n', 'x'],
    'string dates are compared as text, blank dates group at the end');
  assert.deepEqual(sortedIds(dom, 'oldest'), ['m', 'n', 'x', 'v', 's'],
    'blank dates group at the start in oldest-first order');
  assert.deepEqual(sortedIds(dom, 'title'), ['s', 'v', 'm', 'n', 'x'],
    'a non-string title sorts as blank and ties fall back to creation');
  assert.deepEqual(storage.setCalls, []);
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('equal titles fall back to creation order in title mode', async () => {
  const links = [record('b2', 'باء', 3), record('a1', 'ألف', 1), record('e5', 'ألف', 5)];
  const { dom, errors } = await boot(makeStorage(JSON.stringify(links)));
  const doc = dom.window.document;

  chooseSort(dom, 'title');
  doc.getElementById('links-list').textContent = '';
  dom.window.Rawabit.renderLinks(dom.window.Rawabit.loadLinks());
  assert.deepEqual(ids(doc), ['e5', 'a1', 'b2'], 'the later equal title comes first');
  assert.deepEqual(cards(doc), ['ألف', 'ألف', 'باء']);
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('sorting composes with search, tag and favorites filtering through renderLinks', async () => {
  const links = [
    record('d4', 'ثاء', 4, ['عمل'], false),
    record('c3', 'تاء', 2, ['منزل'], true),
    record('b2', 'باء', 3, ['عمل'], true),
    record('a1', 'ألف', 1, ['عمل'], true),
    record('e5', 'ألف', 5, ['عمل'], true)
  ];
  const storage = makeStorage(JSON.stringify(links));
  const { dom, errors } = await boot(storage);
  const doc = dom.window.document;
  const raw = storage.getItem(KEY);

  doc.getElementById('favorites-only').checked = true;
  doc.getElementById('favorites-only').dispatchEvent(new dom.window.Event('change', { bubbles: true }));
  tagButton(dom, 'عمل').click();
  search(dom, 'ألف');

  chooseSort(dom, 'newest');
  dom.window.Rawabit.refreshView();
  assert.deepEqual(ids(doc), ['e5', 'a1']);
  chooseSort(dom, 'oldest');
  dom.window.Rawabit.refreshView();
  assert.deepEqual(ids(doc), ['a1', 'e5']);
  chooseSort(dom, 'title');
  dom.window.Rawabit.refreshView();
  assert.deepEqual(ids(doc), ['e5', 'a1'], 'equal titles fall back to newest creation');

  search(dom, '');
  assert.deepEqual(ids(doc), ['e5', 'a1', 'b2'], 'search, tag and favorites all still apply');
  dom.window.Rawabit.renderLinks(dom.window.Rawabit.loadLinks());
  assert.deepEqual(ids(doc), ['e5', 'a1', 'b2', 'c3'],
    'renderLinks itself applies the sort and the favorites filter to the records it receives');
  assert.equal(storage.getItem(KEY), raw);
  assert.deepEqual(storage.setCalls, []);
  assert.deepEqual(errors, []);
  dom.window.close();
});
