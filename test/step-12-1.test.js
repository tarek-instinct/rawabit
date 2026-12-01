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

const first = record('a', 'الأول', 'https://example.com/a', '2026-01-01T00:00:00.000Z');
const second = {
  ...record('b', 'الثاني', 'https://Example.com/Path', '2026-02-01T00:00:00.000Z'),
  note: 'ملاحظة قديمة',
  tags: ['قديم'],
  favorite: true
};
const validValues = {
  url: '  http://New.Example.com/A?x=1  ',
  title: '  حديث  ',
  note: '  ملاحظة جديدة  ',
  tags: ' عمل , منزل،عمل '
};

test('findLinkIndex finds an exact stored id string and returns -1 otherwise', async () => {
  const dom = await boot(makeStorage(JSON.stringify([first, second])));
  const api = dom.window.Rawabit;
  const records = JSON.parse(JSON.stringify(api.loadLinks()));

  assert.equal(typeof api.findLinkIndex, 'function');
  assert.equal(api.findLinkIndex(records, 'b'), 1);
  assert.equal(api.findLinkIndex(records, 'a'), 0);
  assert.equal(api.findLinkIndex(records, 'B'), -1, 'matching is case sensitive');
  assert.equal(api.findLinkIndex(records, 1), -1, 'a number does not match an id string');
  assert.equal(api.findLinkIndex(records, 'missing'), -1);
  assert.equal(api.findLinkIndex(null, 'a'), -1);
  assert.equal(api.findLinkIndex([{ id: 5 }], '5'), -1);
  dom.window.close();
});

test('updateLinkById writes once and preserves id, favorite, createdAt and the other records', async () => {
  const storage = makeStorage(JSON.stringify([first, second]));
  const dom = await boot(storage);
  const before = JSON.parse(JSON.stringify(dom.window.Rawabit.loadLinks()));

  assert.equal(dom.window.Rawabit.updateLinkById('b', validValues), true);
  assert.equal(storage.setCalls.length, 1, 'exactly one write');
  assert.equal(storage.setCalls[0][0], KEY);

  const stored = JSON.parse(storage.setCalls[0][1]);
  const expected = JSON.parse(JSON.stringify(before));
  expected[1].url = 'http://New.Example.com/A?x=1';
  expected[1].title = 'حديث';
  expected[1].note = 'ملاحظة جديدة';
  expected[1].tags = ['عمل', 'منزل'];
  assert.deepEqual(stored, expected, 'order and untouched records stay the same');
  assert.equal(stored[1].id, 'b');
  assert.equal(stored[1].favorite, true);
  assert.equal(stored[1].createdAt, second.createdAt);
  assert.equal(stored[1].url, 'http://New.Example.com/A?x=1', 'the typed URL is kept, not normalised');
  assert.deepEqual(stored[1].tags, ['عمل', 'منزل'], 'tags use splitTags on both commas');
  dom.window.close();
});

test('a missing id, an invalid URL and a blank title change no storage bytes', async () => {
  const storage = makeStorage(JSON.stringify([first, second]));
  const dom = await boot(storage);
  const api = dom.window.Rawabit;
  const before = storage.getItem(KEY);

  const attempts = [
    ['missing', validValues],
    ['b', { ...validValues, url: 'javascript:alert(1)' }],
    ['b', { ...validValues, url: 'example.com/path' }],
    ['b', { ...validValues, title: '   ' }],
    ['b', { ...validValues, url: '' }]
  ];
  for (const [id, values] of attempts) {
    assert.equal(api.updateLinkById(id, values), false, `${id} with these values is rejected`);
  }
  assert.equal(storage.getItem(KEY), before, 'the stored text is byte-identical');
  assert.deepEqual(storage.setCalls, [], 'no rejected call reached setItem');
  assert.deepEqual(JSON.parse(JSON.stringify(api.loadLinks())), [first, second]);
  dom.window.close();
});

test('a failed setItem makes updateLinkById return false without a stored change', async () => {
  const raw = JSON.stringify([first, second]);
  const storage = {
    getItem(key) {
      return key === KEY ? raw : null;
    },
    setItem() {
      throw new Error('storage is full');
    }
  };
  const dom = await boot(storage);
  assert.equal(dom.window.Rawabit.updateLinkById('a', validValues), false);
  assert.equal(storage.getItem(KEY), raw);
  dom.window.close();
});
