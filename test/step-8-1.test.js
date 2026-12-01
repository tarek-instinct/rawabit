const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const { document } = new JSDOM(html).window;

test('html declares Arabic and right-to-left direction', () => {
  assert.equal(document.documentElement.lang, 'ar');
  assert.equal(document.documentElement.getAttribute('dir'), 'rtl');
});

test('page has a main heading', () => {
  assert.ok(document.querySelector('h1'));
});

test('add-link form has a matching label for each input', () => {
  const form = document.querySelector('form');
  assert.ok(form, 'a form exists');
  for (const id of ['url', 'title', 'note', 'tags']) {
    const input = document.getElementById(id);
    assert.ok(input, `input #${id} exists`);
    assert.equal(input.tagName.toLowerCase(), 'input');
    const label = document.querySelector(`label[for="${id}"]`);
    assert.ok(label, `a label points at #${id}`);
    assert.ok(form.contains(input), `#${id} is inside the form`);
  }
});

test('status and alert regions exist and are empty at load', () => {
  const status = document.querySelector('[role="status"]');
  const alert = document.querySelector('[role="alert"]');
  assert.ok(status, 'a role=status container exists');
  assert.ok(alert, 'a role=alert container exists');
  assert.equal(status.textContent.trim(), '');
  assert.equal(alert.textContent.trim(), '');
  assert.notEqual(status, alert);
});

test('a container for the link list exists', () => {
  assert.ok(document.getElementById('links-list'));
});
