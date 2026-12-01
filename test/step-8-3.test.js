const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM, VirtualConsole } = require('jsdom');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const js = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
const STORAGE_KEY = 'rawabit.links';
const ARABIC = /[\u0600-\u06FF]/;

function makeStorage(stored) {
  const map = Object.create(null);
  const setCalls = [];
  if (stored !== undefined) map[STORAGE_KEY] = stored;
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

function throwingStorage() {
  return {
    getItem() {
      throw new Error('storage is blocked');
    },
    setItem() {
      throw new Error('storage is blocked');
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
      if (storage) {
        Object.defineProperty(window, 'localStorage', { value: storage, configurable: true });
      }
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
  const doc = dom.window.document;
  for (const [id, value] of Object.entries(values)) {
    doc.getElementById(id).value = value;
  }
  doc.getElementById('add-link-form').dispatchEvent(
    new dom.window.Event('submit', { bubbles: true, cancelable: true })
  );
}

function validRecord() {
  return {
    id: '1',
    url: 'https://example.com',
    title: 'مثال',
    note: '',
    tags: [],
    favorite: false,
    createdAt: '2026-01-01T00:00:00.000Z'
  };
}

test('loadLinks returns [] for missing, corrupt, non-array and throwing storage', async () => {
  const cases = [
    makeStorage(),
    makeStorage('{not json'),
    makeStorage('{"url":"https://example.com"}'),
    throwingStorage()
  ];
  for (const storage of cases) {
    const dom = await boot(storage);
    assert.deepEqual(Array.from(dom.window.Rawabit.loadLinks()), []);
    dom.window.close();
  }
});

test('loadLinks reads a stored JSON array back', async () => {
  const records = [validRecord()];
  const dom = await boot(makeStorage(JSON.stringify(records)));
  assert.deepEqual(JSON.parse(JSON.stringify(dom.window.Rawabit.loadLinks())), records);
  dom.window.close();
});

test('saveLinks writes one validated JSON array and writes nothing when a record is invalid', async () => {
  const storage = makeStorage();
  const dom = await boot(storage);
  const api = dom.window.Rawabit;
  const good = validRecord();

  assert.equal(api.saveLinks([good]), true);
  assert.equal(storage.setCalls.length, 1);
  assert.equal(storage.setCalls[0][0], STORAGE_KEY);
  assert.deepEqual(JSON.parse(storage.setCalls[0][1]), [good]);

  const bad = [
    { ...good, id: 1 },
    { ...good, url: 5 },
    { ...good, note: null },
    { ...good, tags: 'a,b' },
    { ...good, favorite: 'false' },
    Object.assign({}, good, { createdAt: undefined }),
    null
  ];
  for (const record of bad) {
    assert.equal(api.saveLinks([good, record]), false);
  }
  assert.equal(api.saveLinks('not an array'), false);
  assert.equal(storage.setCalls.length, 1, 'no invalid write reached setItem');
  dom.window.close();
});

test('validateUrl trims, accepts only absolute http/https and keeps the typed value', async () => {
  const dom = await boot(makeStorage());
  const validateUrl = dom.window.Rawabit.validateUrl;

  assert.equal(validateUrl('  https://Example.com/Path  '), 'https://Example.com/Path');
  assert.equal(validateUrl('http://example.com/a?b=1#c'), 'http://example.com/a?b=1#c');
  assert.equal(validateUrl('https://Example.com/Path/'), 'https://Example.com/Path/');
  for (const bad of ['', '   ', 'javascript:alert(1)', 'example.com/path', 'ftp://example.com', 'http:example.com', null]) {
    assert.equal(validateUrl(bad), null, `${bad} is rejected`);
  }
  dom.window.close();
});

test('splitTags splits on both commas, trims and removes empty and duplicate tags', async () => {
  const dom = await boot(makeStorage());
  assert.deepEqual(Array.from(dom.window.Rawabit.splitTags(' عمل , منزل،عمل,,"منزل" ')), ['عمل', 'منزل', '"منزل"']);
  assert.deepEqual(Array.from(dom.window.Rawabit.splitTags(' , ، , ')), []);
  dom.window.close();
});

test('a valid add stores the full record, clears the form and shows Arabic status', async () => {
  const storage = makeStorage();
  const dom = await boot(storage);
  const doc = dom.window.document;

  submit(dom, {
    url: '  https://Example.com/Path  ',
    title: '  مثال  ',
    note: '  ملاحظة  ',
    tags: 'عمل, منزل، عمل'
  });

  assert.equal(storage.setCalls.length, 1);
  const stored = JSON.parse(storage.setCalls[0][1]);
  assert.equal(stored.length, 1);
  const record = stored[0];
  assert.equal(typeof record.id, 'string');
  assert.ok(record.id.length > 0);
  assert.equal(record.url, 'https://Example.com/Path');
  assert.equal(record.title, 'مثال');
  assert.equal(record.note, 'ملاحظة');
  assert.deepEqual(record.tags, ['عمل', 'منزل']);
  assert.equal(record.favorite, false);
  assert.match(record.createdAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  assert.ok(!Number.isNaN(Date.parse(record.createdAt)));

  for (const id of ['url', 'title', 'note', 'tags']) {
    assert.equal(doc.getElementById(id).value, '', `#${id} was cleared`);
  }
  const status = doc.querySelector('[role="status"]');
  const error = doc.querySelector('[role="alert"]');
  assert.match(status.textContent, ARABIC);
  assert.equal(error.textContent, '');
  assert.equal(doc.querySelector('#links-list a').textContent, 'مثال');
  assert.equal(doc.querySelector('#links-list a').getAttribute('href'), 'https://Example.com/Path');
  dom.window.close();
});

test('an invalid URL writes nothing and shows an Arabic error as text', async () => {
  const storage = makeStorage();
  const dom = await boot(storage);
  const doc = dom.window.document;

  submit(dom, { url: 'javascript:alert(1)', title: '<b>عنوان</b>', note: '', tags: '' });

  assert.equal(storage.setCalls.length, 0, 'a failed submit never writes');
  const error = doc.querySelector('[role="alert"]');
  assert.match(error.textContent, ARABIC);
  assert.equal(error.innerHTML, error.textContent, 'error is set with textContent');
  assert.equal(doc.querySelector('#error-message b'), null);
  assert.equal(doc.querySelector('[role="status"]').textContent, '');
  assert.equal(dom.window.__xss, undefined);
  dom.window.close();
});

test('a missing title writes nothing and shows an Arabic error', async () => {
  const storage = makeStorage();
  const dom = await boot(storage);
  const doc = dom.window.document;

  submit(dom, { url: 'https://example.com', title: '   ', note: '', tags: '' });

  assert.equal(storage.setCalls.length, 0);
  assert.match(doc.querySelector('[role="alert"]').textContent, ARABIC);
  assert.equal(doc.querySelector('[role="status"]').textContent, '');
  dom.window.close();
});

test('an HTML tag in the title is stored and rendered as text, never as markup', async () => {
  const storage = makeStorage();
  const dom = await boot(storage);
  const doc = dom.window.document;
  const title = '<img src=x onerror="window.__xss=1">';

  submit(dom, { url: 'https://example.com', title, note: '', tags: '' });

  assert.equal(storage.setCalls.length, 1);
  const record = JSON.parse(storage.setCalls[0][1])[0];
  assert.equal(record.title, title);
  assert.equal(doc.querySelector('#links-list img'), null, 'no element was injected');
  assert.ok(doc.querySelector('#links-list').textContent.includes(title));
  assert.equal(dom.window.__xss, undefined, 'no script ran');
  const status = doc.querySelector('[role="status"]');
  assert.equal(status.innerHTML, status.textContent, 'status is set with textContent');
  dom.window.close();
});
