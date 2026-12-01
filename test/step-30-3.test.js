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
      const probe = { blobs: [], created: [], revoked: [], clicks: [] };
      window.URL.createObjectURL = function (blob) {
        probe.blobs.push(blob);
        const url = 'blob:rawabit/' + probe.created.length;
        probe.created.push(url);
        return url;
      };
      window.URL.revokeObjectURL = function (url) {
        probe.revoked.push(url);
      };
      window.HTMLAnchorElement.prototype.click = function () {
        probe.clicks.push({ download: this.getAttribute('download'), href: this.getAttribute('href') });
      };
      window.__exportProbe = probe;
    }
  });
  for (let i = 0; i < 100 && dom.window.document.documentElement.dataset.appReady !== 'true'; i++) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.equal(dom.window.document.documentElement.dataset.appReady, 'true');
  assert.deepEqual(errors, []);
  return { dom, errors };
}

function record(id, tags, favorite) {
  return {
    id,
    url: 'https://example.com/' + id,
    title: 'عنوان ' + id,
    note: '',
    tags,
    favorite: favorite === true,
    createdAt: '2026-01-0' + id.slice(-1) + 'T00:00:00.000Z'
  };
}

const first = record('a1', ['عمل'], false);
const second = record('b2', ['منزل'], true);
const third = record('c3', ['عمل'], false);

function visibleTitles(dom) {
  return Array.from(dom.window.document.querySelectorAll('#links-list > li > a'),
    (anchor) => anchor.textContent);
}

test('the RTL document exposes a keyboard-accessible Arabic export button wired by init', async () => {
  const storage = makeStorage(JSON.stringify([first, second]));
  const { dom, errors } = await boot(storage);
  const doc = dom.window.document;
  const probe = dom.window.__exportProbe;
  const button = doc.getElementById('export-links');

  assert.equal(doc.documentElement.lang, 'ar');
  assert.equal(doc.documentElement.dir, 'rtl');
  assert.ok(button, 'export button exists after page load');
  assert.equal(button.tagName, 'BUTTON');
  assert.equal(button.type, 'button');
  assert.match(button.textContent, ARABIC);
  assert.match(button.getAttribute('aria-label'), ARABIC);
  assert.equal(button.hidden, false);
  button.focus();
  assert.equal(doc.activeElement, button, 'the button can be focused by keyboard');

  button.click();

  assert.equal(probe.created.length, 1, 'init attached the click handler');
  assert.equal(probe.clicks[0].download, 'rawabit-links.json');
  assert.match(doc.getElementById('status-message').textContent, /تم تصدير/);
  assert.equal(doc.getElementById('error-message').textContent, '');
  assert.deepEqual(storage.setCalls, []);
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('export covers every stored link while tag, search and favorites filters narrow the view', async () => {
  const raw = JSON.stringify([first, second, third]);
  const storage = makeStorage(raw);
  const { dom, errors } = await boot(storage);
  const doc = dom.window.document;
  const probe = dom.window.__exportProbe;

  const tagButton = Array.from(doc.querySelectorAll('#tag-controls button.tag-control'))
    .find((button) => button.getAttribute('data-tag') === 'عمل');
  assert.ok(tagButton, 'the tag filter button is rendered');
  tagButton.click();
  assert.deepEqual(new Set(visibleTitles(dom)), new Set(['عنوان a1', 'عنوان c3']));

  const search = doc.getElementById('search-input');
  search.value = 'a1';
  search.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  assert.deepEqual(visibleTitles(dom), ['عنوان a1']);

  const favorites = doc.getElementById('favorites-only');
  favorites.checked = true;
  favorites.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
  assert.deepEqual(visibleTitles(dom), [], 'no visible card matches all three filters');

  doc.getElementById('export-links').click();

  assert.equal(probe.created.length, 1);
  assert.deepEqual(JSON.parse(await probe.blobs[0].text()),
    JSON.parse(JSON.stringify([first, second, third])), 'export ignores the active filters');
  assert.equal(storage.getItem(KEY), raw);
  assert.deepEqual(storage.setCalls, []);
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('add and favorite controls still work with export wired into init', async () => {
  const storage = makeStorage(JSON.stringify([first, second]));
  const { dom, errors } = await boot(storage);
  const doc = dom.window.document;
  const probe = dom.window.__exportProbe;

  for (const [id, value] of Object.entries({
    url: 'https://example.com/new', title: 'جديد', note: '', tags: 'وسم'
  })) doc.getElementById(id).value = value;
  doc.getElementById('add-link-form').dispatchEvent(
    new dom.window.Event('submit', { bubbles: true, cancelable: true })
  );
  assert.equal(storage.setCalls.length, 1);
  assert.equal(visibleTitles(dom).length, 3);

  const favoriteButton = Array.from(doc.querySelectorAll('#links-list button.link-favorite'))
    .find((button) => button.getAttribute('data-id') === 'a1');
  assert.ok(favoriteButton);
  favoriteButton.click();
  assert.equal(storage.setCalls.length, 2);
  assert.equal(JSON.parse(storage.getItem(KEY))[0].favorite, true);

  doc.getElementById('export-links').click();
  const exported = JSON.parse(await probe.blobs[0].text());
  assert.equal(exported.length, 3);
  assert.equal(exported[0].favorite, true);
  assert.equal(exported[2].title, 'جديد');
  assert.equal(storage.setCalls.length, 2, 'export adds no write');
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('an empty store reports a clear Arabic message instead of an empty download', async () => {
  const storage = makeStorage(JSON.stringify([]));
  const { dom, errors } = await boot(storage);
  const doc = dom.window.document;
  const probe = dom.window.__exportProbe;

  doc.getElementById('export-links').click();

  assert.match(doc.getElementById('status-message').textContent, /لا توجد روابط لتصديرها/);
  assert.deepEqual(probe.created, []);
  assert.deepEqual(probe.clicks, []);
  assert.deepEqual(storage.setCalls, []);
  assert.deepEqual(errors, []);
  dom.window.close();
});
