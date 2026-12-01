const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM, VirtualConsole } = require('jsdom');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const js = fs.readFileSync(path.join(root, 'app.js'), 'utf8');

async function boot() {
  const inlined = html.replace('<script src="app.js"></script>', `<script>${js}</script>`);
  const errors = [];
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', (error) => errors.push(error));
  const dom = new JSDOM(inlined, {
    runScripts: 'dangerously',
    url: 'https://rawabit.test/',
    virtualConsole
  });
  for (let i = 0; i < 100 && dom.window.document.documentElement.dataset.appReady !== 'true'; i++) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.equal(dom.window.document.documentElement.dataset.appReady, 'true');
  assert.deepEqual(errors, []);
  return dom;
}

function split(dom, value) {
  const result = dom.window.Rawabit.splitTags(value);
  return JSON.parse(JSON.stringify(result));
}

test('the existing tags input tells users how to separate tags', () => {
  const document = new JSDOM(html).window.document;
  const input = document.getElementById('tags');
  assert.ok(input, 'the tags input still exists in the add/edit form');
  assert.match(input.getAttribute('placeholder') || '', /فاصلة/);
});

test('splitTags is exported and splits on both the Latin and Arabic comma', async () => {
  const dom = await boot();
  assert.equal(typeof dom.window.Rawabit.splitTags, 'function');
  assert.deepEqual(split(dom, 'عمل, برمجة، ويب'), ['عمل', 'برمجة', 'ويب']);
  assert.deepEqual(split(dom, 'أول، ثاني, ثالث'), ['أول', 'ثاني', 'ثالث']);
  assert.deepEqual(split(dom, ' واحد،اثنين,ثلاثة'), ['واحد', 'اثنين', 'ثلاثة']);
  dom.window.close();
});

test('splitTags trims every part and preserves the first occurrence order', async () => {
  const dom = await boot();
  assert.deepEqual(split(dom, '  أول , ثاني، ثالث , أول ،ثاني,  رابع  '),
    ['أول', 'ثاني', 'ثالث', 'رابع']);
  assert.deepEqual(split(dom, 'a، a, a'), ['a']);
  dom.window.close();
});

test('splitTags drops empty parts and empty input', async () => {
  const dom = await boot();
  assert.deepEqual(split(dom, '  ,,,  '), []);
  assert.deepEqual(split(dom, ''), []);
  assert.deepEqual(split(dom, null), []);
  assert.deepEqual(split(dom, undefined), []);
  assert.deepEqual(split(dom, 'وسم,,، ,'), ['وسم']);
  dom.window.close();
});

test('splitTags keeps tag text untouched and handles prototype-like names', async () => {
  const dom = await boot();
  assert.deepEqual(split(dom, '<b>وسم</b>, وسم & عادي'),
    ['<b>وسم</b>', 'وسم & عادي']);
  assert.deepEqual(split(dom, '__proto__, constructor, hasOwnProperty, __proto__'),
    ['__proto__', 'constructor', 'hasOwnProperty']);
  assert.deepEqual(split(dom, 123), ['123']);
  dom.window.close();
});
