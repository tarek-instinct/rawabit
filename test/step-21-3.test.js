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

function makeStorage(raw, throwOnWrite) {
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
      if (throwOnWrite) throw new Error('storage is full');
      map[key] = String(value);
    }
  };
}

async function boot(storage, promptImpl, confirmImpl) {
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
      Object.defineProperty(window, 'prompt', {
        value: promptImpl || (() => null), configurable: true, writable: true
      });
      Object.defineProperty(window, 'confirm', {
        value: confirmImpl || (() => true), configurable: true, writable: true
      });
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
  return { id, url: 'https://example.com/' + id, title, note: '', tags, favorite: false, createdAt };
}

const a = record('a', 'الأول', ['عمل'], '2026-01-01T00:00:00.000Z');
const b = record('b', 'الثاني', ['عمل', 'منزل'], '2026-02-01T00:00:00.000Z');
const c = record('c', 'الثالث', ['منزل'], '2026-03-01T00:00:00.000Z');

function editButton(dom, className, tag) {
  const button = dom.window.document.querySelector(
    '#tag-edit-controls button.' + className + '[data-tag="' + tag + '"]'
  );
  assert.ok(button, className + ' control for ' + tag + ' exists');
  return button;
}

function filterButton(dom, tag) {
  const button = dom.window.document.querySelector('#tag-controls > button[data-tag="' + tag + '"]');
  assert.ok(button, 'filter control for ' + tag + ' exists');
  return button;
}

function titles(dom) {
  return Array.from(dom.window.document.querySelectorAll('#links-list > li > a'),
    (anchor) => anchor.textContent);
}

function cardTags(dom) {
  return Array.from(dom.window.document.querySelectorAll('#links-list > li'),
    (item) => Array.from(item.querySelectorAll('.link-tags > li'), (tag) => tag.textContent));
}

function original() {
  return JSON.stringify([a, b, c]);
}

test('Arabic type=button rename and delete controls are rendered with textContent only', async () => {
  const storage = makeStorage(original());
  const { dom, errors } = await boot(storage);
  const doc = dom.window.document;

  assert.ok(doc.getElementById('tag-edit-controls'), 'a container for the controls exists');
  for (const tag of ['عمل', 'منزل']) {
    const rename = editButton(dom, 'tag-rename', tag);
    const remove = editButton(dom, 'tag-delete', tag);
    for (const button of [rename, remove]) {
      assert.equal(button.getAttribute('type'), 'button');
      assert.match(button.textContent, ARABIC);
      assert.equal(button.innerHTML, button.textContent, 'the label is set with textContent');
      assert.equal(button.getAttribute('data-tag'), tag);
    }
    assert.match(rename.textContent, /إعادة تسمية/);
    assert.match(remove.textContent, /حذف/);
  }
  assert.match(css, /\.tag-rename\s*\{/);
  assert.match(css, /\.tag-delete\s*\{/);
  assert.match(css, /direction:\s*rtl/);
  assert.doesNotMatch(js, /innerHTML|insertAdjacentHTML|outerHTML/);
  assert.deepEqual(storage.setCalls, []);
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('renaming through the control updates storage, status and rendered tag text once', async () => {
  const storage = makeStorage(original());
  const prompts = [];
  const { dom, errors } = await boot(storage, (message) => {
    prompts.push(message);
    return '  شغل  ';
  });
  const doc = dom.window.document;

  editButton(dom, 'tag-rename', 'عمل').click();

  assert.equal(prompts.length, 1);
  assert.match(prompts[0], ARABIC);
  assert.match(prompts[0], /عمل/);
  assert.equal(storage.setCalls.length, 1, 'exactly one write');
  const stored = JSON.parse(storage.getItem(KEY));
  assert.equal(stored.length, 3);
  assert.deepEqual(stored.map((item) => item.tags), [
    ['شغل'], ['شغل', 'منزل'], ['منزل']
  ]);
  assert.match(doc.getElementById('status-message').textContent, /تمت إعادة تسمية الوسم/);
  assert.equal(doc.getElementById('error-message').textContent, '');
  assert.ok(filterButton(dom, 'شغل'), 'the tag list was refreshed');
  assert.equal(dom.window.document.querySelector('#tag-controls > button[data-tag="عمل"]'), null);
  assert.deepEqual(cardTags(dom), [['منزل'], ['شغل', 'منزل'], ['شغل']],
    'cards are rendered newest first with the renamed tag');
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('an active filter follows a renamed tag instead of staying on a dead tag', async () => {
  const storage = makeStorage(original());
  const { dom, errors } = await boot(storage, () => 'شغل');
  const doc = dom.window.document;

  filterButton(dom, 'عمل').click();
  assert.deepEqual(titles(dom), ['الثاني', 'الأول']);

  editButton(dom, 'tag-rename', 'عمل').click();

  assert.deepEqual(titles(dom), ['الثاني', 'الأول'], 'the renamed tag still filters its cards');
  assert.equal(filterButton(dom, 'شغل').getAttribute('aria-pressed'), 'true');
  assert.equal(doc.getElementById('clear-tag-filter').hidden, false);
  assert.equal(storage.setCalls.length, 1);
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('deleting through the control asks in Arabic, keeps links and releases the active filter', async () => {
  const storage = makeStorage(original());
  const dialogs = [];
  const { dom, errors } = await boot(storage, null, (message) => {
    dialogs.push(message);
    return true;
  });
  const doc = dom.window.document;

  filterButton(dom, 'منزل').click();
  assert.deepEqual(titles(dom), ['الثالث', 'الثاني']);

  editButton(dom, 'tag-delete', 'منزل').click();

  assert.equal(dialogs.length, 1);
  assert.match(dialogs[0], ARABIC);
  assert.match(dialogs[0], /منزل/);
  assert.equal(storage.setCalls.length, 1);
  const stored = JSON.parse(storage.getItem(KEY));
  assert.deepEqual(stored, [{ ...a }, { ...b, tags: ['عمل'] }, { ...c, tags: [] }],
    'no link was deleted and only the chosen tag is gone');
  assert.match(doc.getElementById('status-message').textContent, /تم حذف الوسم/);
  assert.equal(doc.getElementById('error-message').textContent, '');
  assert.deepEqual(titles(dom), ['الثالث', 'الثاني', 'الأول'], 'the dead filter was released');
  assert.equal(doc.getElementById('clear-tag-filter').hidden, true);
  assert.equal(doc.querySelectorAll('#tag-controls > button[aria-pressed="true"]').length, 0);
  assert.deepEqual(cardTags(dom), [[], ['عمل'], ['عمل']]);
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('cancelling the confirmation or giving no new name writes nothing', async () => {
  const raw = original();
  const storage = makeStorage(raw);
  const dialogs = [];
  const { dom, errors } = await boot(storage, () => null, (message) => {
    dialogs.push(message);
    return false;
  });
  const doc = dom.window.document;

  editButton(dom, 'tag-delete', 'منزل').click();
  assert.equal(dialogs.length, 1);
  assert.equal(storage.getItem(KEY), raw);
  assert.deepEqual(storage.setCalls, []);
  assert.deepEqual(titles(dom), ['الثالث', 'الثاني', 'الأول']);

  editButton(dom, 'tag-rename', 'عمل').click();
  assert.match(doc.getElementById('error-message').textContent, ARABIC);
  assert.match(doc.getElementById('error-message').textContent, /إعادة تسمية/);
  assert.equal(doc.getElementById('status-message').textContent, '');
  assert.equal(storage.getItem(KEY), raw);
  assert.deepEqual(storage.setCalls, []);
  assert.deepEqual(titles(dom), ['الثالث', 'الثاني', 'الأول']);
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('a failed write in either control shows an Arabic error and changes no storage or cards', async () => {
  const raw = original();
  const storage = makeStorage(raw, true);
  const { dom, errors } = await boot(storage, () => 'شغل');
  const doc = dom.window.document;

  editButton(dom, 'tag-rename', 'عمل').click();
  assert.match(doc.getElementById('error-message').textContent, ARABIC);
  assert.match(doc.getElementById('error-message').textContent, /تعذر/);
  assert.equal(doc.getElementById('status-message').textContent, '');
  assert.equal(storage.getItem(KEY), raw);
  assert.equal(storage.setCalls.length, 1);
  assert.deepEqual(cardTags(dom), [['منزل'], ['عمل', 'منزل'], ['عمل']]);

  editButton(dom, 'tag-delete', 'منزل').click();
  assert.match(doc.getElementById('error-message').textContent, /حذف الوسم/);
  assert.equal(doc.getElementById('status-message').textContent, '');
  assert.equal(storage.getItem(KEY), raw);
  assert.equal(storage.setCalls.length, 2);
  assert.deepEqual(cardTags(dom), [['منزل'], ['عمل', 'منزل'], ['عمل']]);
  assert.deepEqual(errors, []);
  dom.window.close();
});
