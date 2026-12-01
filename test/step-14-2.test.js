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
  map[KEY] = raw;
  return {
    getItem(key) {
      return Object.prototype.hasOwnProperty.call(map, key) ? map[key] : null;
    },
    setItem(key, value) {
      map[key] = String(value);
    },
    removeItem(key) {
      delete map[key];
    },
    clear() {}
  };
}

async function boot(records) {
  const inlined = html.replace('<script src="app.js"></script>', `<script>${js}</script>`);
  const errors = [];
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', (error) => errors.push(error));
  const dom = new JSDOM(inlined, {
    runScripts: 'dangerously',
    url: 'https://rawabit.test/',
    virtualConsole,
    beforeParse(window) {
      Object.defineProperty(window, 'localStorage', {
        configurable: true,
        value: makeStorage(JSON.stringify(records))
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

function record(id, favorite) {
  return {
    id,
    url: 'https://example.com/' + id,
    title: 'عنوان ' + id,
    note: 'ملاحظة ' + id,
    tags: ['وسم'],
    favorite,
    createdAt: '2026-01-01T00:00:00.000Z'
  };
}

function card(dom, id) {
  const button = Array.from(dom.window.document.querySelectorAll('#links-list button.link-favorite'))
    .find((candidate) => candidate.getAttribute('data-id') === id);
  assert.ok(button, 'favorite button for ' + id + ' exists');
  return { button, item: button.closest('li') };
}

test('both favorite states render with Arabic labels, aria-pressed and an is-favorite class', async () => {
  const dom = await boot([record('a', false), record('b', true)]);
  const plain = card(dom, 'a');
  const favorite = card(dom, 'b');

  assert.equal(plain.button.getAttribute('aria-pressed'), 'false');
  assert.equal(favorite.button.getAttribute('aria-pressed'), 'true');

  const plainLabel = plain.button.getAttribute('aria-label');
  const favoriteLabel = favorite.button.getAttribute('aria-label');
  assert.match(plainLabel, ARABIC, 'the plain control has an Arabic label');
  assert.match(favoriteLabel, ARABIC, 'the favorite control has an Arabic label');
  assert.match(plainLabel, /إضافة/, 'the plain control offers to add to favorites');
  assert.match(favoriteLabel, /إزالة/, 'the favorite control offers to remove from favorites');
  assert.notEqual(plainLabel, favoriteLabel, 'the label reflects the current boolean');

  assert.equal(plain.item.classList.contains('is-favorite'), false);
  assert.equal(favorite.item.classList.contains('is-favorite'), true, 'the favorite item is marked');
  assert.equal(plain.item.querySelector('a').textContent, 'عنوان a');
  assert.equal(favorite.item.querySelector('a').textContent, 'عنوان b');
  dom.window.close();
});

test('the control has data-id, a type and Arabic text set with textContent only', async () => {
  const dom = await boot([record('a', false), record('b', true)]);
  const plain = card(dom, 'a').button;
  const favorite = card(dom, 'b').button;

  assert.equal(plain.getAttribute('data-id'), 'a');
  assert.equal(favorite.getAttribute('data-id'), 'b');
  assert.equal(plain.getAttribute('type'), 'button', 'the control does not submit the form');
  assert.equal(favorite.getAttribute('type'), 'button');
  assert.match(plain.textContent, ARABIC);
  assert.match(favorite.textContent, ARABIC);
  assert.equal(plain.innerHTML, plain.textContent, 'plain label is text only');
  assert.equal(favorite.innerHTML, favorite.textContent, 'favorite label is text only');
  assert.equal(plain.children.length, 0);
  assert.equal(favorite.children.length, 0);
  assert.doesNotMatch(js, /innerHTML|insertAdjacentHTML|outerHTML/);
  dom.window.close();
});

test('content nodes keep their text beside the new control', async () => {
  const dom = await boot([record('a', true)]);
  const item = card(dom, 'a').item;
  assert.equal(item.querySelector('a').textContent, 'عنوان a', 'title is scoped to the anchor');
  assert.equal(item.querySelector('.link-note').textContent, 'ملاحظة a', 'note is scoped to its span');
  assert.deepEqual(Array.from(item.querySelectorAll('.link-tags > li'), (li) => li.textContent), ['وسم']);
  assert.equal(item.querySelector('.link-edit').textContent, 'تعديل');
  assert.equal(item.querySelector('.link-delete').textContent, 'حذف');
  dom.window.close();
});

test('the RTL list and the favorite class have distinct visual styling', async () => {
  const dom = await boot([record('a', true)]);
  assert.equal(dom.window.document.documentElement.getAttribute('dir'), 'rtl');
  assert.match(css, /direction:\s*rtl/);
  assert.match(css, /\.links-list\s*>\s*li\.is-favorite/);
  assert.match(css, /\.link-favorite/);
  dom.window.close();
});
