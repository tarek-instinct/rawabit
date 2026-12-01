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
  if (raw !== undefined) map[KEY] = raw;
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

function record(overrides) {
  return Object.assign({
    id: 'r1',
    url: 'https://example.com/page',
    title: 'صفحة',
    note: 'ملاحظة',
    tags: ['عمل', 'منزل'],
    favorite: false,
    createdAt: '2026-01-01T00:00:00.000Z'
  }, overrides);
}

function tagTexts(dom) {
  const items = dom.window.document.querySelectorAll('#links-list .link-tags > li');
  return Array.from(items, (li) => li.textContent);
}

function submit(dom, values) {
  const document = dom.window.document;
  for (const [id, value] of Object.entries(values)) document.getElementById(id).value = value;
  document.getElementById('add-link-form').dispatchEvent(
    new dom.window.Event('submit', { bubbles: true, cancelable: true })
  );
}

test('startEdit fills the tags input with stored tags joined by the Arabic comma', async () => {
  const storage = makeStorage(JSON.stringify([record()]));
  const dom = await boot(storage);

  assert.equal(dom.window.Rawabit.startEdit('r1'), true);
  assert.equal(dom.window.document.getElementById('tags').value, 'عمل، منزل');
  assert.equal(dom.window.document.getElementById('url').value, 'https://example.com/page');
  dom.window.close();
});

test('startEdit leaves the tags input empty for a record with no tags', async () => {
  const old = record();
  delete old.tags;
  const dom = await boot(makeStorage(JSON.stringify([old])));

  assert.equal(dom.window.Rawabit.startEdit('r1'), true);
  assert.equal(dom.window.document.getElementById('tags').value, '');
  assert.equal(tagTexts(dom).length, 0);
  dom.window.close();
});

test('renderLinks shows each saved tag as its own text-only element', async () => {
  const tags = ['عمل', '<script>window.__xss=1</script>', 'منزل & حديقة'];
  const dom = await boot(makeStorage(JSON.stringify([record({ tags })])));

  assert.deepEqual(tagTexts(dom), tags);
  const list = dom.window.document.querySelector('.link-tags');
  assert.equal(list.children.length, tags.length);
  for (const li of list.children) {
    assert.equal(li.tagName.toLowerCase(), 'li');
    assert.equal(li.children.length, 0, 'tag markup stays text');
  }
  assert.equal(dom.window.document.querySelectorAll('script').length, 1, 'only the app script exists');
  assert.equal(dom.window.__xss, undefined);
  dom.window.close();
});

test('input to storage to form and card keeps the same tags after a reload', async () => {
  const storage = makeStorage();
  const first = await boot(storage);
  submit(first, {
    url: 'https://example.com/round-trip',
    title: 'جولة',
    note: '',
    tags: ' عمل, منزل،عمل, حديقة '
  });
  first.window.close();

  const second = await boot(storage);
  assert.deepEqual(tagTexts(second), ['عمل', 'منزل', 'حديقة']);
  assert.equal(second.window.Rawabit.startEdit(JSON.parse(storage.getItem(KEY))[0].id), true);
  assert.equal(second.window.document.getElementById('tags').value, 'عمل، منزل، حديقة');
  submit(second, {
    url: 'https://example.com/round-trip',
    title: 'جولة معدلة',
    note: '',
    tags: 'عمل، سفر, منزل'
  });
  second.window.close();

  const third = await boot(storage);
  assert.deepEqual(JSON.parse(JSON.stringify(third.window.Rawabit.loadLinks()))[0].tags,
    ['عمل', 'سفر', 'منزل']);
  assert.deepEqual(tagTexts(third), ['عمل', 'سفر', 'منزل']);
  third.window.close();
});
