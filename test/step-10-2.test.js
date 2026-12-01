const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM, VirtualConsole } = require('jsdom');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const js = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
const KEY = 'rawabit.links';
const FIELDS = ['id', 'url', 'title', 'note', 'tags', 'favorite', 'createdAt'];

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

function submit(dom, values) {
  const document = dom.window.document;
  for (const id of ['url', 'title', 'note', 'tags']) {
    if (values[id] !== undefined) document.getElementById(id).value = values[id];
  }
  const form = document.getElementById('add-link-form');
  form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
}

function stored(storage) {
  return JSON.parse(JSON.stringify(JSON.parse(storage.getItem(KEY))));
}

function record(overrides) {
  return Object.assign({
    id: 'old-1',
    url: 'https://example.com/old',
    title: 'رابط قديم',
    note: 'ملاحظة',
    tags: ['قديم'],
    favorite: true,
    createdAt: '2026-01-01T00:00:00.000Z'
  }, overrides);
}

test('adding a link stores the parsed tags array in the single storage record', async () => {
  const storage = makeStorage();
  const dom = await boot(storage);
  submit(dom, {
    url: 'https://example.com/page',
    title:  'صفحة',
    note:   'ملاحظة',
    tags:   ' عمل, برمجة، ويب , عمل '
  });
  assert.equal(storage.setCalls.length, 1, 'exactly one write on add');
  assert.equal(storage.setCalls[0][0], KEY);
  const links = stored(storage);
  assert.equal(links.length, 1);
  assert.deepEqual(Object.keys(links[0]), FIELDS);
  assert.deepEqual(links[0].tags, ['عمل', 'برمجة', 'ويب']);
  assert.equal(links[0].url, 'https://example.com/page');
  assert.equal(links[0].favorite, false);
  dom.window.close();
});

test('editing a link replaces only the tags array and keeps id, favorite and createdAt', async () => {
  const original = record();
  const storage = makeStorage(JSON.stringify([original]));
  const dom = await boot(storage);

  dom.window.document.querySelector('.link-edit').click();
  assert.equal(dom.window.document.getElementById('tags').value, 'قديم');
  submit(dom, {
    url: 'https://example.com/new',
    title: 'عنوان جديد',
    note: 'ملاحظة جديدة',
    tags: 'جديد, ثانٍ، جديد'
  });

  assert.equal(storage.setCalls.length, 1, 'exactly one write on edit');
  const links = stored(storage);
  assert.equal(links.length, 1);
  assert.deepEqual(links[0], record({
    id: 'old-1',
    url: 'https://example.com/new',
    title: 'عنوان جديد',
    note: 'ملاحظة جديدة',
    tags: ['جديد', 'ثانٍ'],
    favorite: true,
    createdAt: '2026-01-01T00:00:00.000Z'
  }));
  assert.deepEqual(Object.keys(links[0]), FIELDS);
  dom.window.close();
});

test('updateLinkById adds tags to an old record that had none', async () => {
  const old = record();
  delete old.tags;
  const storage = makeStorage(JSON.stringify([old]));
  const dom = await boot(storage);

  assert.equal(dom.window.Rawabit.updateLinkById('old-1', {
    url: 'https://example.com/old',
    title: 'رابط قديم',
    note: 'ملاحظة',
    tags: 'أ، ب, أ'
  }), true);
  assert.equal(storage.setCalls.length, 1);
  assert.deepEqual(stored(storage)[0].tags, ['أ', 'ب']);
  dom.window.close();
});

test('adding another link still works when an old stored record has no tags', async () => {
  const old = record();
  delete old.tags;
  const storage = makeStorage(JSON.stringify([old]));
  const dom = await boot(storage);

  submit(dom, {
    url: 'https://example.com/new',
    title: 'رابط جديد',
    tags: 'وسم، وسم'
  });

  assert.equal(dom.window.document.getElementById('error-message').textContent.trim(), '');
  assert.equal(storage.setCalls.length, 1);
  const links = stored(storage);
  assert.equal(links.length, 2);
  assert.deepEqual(Object.keys(links[0]), FIELDS);
  assert.deepEqual(links[0].tags, []);
  assert.deepEqual(links[1].tags, ['وسم']);
  dom.window.close();
});

test('a failed setItem reports an Arabic error and leaves stored links untouched', async () => {
  const raw = JSON.stringify([record()]);
  const attempts = [];
  const storage = {
    getItem(key) {
      return key === KEY ? raw : null;
    },
    setItem(key, value) {
      attempts.push([key, String(value)]);
      throw new Error('storage is full');
    }
  };
  const dom = await boot(storage);

  submit(dom, {
    url: 'https://example.com/page',
    title: 'صفحة',
    tags: 'وسم'
  });
  assert.equal(attempts.length, 1);
  const error = dom.window.document.getElementById('error-message').textContent;
  assert.match(error, /[\u0600-\u06FF]/, 'the error is in Arabic');
  assert.equal(dom.window.document.getElementById('status-message').textContent.trim(), '');
  assert.equal(storage.getItem(KEY), raw, 'no partial write');
  dom.window.close();
});

test('empty and repeated tags are stored as a clean array on add', async () => {
  const storage = makeStorage();
  const dom = await boot(storage);
  submit(dom, {
    url: 'https://example.com/empty-tags',
    title: 'بلا وسوم',
    tags: '  , ، , '
  });
  assert.equal(storage.setCalls.length, 1);
  assert.deepEqual(stored(storage)[0].tags, []);
  dom.window.close();
});
