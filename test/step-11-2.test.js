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

const links = [
  {
    id: 'a',
    url: 'https://Example.com/Alpha',
    title: 'الأول',
    note: 'ملاحظة فريدة',
    tags: ['عمل', 'Work'],
    favorite: false,
    createdAt: '2026-01-01T00:00:00.000Z'
  },
  {
    id: 'b',
    url: 'https://example.org/beta-path',
    title: 'Beta Link',
    note: 'Second note',
    tags: ['منزل'],
    favorite: false,
    createdAt: '2026-02-01T00:00:00.000Z'
  },
  {
    id: 'c',
    url: 'http://example.net/gamma',
    title: 'Third',
    note: 'ملاحظة * ثالثة',
    tags: ['برمجة'],
    favorite: false,
    createdAt: '2026-03-01T00:00:00.000Z'
  }
];

function ids(doc) {
  return Array.from(doc.querySelectorAll('#links-list > li > a'), (a) =>
    a.getAttribute('href').split('/')[2]);
}

function search(dom, value) {
  const input = dom.window.document.getElementById('search-input');
  input.value = value;
  input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
}

test('title and note each match on their own, ignoring case and trimming the query', async () => {
  const storage = makeStorage(JSON.stringify(links));
  const { dom, errors } = await boot(storage);
  const doc = dom.window.document;

  search(dom, '  beta LINK  ');
  assert.deepEqual(ids(doc), ['example.org'], 'title match is case-insensitive');
  search(dom, 'SECOND NOTE');
  assert.deepEqual(ids(doc), ['example.org'], 'note match is case-insensitive');
  search(dom, 'ملاحظة فريدة');
  assert.deepEqual(ids(doc), ['Example.com'], 'Arabic note match');
  search(dom, 'الأول');
  assert.deepEqual(ids(doc), ['Example.com'], 'Arabic title match');

  assert.deepEqual(storage.setCalls, []);
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('url matches the stored string as typed and tags match case-insensitively', async () => {
  const storage = makeStorage(JSON.stringify(links));
  const { dom, errors } = await boot(storage);
  const doc = dom.window.document;

  search(dom, 'example.com/ALPHA');
  assert.deepEqual(ids(doc), ['Example.com'], 'stored url case is preserved for matching');
  search(dom, 'EXAMPLE.ORG');
  assert.deepEqual(ids(doc), ['example.org']);
  search(dom, 'WORK');
  assert.deepEqual(ids(doc), ['Example.com'], 'a tag matches on its own');
  search(dom, 'منزل');
  assert.deepEqual(ids(doc), ['example.org']);
  search(dom, '  ');
  assert.equal(doc.querySelectorAll('#links-list > li').length, 3, 'whitespace query shows every record');
  search(dom, '');
  assert.equal(doc.querySelectorAll('#links-list > li').length, 3, 'clearing restores the full list');

  assert.deepEqual(storage.setCalls, []);
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('special characters are literal text, not a regular expression', async () => {
  const storage = makeStorage(JSON.stringify(links));
  const { dom, errors } = await boot(storage);
  const doc = dom.window.document;

  search(dom, '(');
  assert.equal(doc.querySelectorAll('#links-list > li').length, 0, 'an unmatched "(" is harmless');
  search(dom, '*');
  assert.deepEqual(ids(doc), ['example.net'], '"*" matches only the literal asterisk in a note');
  search(dom, '[');
  assert.equal(doc.querySelectorAll('#links-list > li').length, 0, 'an unmatched "[" is harmless');

  assert.deepEqual(errors, []);
  dom.window.close();
});

test('text search and the tag filter apply together and clearing the tag keeps the query', async () => {
  const storage = makeStorage(JSON.stringify(links));
  const { dom, errors } = await boot(storage);
  const doc = dom.window.document;

  doc.querySelector('#tag-controls button[data-tag="عمل"]').click();
  assert.deepEqual(ids(doc), ['Example.com'], 'tag filter alone');
  search(dom, 'alpha');
  assert.deepEqual(ids(doc), ['Example.com'], 'both filters accept the same record');
  search(dom, 'منزل');
  assert.equal(doc.querySelectorAll('#links-list > li').length, 0, 'both filters intersect');

  doc.getElementById('clear-tag-filter').click();
  assert.deepEqual(ids(doc), ['example.org'], 'clearing the tag filter keeps the query');
  search(dom, '');
  assert.equal(doc.querySelectorAll('#links-list > li').length, 3);
  assert.deepEqual(storage.setCalls, []);
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('filterLinksByQuery reads stored records and never mutates the stored shape', async () => {
  const storage = makeStorage(JSON.stringify(links));
  const { dom, errors } = await boot(storage);
  const api = dom.window.Rawabit;
  const source = api.loadLinks();
  const before = JSON.stringify(source);
  const plain = (value) => JSON.parse(JSON.stringify(value));

  assert.equal(typeof api.filterLinksByQuery, 'function');
  assert.deepEqual(plain(api.filterLinksByQuery(source, 'WORK')), [links[0]]);
  assert.deepEqual(plain(api.filterLinksByQuery(source, '')), plain(source));
  assert.equal(JSON.stringify(source), before, 'the input array is unchanged');
  assert.equal(storage.getItem(KEY), JSON.stringify(links), 'storage bytes are unchanged');
  assert.deepEqual(storage.setCalls, []);
  assert.deepEqual(errors, []);
  dom.window.close();
});
