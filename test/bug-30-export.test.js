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

function messages(dom) {
  return {
    error: dom.window.document.getElementById('error-message').textContent,
    status: dom.window.document.getElementById('status-message').textContent
  };
}

test('corrupt localStorage cannot be exported as an empty backup', async () => {
  const storage = makeStorage('{not json');
  const { dom, errors } = await boot(storage);

  const result = dom.window.Rawabit.serializeLinks();
  assert.equal(result.json, null);
  assert.equal(result.count, 0);
  assert.equal(result.excluded, 0);

  const ok = dom.window.Rawabit.handleExportClick();
  const text = messages(dom);
  assert.equal(ok, false);
  assert.match(text.error, ARABIC, 'an Arabic error is shown');
  assert.match(text.error, /تالفة|غير قابلة للقراءة/);
  assert.equal(text.status, '', 'no success status is shown');
  assert.deepEqual(dom.window.__exportProbe.blobs, [], 'no Blob is created');
  assert.deepEqual(dom.window.__exportProbe.clicks, [], 'no download is triggered');
  assert.equal(storage.getItem(KEY), '{not json', 'storage is left untouched');
  assert.deepEqual(storage.setCalls, []);
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('non-array JSON in storage is refused by export', async () => {
  for (const raw of ['{}', 'null', '"text"', '42']) {
    const storage = makeStorage(raw);
    const { dom, errors } = await boot(storage);

    assert.equal(dom.window.Rawabit.serializeLinks().json, null);
    assert.equal(dom.window.Rawabit.handleExportClick(), false);
    const text = messages(dom);
    assert.match(text.error, ARABIC);
    assert.match(text.error, /تالفة|غير قابلة للقراءة/);
    assert.equal(text.status, '');
    assert.deepEqual(dom.window.__exportProbe.clicks, [], 'no file for ' + raw);
    assert.equal(storage.getItem(KEY), raw);
    assert.deepEqual(errors, []);
    dom.window.close();
  }
});

test('missing and empty storage still export a valid empty array', async () => {
  for (const raw of [undefined, null, '[]']) {
    const storage = makeStorage(raw);
    const { dom, errors } = await boot(storage);

    const result = dom.window.Rawabit.serializeLinks();
    assert.equal(result.json, JSON.stringify([], null, 2));
    assert.equal(result.count, 0);
    assert.equal(result.excluded, 0);
    assert.equal(dom.window.Rawabit.handleExportClick(), false);
    const text = messages(dom);
    assert.equal(text.error, '');
    assert.equal(text.status, 'لا توجد روابط لتصديرها.');
    assert.deepEqual(dom.window.__exportProbe.clicks, []);
    assert.deepEqual(errors, []);
    dom.window.close();
  }
});

test('valid records still download a JSON file after the strict read change', async () => {
  const record = {
    id: 'a1',
    url: 'https://example.com/a1',
    title: 'عنوان',
    note: 'ملاحظة',
    tags: ['عمل'],
    favorite: true,
    createdAt: '2026-01-01T00:00:00.000Z'
  };
  const storage = makeStorage(JSON.stringify([record]));
  const { dom, errors } = await boot(storage);

  assert.equal(dom.window.Rawabit.handleExportClick(), true);
  const text = messages(dom);
  assert.equal(text.error, '');
  assert.match(text.status, /تم تصدير/);
  assert.equal(dom.window.__exportProbe.clicks.length, 1);
  assert.equal(dom.window.__exportProbe.clicks[0].download, 'rawabit-links.json');
  assert.equal(await dom.window.__exportProbe.blobs[0].text(),
    dom.window.Rawabit.serializeLinks().json);
  assert.deepEqual(dom.window.__exportProbe.revoked, dom.window.__exportProbe.created);
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('list view loading stays tolerant of unreadable storage', async () => {
  for (const raw of ['{not json', '{}']) {
    const storage = makeStorage(raw);
    const { dom, errors } = await boot(storage);

    assert.equal(dom.window.Rawabit.loadLinks().length, 0);
    assert.equal(dom.window.document.querySelectorAll('#links-list li').length, 0);
    assert.equal(messages(dom).error, '');
    assert.deepEqual(errors, []);
    dom.window.close();
  }
});
