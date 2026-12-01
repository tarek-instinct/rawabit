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

async function boot(records) {
  const inlined = html.replace('<script src="app.js"></script>', `<script>${js}</script>`);
  const errors = [];
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', (error) => errors.push(error));
  const dom = new JSDOM(inlined, {
    runScripts: 'dangerously',
    url: 'https://rawabit.test/',
    virtualConsole,
    beforeParse(window) {
      const map = Object.create(null);
      map[KEY] = JSON.stringify(records);
      Object.defineProperty(window, 'localStorage', {
        configurable: true,
        value: {
          getItem(key) {
            return Object.prototype.hasOwnProperty.call(map, key) ? map[key] : null;
          },
          setItem() {},
          removeItem(key) {
            delete map[key];
          },
          clear() {}
        }
      });
    }
  });
  for (let i = 0; i < 100 && dom.window.document.documentElement.dataset.appReady !== 'true'; i++) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.equal(dom.window.document.documentElement.dataset.appReady, 'true');
  assert.deepEqual(errors, []);
  return dom;
}

const withContent = {
  id: 'a',
  url: 'https://Example.com/Path',
  title: '<b>عنوان</b>',
  note: '<img src=x onerror="window.__xss=1">',
  tags: ['عمل', '<script>window.__xss=2</script>', 'منزل'],
  favorite: false,
  createdAt: '2026-02-01T00:00:00.000Z'
};

const withoutContent = {
  id: 'b',
  url: 'http://example.com/plain',
  title: 'بدون ملاحظة',
  note: '',
  tags: [],
  favorite: false,
  createdAt: '2026-01-01T00:00:00.000Z'
};

test('title, note and tags are rendered as text only, never as markup', async () => {
  const dom = await boot([withContent, withoutContent]);
  const doc = dom.window.document;
  const items = doc.querySelectorAll('#links-list > li');
  assert.equal(items.length, 2);

  const anchor = items[0].querySelector('a');
  assert.equal(anchor.textContent, withContent.title, 'title markup stays text');
  assert.equal(anchor.children.length, 0);

  const note = items[0].querySelector('.link-note');
  assert.ok(note);
  assert.equal(note.textContent, withContent.note, 'note markup stays text');
  assert.equal(note.children.length, 0);

  const tagItems = items[0].querySelectorAll('.link-tags > li');
  assert.equal(tagItems.length, 3, 'each tag is its own list item');
  assert.deepEqual(Array.from(tagItems, (li) => li.textContent), withContent.tags);
  for (const li of tagItems) assert.equal(li.children.length, 0);

  assert.equal(doc.querySelectorAll('#links-list b, #links-list img, #links-list script').length, 0);
  assert.equal(dom.window.__xss, undefined, 'no injected script ran');
  dom.window.close();
});

test('href is the stored http(s) value with a safe target and rel', async () => {
  const dom = await boot([withContent]);
  const anchor = dom.window.document.querySelector('#links-list > li > a');
  assert.equal(anchor.getAttribute('href'), 'https://Example.com/Path');
  assert.equal(anchor.getAttribute('target'), '_blank');
  assert.equal(anchor.getAttribute('rel'), 'noopener noreferrer');
  dom.window.close();
});

test('an empty note and empty tags add no content or stray punctuation', async () => {
  const dom = await boot([withoutContent]);
  const item = dom.window.document.querySelector('#links-list > li');
  assert.equal(item.querySelector('.link-note'), null);
  assert.equal(item.querySelector('.link-tags'), null);
  assert.equal(item.querySelector('a').textContent, 'بدون ملاحظة');
  assert.doesNotMatch(item.querySelector('a').textContent, /—/);
  dom.window.close();
});

test('the list keeps Arabic RTL presentation and uses no HTML injection APIs', async () => {
  const dom = await boot([withContent]);
  assert.equal(dom.window.document.documentElement.getAttribute('dir'), 'rtl');
  assert.match(html, /id="links-list" class="links-list"/);
  assert.match(css, /direction:\s*rtl/);
  assert.match(css, /\.links-list\s*>\s*li/);
  assert.doesNotMatch(js, /innerHTML|insertAdjacentHTML|outerHTML/);
  dom.window.close();
});
