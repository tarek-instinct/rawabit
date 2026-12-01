(function () {
  'use strict';

  const STORAGE_KEY = 'rawabit.links';
  const TAG_SPLIT = /[,،]/;

  function loadLinks() {
    let raw;
    try {
      raw = window.localStorage.getItem(STORAGE_KEY);
    } catch (error) {
      return [];
    }
    if (typeof raw !== 'string') return [];
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      return [];
    }
    return Array.isArray(parsed) ? parsed : [];
  }

  function isValidRecord(record) {
    return record !== null && typeof record === 'object' && !Array.isArray(record) &&
      typeof record.id === 'string' && record.id.length > 0 &&
      typeof record.url === 'string' &&
      typeof record.title === 'string' &&
      typeof record.note === 'string' &&
      Array.isArray(record.tags) && record.tags.every((tag) => typeof tag === 'string') &&
      typeof record.favorite === 'boolean' &&
      typeof record.createdAt === 'string';
  }

  function saveLinks(links) {
    if (!Array.isArray(links) || !links.every(isValidRecord)) return false;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(links));
      return true;
    } catch (error) {
      return false;
    }
  }

  function validateUrl(value) {
    const trimmed = typeof value === 'string' ? value.trim() : '';
    if (!trimmed || !/^https?:\/\//i.test(trimmed)) return null;
    let parsed;
    try {
      parsed = new URL(trimmed);
    } catch (error) {
      return null;
    }
    if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || !parsed.hostname) return null;
    return trimmed;
  }

  function splitTags(value) {
    const seen = Object.create(null);
    const tags = [];
    for (const part of String(value == null ? '' : value).split(TAG_SPLIT)) {
      const tag = part.trim();
      if (tag && !seen[tag]) {
        seen[tag] = true;
        tags.push(tag);
      }
    }
    return tags;
  }

  function newId() {
    return String(Date.now()) + '-' + Math.random().toString(36).slice(2, 10);
  }

  function showError(message) {
    document.getElementById('error-message').textContent = message;
  }

  function showStatus(message) {
    document.getElementById('status-message').textContent = message;
  }

  function clearMessages() {
    showError('');
    showStatus('');
  }

  function renderLinks(links) {
    const list = document.getElementById('links-list');
    list.textContent = '';
    for (const link of links) {
      const item = document.createElement('li');
      const anchor = document.createElement('a');
      anchor.textContent = link.title;
      const safeUrl = validateUrl(link.url);
      if (safeUrl) anchor.setAttribute('href', safeUrl);
      item.appendChild(anchor);
      if (link.note) {
        const note = document.createElement('span');
        note.textContent = ' — ' + link.note;
        item.appendChild(note);
      }
      list.appendChild(item);
    }
  }

  function handleSubmit(event) {
    event.preventDefault();
    clearMessages();

    const form = document.getElementById('add-link-form');
    const urlInput = document.getElementById('url');
    const titleInput = document.getElementById('title');
    const noteInput = document.getElementById('note');
    const tagsInput = document.getElementById('tags');

    const url = validateUrl(urlInput.value);
    if (!url) {
      showError('الرجاء إدخال رابط صحيح يبدأ بـ http أو https.');
      return;
    }

    const title = titleInput.value.trim();
    if (!title) {
      showError('الرجاء إدخال عنوان للرابط.');
      return;
    }

    const link = {
      id: newId(),
      url: url,
      title: title,
      note: noteInput.value.trim(),
      tags: splitTags(tagsInput.value),
      favorite: false,
      createdAt: new Date().toISOString()
    };

    const links = loadLinks();
    links.push(link);
    if (!saveLinks(links)) {
      showError('تعذر حفظ الرابط.');
      return;
    }

    form.reset();
    renderLinks(links);
    showStatus('تمت إضافة الرابط بنجاح.');
  }

  function init() {
    const form = document.getElementById('add-link-form');
    if (form) form.addEventListener('submit', handleSubmit);
    document.documentElement.dataset.appReady = 'true';
  }

  window.Rawabit = {
    STORAGE_KEY,
    loadLinks,
    saveLinks,
    validateUrl,
    splitTags,
    isValidRecord,
    handleSubmit,
    init
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();
