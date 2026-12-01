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

function record(id, title, tags, createdAt) {
  return {
    id,
    url: 'https://example.com/' + id,
    title,
    note: '',
    tags,
    favorite: false,
    createdAt
  };
}

const a = record('a', 'الرابط أ', ['عمل'], '2026-01-01T00:00:00.000Z');
const b = record('b', 'الرابط ب', ['منزل'], '2026-02-01T00:00:00.000Z');
const c = record('c', 'الرابط ج', ['عمل', 'منزل'], '2026-03-01T00:00:00.000Z');

function titles(dom) {
  return Array.from(dom.window.document.querySelectorAll('#links-list > li'),
    (li) => li.querySelector('a').textContent);
}

function tagButton(dom, tag) {
  const found = Array.from(dom.window.document.querySelectorAll('#tag-controls > button'))
    .find((button) => button.getAttribute('data-tag') === tag);
  assert.ok(found, 'tag button ' + tag + ' exists');
  return found;
}

function submitForm(dom, values) {
  const doc = dom.window.document;
  for (const [name, value] of Object.entries(values)) doc.getElementById(name).value = value;
  doc.getElementById('add-link-form').dispatchEvent(
    new dom.window.Event('submit', { bubbles: true, cancelable: true })
  );
}

function clickCardButton(dom, id, className) {
  const button = dom.window.document.querySelector(
    '#links-list button.' + className + '[data-id="' + id + '"]'
  );
  assert.ok(button, className + ' button for ' + id + ' exists');
  button.click();
}

test('choosing a tag shows only its cards; clicking it again restores all cards without writes', async () => {
  const storage = makeStorage(JSON.stringify([a, b, c]));
  const { dom, errors } = await boot(storage);
  const doc = dom.window.document;
  const raw = storage.getItem(KEY);

  tagButton(dom, 'عمل').click();
  assert.deepEqual(titles(dom), ['الرابط ج', 'الرابط أ'], 'only links carrying عمل are visible');
  assert.equal(tagButton(dom, 'عمل').getAttribute('aria-pressed'), 'true');
  assert.equal(tagButton(dom, 'منزل').getAttribute('aria-pressed'), 'false');
  assert.equal(doc.getElementById('clear-tag-filter').hidden, false);
  assert.equal(doc.getElementById('empty-message').hidden, true);

  tagButton(dom, 'عمل').click();
  assert.deepEqual(titles(dom), ['الرابط ج', 'الرابط ب', 'الرابط أ'], 'all links are back');
  assert.equal(tagButton(dom, 'عمل').getAttribute('aria-pressed'), 'false');
  assert.equal(doc.getElementById('clear-tag-filter').hidden, true);
  assert.equal(storage.getItem(KEY), raw, 'filtering changed no stored bytes');
  assert.deepEqual(storage.setCalls, [], 'filtering wrote nothing');
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('switching tags and the clear control both reset the filtered list', async () => {
  const storage = makeStorage(JSON.stringify([a, b, c]));
  const { dom, errors } = await boot(storage);
  const doc = dom.window.document;

  tagButton(dom, 'عمل').click();
  tagButton(dom, 'منزل').click();
  assert.deepEqual(titles(dom), ['الرابط ج', 'الرابط ب']);
  assert.equal(tagButton(dom, 'عمل').getAttribute('aria-pressed'), 'false');
  assert.equal(tagButton(dom, 'منزل').getAttribute('aria-pressed'), 'true');

  doc.getElementById('clear-tag-filter').click();
  assert.deepEqual(titles(dom), ['الرابط ج', 'الرابط ب', 'الرابط أ']);
  assert.equal(tagButton(dom, 'منزل').getAttribute('aria-pressed'), 'false');
  assert.deepEqual(storage.setCalls, []);
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('an active filter survives add, edit and delete of links', async () => {
  const storage = makeStorage(JSON.stringify([a, b, c]));
  const { dom, errors } = await boot(storage);
  const doc = dom.window.document;

  tagButton(dom, 'عمل').click();
  submitForm(dom, {
    url: 'https://example.com/new',
    title: 'جديد',
    note: '',
    tags: 'عمل'
  });
  assert.equal(doc.getElementById('error-message').textContent, '');
  assert.equal(storage.setCalls.length, 1);
  assert.deepEqual(titles(dom), ['جديد', 'الرابط ج', 'الرابط أ'],
    'the new matching card joins the filtered list');
  assert.equal(tagButton(dom, 'عمل').getAttribute('aria-pressed'), 'true');

  clickCardButton(dom, 'a', 'link-edit');
  submitForm(dom, {
    url: 'https://example.com/a',
    title: 'الرابط أ',
    note: '',
    tags: 'منزل'
  });
  assert.equal(doc.getElementById('error-message').textContent, '');
  assert.equal(storage.setCalls.length, 2);
  assert.deepEqual(titles(dom), ['جديد', 'الرابط ج'],
    'a link edited away from the tag leaves the filtered list');

  clickCardButton(dom, 'c', 'link-delete');
  assert.equal(storage.setCalls.length, 3);
  assert.deepEqual(titles(dom), ['جديد'], 'the filter still applies after deletion');
  assert.equal(tagButton(dom, 'عمل').getAttribute('aria-pressed'), 'true');
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('removing the last link with the active tag clears the filter instead of showing an empty list', async () => {
  const storage = makeStorage(JSON.stringify([a, b]));
  const { dom, errors } = await boot(storage);
  const doc = dom.window.document;

  tagButton(dom, 'عمل').click();
  assert.deepEqual(titles(dom), ['الرابط أ']);
  clickCardButton(dom, 'a', 'link-delete');
  assert.deepEqual(titles(dom), ['الرابط ب'], 'all remaining links come back');
  assert.equal(doc.getElementById('empty-message').hidden, true);
  assert.equal(doc.getElementById('clear-tag-filter').hidden, true);
  assert.equal(doc.querySelectorAll('#tag-controls > button[aria-pressed="true"]').length, 0);
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('editing away the last tagged link clears the filter and an empty store shows the empty state', async () => {
  const storage = makeStorage(JSON.stringify([a, b]));
  const { dom, errors } = await boot(storage);
  const doc = dom.window.document;

  tagButton(dom, 'عمل').click();
  clickCardButton(dom, 'a', 'link-edit');
  submitForm(dom, {
    url: 'https://example.com/a',
    title: 'الرابط أ',
    note: '',
    tags: ''
  });
  assert.deepEqual(titles(dom), ['الرابط ب', 'الرابط أ'], 'the filter was released');
  assert.equal(doc.getElementById('clear-tag-filter').hidden, true);

  tagButton(dom, 'منزل').click();
  clickCardButton(dom, 'b', 'link-delete');
  assert.deepEqual(titles(dom), ['الرابط أ']);
  assert.equal(doc.getElementById('empty-message').hidden, true);
  assert.deepEqual(errors, []);
  dom.window.close();
});
