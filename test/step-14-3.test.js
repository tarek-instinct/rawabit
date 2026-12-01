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

function makeStorage(raw, failWrites) {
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
      if (failWrites) throw new Error('storage is full');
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

function record(id, favorite, title) {
  return {
    id,
    url: 'https://example.com/' + id,
    title: title || 'عنوان ' + id,
    note: 'ملاحظة ' + id,
    tags: ['وسم'],
    favorite,
    createdAt: '2026-01-01T00:00:00.000Z'
  };
}

const first = record('a', false);
const middle = record('b', true);
const last = record('c', false);
const records = [first, middle, last];

function button(dom, id) {
  const found = Array.from(dom.window.document.querySelectorAll('#links-list button.link-favorite'))
    .find((candidate) => candidate.getAttribute('data-id') === id);
  assert.ok(found, 'favorite button for ' + id + ' exists');
  return found;
}

function clickFavorite(dom, id) {
  const found = button(dom, id);
  found.click();
}

function state(dom, id) {
  const found = button(dom, id);
  const item = found.closest('li');
  return {
    favorite: item.classList.contains('is-favorite'),
    pressed: found.getAttribute('aria-pressed'),
    label: found.getAttribute('aria-label')
  };
}

function storedRecords(storage) {
  return JSON.parse(JSON.stringify(JSON.parse(storage.getItem(KEY))));
}

function favoriteLabel(favorite, title) {
  return favorite
    ? 'إزالة الرابط «' + title + '» من المفضلة'
    : 'إضافة الرابط «' + title + '» إلى المفضلة';
}

test('one click writes once, re-renders and keeps the state after a fresh jsdom load', async () => {
  const storage = makeStorage(JSON.stringify(records));
  const pageOne = await boot(storage);
  const docOne = pageOne.window.document;

  assert.equal(docOne.querySelectorAll('#links-list button.link-favorite').length, 3, 'init rendered every card');
  assert.deepEqual(state(pageOne, 'a'), {
    favorite: false,
    pressed: 'false',
    label: favoriteLabel(false, 'عنوان a')
  });

  clickFavorite(pageOne, 'a');

  assert.equal(storage.setCalls.length, 1, 'one write for the click');
  const expected = JSON.parse(JSON.stringify(records));
  expected[0].favorite = true;
  assert.deepEqual(storedRecords(storage), expected, 'only record a changed');
  assert.deepEqual(state(pageOne, 'a'), {
    favorite: true,
    pressed: 'true',
    label: favoriteLabel(true, 'عنوان a')
  }, 'renderLinks ran again after the write');
  assert.equal(docOne.getElementById('error-message').textContent, '');
  const raw = storage.getItem(KEY);
  pageOne.window.close();

  const pageTwo = await boot(storage);
  assert.equal(storage.getItem(KEY), raw, 'the reload itself wrote nothing');
  assert.equal(storage.setCalls.length, 1, 'no extra write after reload');
  assert.equal(state(pageTwo, 'a').favorite, true, 'the saved favorite state survived reload');
  assert.equal(state(pageTwo, 'a').pressed, 'true');
  assert.equal(state(pageTwo, 'b').favorite, true);
  assert.equal(state(pageTwo, 'c').favorite, false);
  pageTwo.window.close();
});

test('two clicks restore the original boolean with exactly one write per click', async () => {
  const storage = makeStorage(JSON.stringify(records));
  const dom = await boot(storage);

  clickFavorite(dom, 'a');
  assert.equal(storage.setCalls.length, 1);
  assert.equal(storedRecords(storage)[0].favorite, true);

  clickFavorite(dom, 'a');
  assert.equal(storage.setCalls.length, 2, 'a second click made exactly one more write');
  assert.equal(storedRecords(storage)[0].favorite, false, 'the original boolean is back');
  assert.deepEqual(state(dom, 'a'), {
    favorite: false,
    pressed: 'false',
    label: favoriteLabel(false, 'عنوان a')
  });
  dom.window.close();
});

test('two clicks after a reload return to the boolean seen at reload', async () => {
  const storage = makeStorage(JSON.stringify(records));
  const firstPage = await boot(storage);
  clickFavorite(firstPage, 'a');
  firstPage.window.close();

  const secondPage = await boot(storage);
  const atReload = storedRecords(storage)[0].favorite;
  assert.equal(atReload, true);
  clickFavorite(secondPage, 'a');
  assert.equal(storage.setCalls.length, 2);
  assert.equal(storedRecords(storage)[0].favorite, false);
  clickFavorite(secondPage, 'a');
  assert.equal(storage.setCalls.length, 3, 'one write per click');
  assert.equal(storedRecords(storage)[0].favorite, atReload);
  secondPage.window.close();
});

test('a failed save shows an Arabic error and leaves the displayed state unchanged', async () => {
  const raw = JSON.stringify(records);
  const storage = makeStorage(raw, true);
  const dom = await boot(storage);
  const doc = dom.window.document;
  const before = state(dom, 'a');

  clickFavorite(dom, 'a');

  assert.equal(storage.setCalls.length, 1, 'saveLinks attempted one write');
  assert.equal(storage.getItem(KEY), raw, 'no partial change was stored');
  const error = doc.getElementById('error-message').textContent;
  assert.match(error, ARABIC, 'the failure is reported in Arabic');
  assert.notEqual(error, '');
  assert.equal(doc.querySelector('[role="status"]').textContent, '', 'no success status without a save');
  assert.deepEqual(state(dom, 'a'), before, 'the displayed state did not change');
  assert.equal(typeof dom.window.Rawabit.handleFavoriteClick, 'function');
  dom.window.close();
});

test('editing a favorite link keeps favorite, id and createdAt and the control still works', async () => {
  const storage = makeStorage(JSON.stringify(records));
  const dom = await boot(storage);
  const api = dom.window.Rawabit;

  assert.equal(state(dom, 'b').favorite, true);
  assert.equal(api.updateLinkById('b', {
    url: 'https://example.com/edited',
    title: 'عنوان معدل',
    note: '',
    tags: ''
  }), true);
  assert.equal(storage.setCalls.length, 1);
  const edited = storedRecords(storage)[1];
  assert.equal(edited.favorite, true, 'Task #12 preserves favorite');
  assert.equal(edited.id, 'b');
  assert.equal(edited.createdAt, middle.createdAt);
  assert.equal(edited.title, 'عنوان معدل');

  api.renderLinks(api.loadLinks());
  assert.equal(state(dom, 'b').favorite, true);
  clickFavorite(dom, 'b');
  assert.equal(storage.setCalls.length, 2, 'the control works after an edit');
  assert.equal(storedRecords(storage)[1].favorite, false);
  dom.window.close();
});
