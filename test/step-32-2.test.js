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
const EMPTY_IDS = ['empty-message', 'favorites-empty-message', 'search-empty-message'];

function makeStorage(raw, options) {
  const settings = options || {};
  const map = Object.create(null);
  if (raw !== undefined) map[KEY] = raw;
  return {
    getItem(key) {
      if (settings.failRead) throw new Error('storage read failed');
      return Object.prototype.hasOwnProperty.call(map, key) ? map[key] : null;
    },
    setItem(key, value) {
      if (settings.failWrite) throw new Error('storage write failed');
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

function record(id, favorite) {
  return {
    id: id,
    url: 'https://example.com/' + id,
    title: 'عنوان ' + id,
    note: 'ملاحظة ' + id,
    tags: ['عمل'],
    favorite: favorite === true,
    createdAt: '2026-01-01T00:00:00.000Z'
  };
}

function submit(dom, values) {
  const doc = dom.window.document;
  for (const field of ['url', 'title', 'note', 'tags']) {
    doc.getElementById(field).value = values[field] === undefined ? '' : values[field];
  }
  doc.getElementById('add-link-form')
    .dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
}

function visibleEmptyIds(doc) {
  return EMPTY_IDS.filter((id) => doc.getElementById(id).hidden === false);
}

function announced(node) {
  return {
    role: node.getAttribute('role'),
    live: node.getAttribute('aria-live'),
    atomic: node.getAttribute('aria-atomic')
  };
}

test('status, alert and empty-state messages are announced in Arabic RTL regions', async () => {
  const { dom, errors } = await boot(makeStorage());
  const doc = dom.window.document;
  const status = doc.getElementById('status-message');
  const error = doc.getElementById('error-message');

  assert.deepEqual(announced(status), { role: 'status', live: 'polite', atomic: 'true' });
  assert.deepEqual(announced(error), { role: 'alert', live: 'assertive', atomic: 'true' });
  for (const id of EMPTY_IDS) {
    const node = doc.getElementById(id);
    assert.deepEqual(announced(node), { role: 'status', live: 'polite', atomic: 'true' }, id);
    assert.ok(ARABIC.test(node.textContent), id + ' is Arabic');
  }
  assert.deepEqual(visibleEmptyIds(doc), ['empty-message'], 'only the empty-library state is visible');

  submit(dom, { url: 'https://example.com/جديد', title: 'عنوان جديد' });
  assert.match(status.textContent, /تمت إضافة/);
  assert.equal(error.textContent, '');
  assert.deepEqual(visibleEmptyIds(doc), [], 'no empty state is visible with a saved link');

  const search = doc.getElementById('search-input');
  search.value = 'لا يوجد هذا النص';
  search.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  assert.deepEqual(visibleEmptyIds(doc), ['search-empty-message']);

  doc.getElementById('favorites-only').checked = true;
  doc.getElementById('favorites-only').dispatchEvent(new dom.window.Event('change', { bubbles: true }));
  assert.deepEqual(visibleEmptyIds(doc), ['favorites-empty-message'], 'one empty state at a time');
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('showError and showStatus replace the old message and failed saves stay announced', async () => {
  const storage = makeStorage(JSON.stringify([record('a1', false)]));
  const { dom, errors } = await boot(storage);
  const doc = dom.window.document;
  const status = doc.getElementById('status-message');
  const error = doc.getElementById('error-message');

  submit(dom, { url: 'https://example.com/a1', title: 'عنوان آخر' });
  assert.match(error.textContent, /محفوظ مسبقاً/);
  assert.match(status.textContent, /تمت إضافة/, 'the warning does not replace the success status');
  const warning = error.textContent;

  submit(dom, { url: 'example.com/بلا مخطط', title: 'عنوان آخر' });
  assert.match(error.textContent, /رابط صحيح/);
  assert.notEqual(error.textContent, warning, 'the old warning is not repeated');
  assert.equal(error.textContent.includes('محفوظ مسبقاً'), false);

  submit(dom, { url: 'https://example.com/new', title: 'رابط جديد' });
  assert.match(status.textContent, /تمت إضافة/);
  assert.equal(error.textContent, '', 'a successful save clears the old alert');
  dom.window.close();

  const failing = makeStorage(JSON.stringify([record('a1', false)]), { failWrite: true });
  const failed = await boot(failing);
  const failedDoc = failed.dom.window.document;
  submit(failed.dom, { url: 'https://example.com/failed', title: 'رابط فاشل' });
  const failure = failedDoc.getElementById('error-message').textContent;
  assert.match(failure, /تعذر حفظ الرابط/);
  assert.ok(ARABIC.test(failure));
  assert.equal(failedDoc.getElementById('status-message').textContent, '', 'no false success message');
  failed.dom.window.Rawabit.refreshView();
  assert.equal(failedDoc.getElementById('error-message').textContent, failure,
    'the failure stays visible after a re-render');
  assert.deepEqual(failed.errors, []);
  failed.dom.window.close();
});

test('an export failure is announced through the alert region, not the status region', async () => {
  const { dom, errors } = await boot(makeStorage(JSON.stringify([record('a1', false)]), { failRead: true }));
  const doc = dom.window.document;
  assert.equal(dom.window.Rawabit.handleExportClick({ preventDefault() {} }), false);
  const error = doc.getElementById('error-message').textContent;
  assert.ok(ARABIC.test(error));
  assert.match(error, /تعذر تصدير/);
  assert.equal(doc.getElementById('status-message').textContent, '');
  assert.ok(ARABIC.test(error));
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('filter-specific empty states use the stored data and stay Arabic', async () => {
  const { dom, errors } = await boot(makeStorage(JSON.stringify([record('a1', true)])));
  const doc = dom.window.document;
  const favorites = doc.getElementById('favorites-only');

  favorites.checked = true;
  favorites.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
  assert.deepEqual(visibleEmptyIds(doc), [], 'the stored favorite is rendered');

  const search = doc.getElementById('search-input');
  search.value = 'لا يوجد هذا النص';
  search.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  assert.deepEqual(visibleEmptyIds(doc), ['search-empty-message'],
    'existing favorites hidden by search do not look like an empty favorites list');

  dom.window.close();

  const noFavorites = await boot(makeStorage(JSON.stringify([record('a1', false)])));
  const otherDoc = noFavorites.dom.window.document;
  const otherFavorites = otherDoc.getElementById('favorites-only');
  otherFavorites.checked = true;
  otherFavorites.dispatchEvent(new noFavorites.dom.window.Event('change', { bubbles: true }));
  assert.deepEqual(visibleEmptyIds(otherDoc), ['favorites-empty-message']);
  assert.ok(ARABIC.test(otherDoc.getElementById('favorites-empty-message').textContent));
  assert.deepEqual(noFavorites.errors, []);
  noFavorites.dom.window.close();
});
