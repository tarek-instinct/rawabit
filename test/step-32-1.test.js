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
    tags: ['عمل', 'منزل'],
    favorite: favorite === true,
    createdAt: '2026-01-01T00:00:00.000Z'
  };
}

function buttons(doc, selector) {
  return Array.from(doc.querySelectorAll(selector));
}

test('every generated card button has an Arabic accessible name with the link title and a button type', async () => {
  const storage = makeStorage(JSON.stringify([record('a1', false), record('b2', true)]));
  const { dom, errors } = await boot(storage);
  const doc = dom.window.document;
  const items = buttons(doc, '#links-list > li');
  assert.equal(items.length, 2);

  for (const item of items) {
    const title = item.querySelector('a').textContent;
    const found = buttons(item, 'button');
    assert.equal(found.length, 3, 'favorite, edit and delete controls on each card');
    const classes = ['link-favorite', 'link-edit', 'link-delete'];
    for (let index = 0; index < found.length; index += 1) {
      const button = found[index];
      assert.equal(button.tagName, 'BUTTON');
      assert.equal(button.getAttribute('type'), 'button', classes[index] + ' cannot submit the form');
      assert.equal(button.getAttribute('data-id'), item.querySelector('.' + classes[index]).getAttribute('data-id'));
      const label = button.getAttribute('aria-label');
      assert.ok(label && ARABIC.test(label), classes[index] + ' has an Arabic accessible name');
      assert.ok(label.includes(title), classes[index] + ' includes the link title: ' + label);
    }
    assert.ok(/^(★ مفضلة|☆ إضافة إلى المفضلة)$/.test(found[0].textContent));
    assert.equal(found[1].textContent, 'تعديل', 'the visible edit name did not change');
    assert.equal(found[2].textContent, 'حذف', 'the visible delete name did not change');
    assert.match(found[1].getAttribute('aria-label'), /تعديل/);
    assert.match(found[2].getAttribute('aria-label'), /حذف/);
  }
  assert.notEqual(items[0].querySelector('.link-edit').getAttribute('aria-label'),
    items[1].querySelector('.link-edit').getAttribute('aria-label'),
    'the two edit buttons are distinguishable by title');
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('tag controls keep their tag data and gain Arabic accessible names and accurate aria-pressed', async () => {
  const storage = makeStorage(JSON.stringify([record('a1', false)]));
  const { dom, errors } = await boot(storage);
  const doc = dom.window.document;
  const filterButtons = buttons(doc, '#tag-controls > button');
  assert.equal(filterButtons.length, 2);

  for (const button of filterButtons) {
    const tag = button.getAttribute('data-tag');
    assert.equal(button.getAttribute('type'), 'button');
    assert.ok(tag);
    const label = button.getAttribute('aria-label');
    assert.ok(label && ARABIC.test(label), 'Arabic accessible name for the tag filter');
    assert.ok(label.includes(tag), 'the name names the tag: ' + label);
    assert.equal(button.textContent, 'تصفية بوسم: ' + tag, 'the visible name did not change');
  }
  const editButtons = buttons(doc, '#tag-edit-controls > button');
  assert.equal(editButtons.length, 4);
  for (const button of editButtons) {
    assert.equal(button.getAttribute('type'), 'button');
    assert.ok(button.getAttribute('data-tag'));
    assert.ok(ARABIC.test(button.getAttribute('aria-label') || ''));
  }
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('aria-pressed follows favorite and tag state after every refreshView', async () => {
  const storage = makeStorage(JSON.stringify([record('a1', false), record('b2', true)]));
  const { dom, errors } = await boot(storage);
  const doc = dom.window.document;
  const Rawabit = dom.window.Rawabit;
  const pressed = (selector) => doc.querySelector(selector).getAttribute('aria-pressed');
  const favoriteSelector = '#links-list button.link-favorite[data-id="a1"]';

  assert.equal(pressed(favoriteSelector), 'false');
  assert.equal(pressed('#links-list button.link-favorite[data-id="b2"]'), 'true');
  assert.equal(pressed('#tag-controls button[data-tag="عمل"]'), 'false');

  doc.querySelector(favoriteSelector).click();
  assert.equal(pressed(favoriteSelector), 'true', 'the click re-rendered the card with the new state');
  assert.match(doc.querySelector(favoriteSelector).getAttribute('aria-label'), /إزالة/);
  Rawabit.refreshView();
  assert.equal(pressed(favoriteSelector), 'true', 'an explicit refresh keeps the stored state');

  doc.querySelector('#tag-controls button[data-tag="عمل"]').click();
  assert.equal(pressed('#tag-controls button[data-tag="عمل"]'), 'true');
  assert.equal(pressed('#tag-controls button[data-tag="منزل"]'), 'false');
  Rawabit.refreshView();
  assert.equal(pressed('#tag-controls button[data-tag="عمل"]'), 'true');
  assert.equal(pressed('#tag-controls button[data-tag="منزل"]'), 'false');
  assert.equal(storage.setCalls.length, 1, 'tag filtering wrote nothing');
  assert.deepEqual(errors, []);

  const raw = storage.getItem(KEY);
  dom.window.close();
  const reloaded = await boot(makeStorage(raw));
  assert.equal(reloaded.dom.window.document.querySelector(favoriteSelector).getAttribute('aria-pressed'), 'true',
    'the label state survives a fresh load');
  assert.deepEqual(reloaded.errors, []);
  reloaded.dom.window.close();
});
