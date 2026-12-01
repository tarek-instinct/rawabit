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

function throwingStorage(raw) {
  return {
    getItem() {
      throw new Error('storage read failed');
    },
    setItem() {
      throw new Error('storage write failed');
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

function record(id) {
  return {
    id,
    url: 'https://example.com/' + id,
    title: 'عنوان ' + id,
    note: '',
    tags: [],
    favorite: false,
    createdAt: '2026-01-01T00:00:00.000Z'
  };
}

const first = record('a1');
const second = record('b2');

async function clickExport(dom) {
  const button = dom.window.document.getElementById('export-links');
  assert.ok(button, 'the export button exists');
  button.click();
}

test('clicking export downloads one JSON blob, revokes it and reports Arabic success', async () => {
  const raw = JSON.stringify([first, second]);
  const storage = makeStorage(raw);
  const { dom, errors } = await boot(storage);
  const doc = dom.window.document;
  const probe = dom.window.__exportProbe;
  doc.getElementById('export-links').addEventListener('click', dom.window.Rawabit.handleExportClick);

  await clickExport(dom);

  const blob = probe.blobs[0];
  assert.equal(probe.created.length, 1, 'exactly one object URL');
  assert.equal(blob.type, 'application/json');
  assert.equal(await blob.text(), dom.window.Rawabit.serializeLinks().json,
    'the file content matches the stored links exactly');
  assert.deepEqual(JSON.parse(await blob.text()), JSON.parse(JSON.stringify([first, second])));
  assert.deepEqual(probe.clicks, [{ download: 'rawabit-links.json', href: probe.created[0] }]);
  assert.deepEqual(probe.revoked, probe.created, 'the object URL is revoked');
  assert.equal(doc.querySelectorAll('a[download]').length, 0, 'the temporary anchor is removed');
  assert.equal(doc.getElementById('error-message').textContent, '');
  assert.match(doc.getElementById('status-message').textContent, ARABIC);
  assert.match(doc.getElementById('status-message').textContent, /تم تصدير/);
  assert.equal(storage.getItem(KEY), raw, 'export never changes storage');
  assert.deepEqual(storage.setCalls, []);
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('a storage read failure shows an Arabic error and creates no download', async () => {
  const storage = throwingStorage();
  const { dom, errors } = await boot(storage);
  const doc = dom.window.document;
  const probe = dom.window.__exportProbe;
  doc.getElementById('export-links').addEventListener('click', dom.window.Rawabit.handleExportClick);

  await clickExport(dom);

  const error = doc.getElementById('error-message').textContent;
  assert.match(error, ARABIC);
  assert.match(error, /تعذر تصدير الروابط/);
  assert.equal(doc.getElementById('status-message').textContent, '');
  assert.deepEqual(probe.created, []);
  assert.deepEqual(probe.clicks, []);
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('a missing object URL API shows an Arabic error instead of a silent failure', async () => {
  const storage = makeStorage(JSON.stringify([first]));
  const { dom, errors } = await boot(storage);
  const doc = dom.window.document;
  const probe = dom.window.__exportProbe;
  delete dom.window.URL.createObjectURL;
  doc.getElementById('export-links').addEventListener('click', dom.window.Rawabit.handleExportClick);

  await clickExport(dom);

  assert.match(doc.getElementById('error-message').textContent, /تعذر تصدير الروابط/);
  assert.match(doc.getElementById('error-message').textContent, ARABIC);
  assert.equal(doc.getElementById('status-message').textContent, '');
  assert.deepEqual(probe.clicks, []);
  assert.equal(storage.getItem(KEY), JSON.stringify([first]));
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('an empty store reports an Arabic message and writes no empty file', async () => {
  const storage = makeStorage(JSON.stringify([]));
  const { dom, errors } = await boot(storage);
  const doc = dom.window.document;
  const probe = dom.window.__exportProbe;
  doc.getElementById('export-links').addEventListener('click', dom.window.Rawabit.handleExportClick);

  await clickExport(dom);

  assert.match(doc.getElementById('status-message').textContent, /لا توجد روابط لتصديرها/);
  assert.match(doc.getElementById('status-message').textContent, ARABIC);
  assert.deepEqual(probe.created, []);
  assert.deepEqual(probe.clicks, []);
  assert.deepEqual(storage.setCalls, []);
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('export keeps valid records and reports skipped invalid ones in Arabic', async () => {
  const broken = { ...second, favorite: 'yes' };
  const storage = makeStorage(JSON.stringify([first, broken]));
  const { dom, errors } = await boot(storage);
  const doc = dom.window.document;
  const probe = dom.window.__exportProbe;
  doc.getElementById('export-links').addEventListener('click', dom.window.Rawabit.handleExportClick);

  await clickExport(dom);

  assert.equal(probe.created.length, 1);
  assert.deepEqual(JSON.parse(await probe.blobs[0].text()), [JSON.parse(JSON.stringify(first))]);
  const status = doc.getElementById('status-message').textContent;
  assert.match(status, /تم تصدير/);
  assert.match(status, /تم تجاهل 1 سجل غير صالح/);
  assert.match(status, ARABIC);
  assert.equal(doc.getElementById('error-message').textContent, '');
  assert.equal(storage.getItem(KEY), JSON.stringify([first, broken]));
  assert.deepEqual(storage.setCalls, []);
  assert.deepEqual(errors, []);
  dom.window.close();
});
