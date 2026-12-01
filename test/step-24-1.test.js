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
    id,
    url,
    title: 'عنوان ' + id,
    note: '',
    tags: [],
    favorite: false,
    createdAt: '2026-01-0' + id.slice(-1) + 'T00:00:00.000Z'
  };
}

const first = record('a1', 'https://example.com/one');
const second = record('b2', 'https://Example.com/Path');
const third = record('c3', 'http://example.com/three');

test('findDuplicateLink returns the other record for a trimmed typed URL', async () => {
  const raw = JSON.stringify([first, second, third]);
  const storage = makeStorage(raw);
  const { dom, errors } = await boot(storage);
  const findDuplicateLink = dom.window.Rawabit.findDuplicateLink;
  assert.equal(typeof findDuplicateLink, 'function');

  const found = findDuplicateLink('  https://example.com/one  ');
  assert.ok(found, 'a duplicate was found');
  assert.deepEqual(JSON.parse(JSON.stringify(found)), first, 'the whole stored record is returned');
  assert.equal(storage.getItem(KEY), raw, 'detection never writes storage');
  assert.deepEqual(storage.setCalls, []);
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('findDuplicateLink returns null for a unique, invalid or differently cased URL', async () => {
  const storage = makeStorage(JSON.stringify([first, second, third]));
  const { dom, errors } = await boot(storage);
  const findDuplicateLink = dom.window.Rawabit.findDuplicateLink;

  assert.equal(findDuplicateLink('https://example.com/unique'), null);
  assert.equal(findDuplicateLink('example.com/one'), null, 'invalid input reports nothing');
  assert.equal(findDuplicateLink('javascript:alert(1)'), null);
  assert.equal(findDuplicateLink(''), null);
  assert.equal(findDuplicateLink('https://example.com/path'), null,
    'the host is not lower-cased and the path is not rewritten');
  assert.equal(findDuplicateLink('https://Example.com/Path/'), null,
    'no trailing slash is added');
  assert.deepEqual(storage.setCalls, []);
  assert.deepEqual(errors, []);
  dom.window.close();
});

test('findDuplicateLink ignores the edited record but finds another record with the same URL', async () => {
  const sameUrl = record('d4', 'https://example.com/one');
  const storage = makeStorage(JSON.stringify([first, second, third]));
  const shared = makeStorage(JSON.stringify([first, second, third, sameUrl]));
  const { dom, errors } = await boot(storage);
  const { dom: sharedDom } = await boot(shared);
  const findDuplicateLink = dom.window.Rawabit.findDuplicateLink;
  const findSharedDuplicate = sharedDom.window.Rawabit.findDuplicateLink;

  assert.equal(findDuplicateLink(first.url, first.id), null, 'editing a1 does not match itself');
  assert.equal(findDuplicateLink('https://example.com/unique', 'a1'), null);
  assert.equal(findDuplicateLink('not a url', first.id), null, 'invalid input reports nothing on edit too');
  const other = findSharedDuplicate(first.url, first.id);
  assert.ok(other, 'another record with the same URL is still a duplicate');
  assert.equal(other.id, 'd4');
  assert.equal(findSharedDuplicate(first.url, 'd4').id, first.id);
  assert.deepEqual(storage.setCalls, []);
  assert.deepEqual(shared.setCalls, []);
  assert.deepEqual(errors, []);
  dom.window.close();
  sharedDom.window.close();
});
