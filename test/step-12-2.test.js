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

function record(id, title, url, createdAt) {
  return { id, url, title, note: '', tags: [], favorite: false, createdAt };
}

const markupTitle = '<b>عنوان</b>';
const first = record('a', 'الأول', 'https://example.com/a', '2026-01-01T00:00:00.000Z');
const second = {
  ...record('b', markupTitle, 'https://Example.com/Path', '2026-02-01T00:00:00.000Z'),
  note: '<img src=x onerror="window.__xss=1">',
  tags: ['عمل', '<script>window.__xss=2</script>']
};

function editButton(dom, id) {
  const buttons = Array.from(dom.window.document.querySelectorAll('#links-list button.link-edit'));
  const button = buttons.find((candidate) => candidate.getAttribute('data-id') === id);
  assert.ok(button, `an edit button with data-id ${id} exists`);
  return button;
}

test('the HTML and CSS expose an Arabic RTL edit and cancel control', () => {
  const cancel = new JSDOM(html).window.document.getElementById('cancel-edit');
  assert.ok(cancel, 'a cancel button exists');
  assert.equal(cancel.getAttribute('type'), 'button');
  assert.match(cancel.textContent, ARABIC);
  assert.equal(cancel.hidden, true, 'cancel starts hidden in add mode');
  assert.match(css, /\.link-edit/);
  assert.match(css, /direction:\s*rtl/);
});

test('renderLinks adds one Arabic edit button per record, carrying the stored id as text', async () => {
  const dom = await boot(makeStorage(JSON.stringify([first, second])));
  const doc = dom.window.document;
  const buttons = doc.querySelectorAll('#links-list button.link-edit');

  assert.equal(buttons.length, 2, 'one edit button per stored link');
  assert.deepEqual(Array.from(buttons, (button) => button.getAttribute('data-id')), ['b', 'a']);
  for (const button of buttons) {
    assert.equal(button.getAttribute('type'), 'button');
    assert.match(button.textContent, ARABIC);
    assert.equal(button.textContent, 'تعديل');
    assert.equal(button.children.length, 0, 'the label is text only');
    assert.equal(button.innerHTML, button.textContent);
  }
  assert.equal(doc.querySelectorAll('#links-list b, #links-list img, #links-list script').length, 0);
  assert.equal(dom.window.__xss, undefined);
  dom.window.close();
});

test('clicking the real edit button prefills the form and switches to Arabic edit mode without writing', async () => {
  const storage = makeStorage(JSON.stringify([first, second]));
  const dom = await boot(storage);
  const doc = dom.window.document;
  const before = storage.getItem(KEY);

  editButton(dom, 'b').click();

  assert.equal(doc.getElementById('url').value, second.url);
  assert.equal(doc.getElementById('title').value, markupTitle, 'title is placed with value, not markup');
  assert.equal(doc.getElementById('note').value, second.note);
  assert.equal(doc.getElementById('tags').value, 'عمل، <script>window.__xss=2</script>');
  assert.equal(doc.querySelector('#title b'), null);
  assert.match(doc.getElementById('submit-button').textContent, ARABIC);
  assert.match(doc.getElementById('submit-button').textContent, /حفظ/);
  assert.match(doc.getElementById('add-link-heading').textContent, /تعديل/);
  assert.equal(doc.getElementById('cancel-edit').hidden, false);
  assert.match(doc.getElementById('cancel-edit').textContent, ARABIC);
  assert.equal(storage.getItem(KEY), before, 'prefill writes nothing');
  assert.deepEqual(storage.setCalls, []);
  assert.equal(dom.window.__xss, undefined);
  dom.window.close();
});

test('cancel returns to add mode with no write and the next submit adds a new record', async () => {
  const storage = makeStorage(JSON.stringify([first, second]));
  const dom = await boot(storage);
  const doc = dom.window.document;
  editButton(dom, 'a').click();
  assert.equal(doc.getElementById('title').value, 'الأول');

  doc.getElementById('cancel-edit').click();

  for (const id of ['url', 'title', 'note', 'tags']) assert.equal(doc.getElementById(id).value, '');
  assert.equal(doc.getElementById('submit-button').textContent, 'إضافة');
  assert.equal(doc.getElementById('add-link-heading').textContent, 'إضافة رابط');
  assert.equal(doc.getElementById('cancel-edit').hidden, true);
  assert.deepEqual(storage.setCalls, [], 'cancel writes nothing');

  for (const [id, value] of Object.entries({ url: 'https://example.com/new', title: 'جديد', note: '', tags: '' })) {
    doc.getElementById(id).value = value;
  }
  doc.getElementById('add-link-form').dispatchEvent(
    new dom.window.Event('submit', { bubbles: true, cancelable: true })
  );
  assert.equal(storage.setCalls.length, 1);
  const stored = JSON.parse(storage.setCalls[0][1]);
  assert.equal(stored.length, 3, 'cancel did not leave an update pending');
  assert.equal(stored[2].title, 'جديد');
  assert.deepEqual(JSON.parse(JSON.stringify(stored.slice(0, 2))), [first, second]);
  dom.window.close();
});

test('startEdit rejects an unknown id in Arabic without changing mode or storage', async () => {
  const storage = makeStorage(JSON.stringify([first, second]));
  const dom = await boot(storage);
  const doc = dom.window.document;
  const before = storage.getItem(KEY);

  assert.equal(dom.window.Rawabit.startEdit('missing'), false);
  assert.match(doc.getElementById('error-message').textContent, ARABIC);
  assert.equal(doc.getElementById('submit-button').textContent, 'إضافة');
  assert.equal(doc.getElementById('cancel-edit').hidden, true);
  assert.equal(storage.getItem(KEY), before);
  assert.deepEqual(storage.setCalls, []);
  dom.window.close();
});
