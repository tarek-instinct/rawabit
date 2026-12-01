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

function record(id, url) {
  return {
    id: id,
    url: url === undefined ? 'https://example.com/' + id : url,
    title: 'عنوان ' + id,
    note: 'ملاحظة ' + id,
    tags: ['عمل'],
    favorite: false,
    createdAt: '2026-01-01T00:00:00.000Z'
  };
}

async function importFile(dom, records) {
  const input = dom.window.document.getElementById('import-file');
  const text = typeof records === 'string' ? records : JSON.stringify(records);
  const file = new dom.window.File([text], 'links.json', { type: 'application/json' });
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  const result = await dom.window.Rawabit.handleImportChange({ currentTarget: input });
  return { result, input };
}

test('parseImport rejects every URL that the add form would refuse', async () => {
  const storage = makeStorage();
  const { dom, errors } = await boot(storage);
  const parseImport = dom.window.Rawabit.parseImport;
  const badUrls = [
    'javascript:alert(1)',
    'http://',
    'data:text/html,<script>alert(1)</script>',
    'vbscript:msgbox(1)',
    'file:///etc/passwd',
    'ftp://example.com/file',
    'example.com/path',
    'https://',
    '   '
  ];

  for (const url of badUrls) {
    assert.equal(parseImport(JSON.stringify([record('x1', url)])), null,
      'rejected URL: ' + url);
    assert.equal(parseImport(JSON.stringify([record('ok', 'https://example.com/ok'),
      record('x1', url)])), null, 'whole file rejected for ' + url);
  }
  assert.equal(storage.getItem(KEY), null);
  assert.deepEqual(storage.setCalls, []);
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('importing a javascript: URL shows an Arabic error and writes nothing', async () => {
  const existing = record('a1');
  const raw = JSON.stringify([existing]);
  const storage = makeStorage(raw);
  const { dom, errors } = await boot(storage);
  const doc = dom.window.document;

  const { result, input } = await importFile(dom, [record('bad', 'javascript:alert(1)')]);

  assert.equal(result, false);
  assert.match(doc.getElementById('error-message').textContent, ARABIC);
  assert.match(doc.getElementById('error-message').textContent, /غير صالح/);
  assert.equal(doc.getElementById('status-message').textContent, '', 'no false success message');
  assert.equal(input.value, '');
  assert.equal(storage.getItem(KEY), raw, 'existing links are untouched');
  assert.deepEqual(storage.setCalls, []);
  const anchors = Array.from(doc.querySelectorAll('#links-list > li > a'),
    (anchor) => anchor.getAttribute('href'));
  assert.deepEqual(anchors, ['https://example.com/a1'], 'no dead or unsafe anchor was rendered');
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('one unsafe URL rejects a whole mixed file before any write', async () => {
  const storage = makeStorage(JSON.stringify([record('a1')]));
  const { dom, errors } = await boot(storage);
  const doc = dom.window.document;
  const before = storage.getItem(KEY);

  const { result } = await importFile(dom, [
    record('good', '  https://Example.com/First  '),
    record('bad', 'javascript:alert(1)'),
    record('also-good', 'http://example.com/last')
  ]);

  assert.equal(result, false);
  assert.match(doc.getElementById('error-message').textContent, /غير صالح/);
  assert.equal(doc.getElementById('status-message').textContent, '');
  assert.equal(storage.getItem(KEY), before);
  assert.deepEqual(storage.setCalls, []);
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('import trims URLs and stores them exactly as typed inside the bounds', async () => {
  const storage = makeStorage();
  const { dom, errors } = await boot(storage);
  const doc = dom.window.document;
  const incoming = record('b2', '  HTTPS://Example.com/Path?Q=A&B  ');

  const { result } = await importFile(dom, [incoming]);

  assert.equal(result, true);
  assert.equal(doc.getElementById('status-message').textContent,
    'تم استيراد 1 من الروابط بنجاح.');
  assert.equal(doc.getElementById('error-message').textContent, '');
  assert.equal(storage.setCalls.length, 1);
  const stored = JSON.parse(storage.getItem(KEY));
  assert.equal(stored.length, 1);
  assert.equal(stored[0].url, 'HTTPS://Example.com/Path?Q=A&B', 'case and query are unchanged');
  assert.equal(stored[0].url.includes('  '), false, 'no surrounding whitespace is stored');
  const anchor = doc.querySelector('#links-list > li > a');
  assert.ok(anchor, 'the imported link is rendered');
  assert.equal(anchor.getAttribute('href'), 'HTTPS://Example.com/Path?Q=A&B');
  assert.equal(anchor.getAttribute('rel'), 'noopener noreferrer');
  assert.equal(anchor.getAttribute('target'), '_blank');
  assert.deepEqual(errors, []);
  dom.window.close();
});
