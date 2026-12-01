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
    if (!list) return;
    list.textContent = '';
    const ordered = Array.from(links || []).sort((left, right) => {
      const a = left && typeof left === 'object' ? String(left.createdAt || '') : '';
      const b = right && typeof right === 'object' ? String(right.createdAt || '') : '';
      if (a < b) return 1;
      if (a > b) return -1;
      return 0;
    });
    let rendered = 0;
    for (const link of ordered) {
      if (!link || typeof link !== 'object' || Array.isArray(link)) continue;
      const item = document.createElement('li');
      const anchor = document.createElement('a');
      anchor.textContent = typeof link.title === 'string' ? link.title : '';
      const safeUrl = validateUrl(link.url);
      if (safeUrl) {
        anchor.setAttribute('href', safeUrl);
        anchor.setAttribute('target', '_blank');
        anchor.setAttribute('rel', 'noopener noreferrer');
      }
      item.appendChild(anchor);
      if (typeof link.note === 'string' && link.note.trim()) {
        const note = document.createElement('span');
        note.className = 'link-note';
        note.textContent = link.note;
        item.appendChild(note);
      }
      if (Array.isArray(link.tags) && link.tags.length) {
        const tagList = document.createElement('ul');
        tagList.className = 'link-tags';
        for (const tag of link.tags) {
          if (typeof tag !== 'string' || !tag) continue;
          const tagItem = document.createElement('li');
          tagItem.textContent = tag;
          tagList.appendChild(tagItem);
        }
        if (tagList.children.length) item.appendChild(tagList);
      }
      list.appendChild(item);
      rendered += 1;
    }
    const empty = document.getElementById('empty-message');
    if (empty) empty.hidden = rendered > 0;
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
    renderLinks(loadLinks());
    document.documentElement.dataset.appReady = 'true';
  }

  window.Rawabit = {
    STORAGE_KEY,
    loadLinks,
    saveLinks,
    validateUrl,
    splitTags,
    isValidRecord,
    renderLinks,
    handleSubmit,
    init
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();
