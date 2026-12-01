const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM, VirtualConsole } = require('jsdom');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const css = fs.readFileSync(path.join(root, 'styles.css'), 'utf8');
const js = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
const KEY = 'rawabit.links';
const ARABIC = /[\u0600-\u06FF]/;

function makeStorage(raw) {
  const map = Object.create(null);
  if (raw !== undefined) map[KEY] = raw;
  return {
    getItem(key) {
      return Object.prototype.hasOwnProperty.call(map, key) ? map[key] : null;
    },
    setItem(key, value) {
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

function record(id) {
  return {
    id: id,
    url: 'https://example.com/' + id,
    title: 'عنوان ' + id,
    note: 'ملاحظة ' + id,
    tags: ['عمل'],
    favorite: false,
    createdAt: '2026-01-01T00:00:00.000Z'
  };
}

function isFocusable(node) {
  if (node.hidden || node.closest('[hidden]')) return false;
  return node.matches('a[href], button, input, select, textarea, [tabindex]');
}

test('the document is Arabic RTL and links its stylesheet and script directly', () => {
  assert.match(html, /<html lang="ar" dir="rtl">/);
  assert.match(html, /<title>روابط<\/title>/);
  assert.match(html, /<link rel="stylesheet" href="styles\.css">/);
  assert.match(html, /<script src="app\.js"><\/script>/);
  assert.match(css, /direction:\s*rtl/);
});

test('CSS gives every keyboard-focused control a visible outline', () => {
  assert.match(css, /a:focus-visible/);
  assert.match(css, /button:focus-visible/);
  assert.match(css, /input:focus-visible/);
  assert.match(css, /select:focus-visible/);
  assert.match(css, /outline:\s*3px solid/);
  assert.match(css, /outline-offset:/);
  assert.doesNotMatch(css, /outline:\s*(none|0)\s*;/);
});

test('all visible controls are keyboard reachable with accessible names', async () => {
  const { dom, errors } = await boot(makeStorage(JSON.stringify([record('a1')])));
  const doc = dom.window.document;
  const focusable = Array.from(doc.querySelectorAll('a[href], button, input, select, textarea, [tabindex]'))
    .filter(isFocusable);
  assert.ok(focusable.length >= 10, 'form, filters, backup and card controls are all present');

  for (const node of focusable) {
    assert.notEqual(node.getAttribute('tabindex'), '-1', node.outerHTML + ' is not removed from tab order');
    if (node.tagName === 'BUTTON') {
      assert.ok(node.type === 'button' || node.type === 'submit', 'a declared button type');
    }
    const labelled = node.labels && node.labels.length > 0;
    const name = node.getAttribute('aria-label') || node.getAttribute('title') || node.textContent;
    assert.ok(labelled || (name && name.trim()), node.outerHTML + ' has a name');
  }

  const generated = Array.from(doc.querySelectorAll('#links-list button'));
  assert.equal(generated.length, 3);
  for (const button of generated) {
    assert.ok(focusable.includes(button), 'generated card controls stay in the tab order');
  }
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('export and import handlers are exposed and wired to keyboard-operable controls', async () => {
  const { dom, errors } = await boot(makeStorage());
  const doc = dom.window.document;
  const Rawabit = dom.window.Rawabit;

  assert.equal(typeof Rawabit.handleExportClick, 'function');
  assert.equal(typeof Rawabit.handleImportChange, 'function');
  assert.equal(typeof Rawabit.init, 'function');
  assert.equal(doc.getElementById('export-links').getAttribute('type'), 'button');
  assert.equal(doc.getElementById('import-file').getAttribute('type'), 'file');

  doc.getElementById('export-links').click();
  assert.match(doc.getElementById('status-message').textContent, /لا توجد روابط لتصديرها/);
  assert.ok(ARABIC.test(doc.getElementById('status-message').textContent));

  doc.getElementById('import-file').dispatchEvent(new dom.window.Event('change', { bubbles: true }));
  for (let i = 0; i < 100 && !doc.getElementById('error-message').textContent; i++) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.match(doc.getElementById('error-message').textContent, /لم يتم اختيار ملف/);

  assert.deepEqual(errors, []);
  dom.window.close();
});
