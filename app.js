(function () {
  'use strict';

  const STORAGE_KEY = 'rawabit.links';
  const TAG_SPLIT = /[,،]/;
  let editingId = null;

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
    if (!Array.isArray(parsed)) return [];
    return parsed.map((record) => {
      if (record === null || typeof record !== 'object' || Array.isArray(record)) {
        return record;
      }
      const tags = Array.isArray(record.tags)
        ? record.tags.filter((tag) => typeof tag === 'string')
        : [];
      return {
        id: record.id,
        url: record.url,
        title: record.title,
        note: record.note,
        tags: tags,
        favorite: record.favorite,
        createdAt: record.createdAt
      };
    });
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

  function findLinkIndex(links, id) {
    if (!Array.isArray(links) || typeof id !== 'string') return -1;
    for (let index = 0; index < links.length; index += 1) {
      const record = links[index];
      if (record && typeof record === 'object' && !Array.isArray(record) &&
          typeof record.id === 'string' && record.id === id) {
        return index;
      }
    }
    return -1;
  }

  function updateLinkById(id, values) {
    const links = loadLinks();
    const index = findLinkIndex(links, id);
    if (index < 0) return false;
    const input = values && typeof values === 'object' ? values : {};
    const url = validateUrl(input.url);
    const title = typeof input.title === 'string' ? input.title.trim() : '';
    if (!url || !title) return false;
    const original = links[index];
    const updated = {
      id: original.id,
      url: url,
      title: title,
      note: typeof input.note === 'string' ? input.note.trim() : '',
      tags: splitTags(input.tags),
      favorite: original.favorite,
      createdAt: original.createdAt
    };
    if (!isValidRecord(updated)) return false;
    const next = links.slice();
    next[index] = updated;
    return saveLinks(next);
  }

  function deleteLinkById(id) {
    const links = loadLinks();
    const index = findLinkIndex(links, id);
    if (index < 0) return false;
    const next = links.slice(0, index).concat(links.slice(index + 1));
    return saveLinks(next);
  }

  function toggleFavoriteById(id) {
    const links = loadLinks();
    const index = findLinkIndex(links, id);
    if (index < 0) return false;
    const original = links[index];
    if (!isValidRecord(original)) return false;
    const updated = {
      id: original.id,
      url: original.url,
      title: original.title,
      note: original.note,
      tags: original.tags,
      favorite: !original.favorite,
      createdAt: original.createdAt
    };
    if (!isValidRecord(updated)) return false;
    const next = links.slice();
    next[index] = updated;
    return saveLinks(next);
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

  function startEdit(id) {
    const links = loadLinks();
    const index = findLinkIndex(links, id);
    if (index < 0) {
      showError('تعذر العثور على الرابط المطلوب تعديله.');
      return false;
    }
    const link = links[index];
    document.getElementById('url').value = typeof link.url === 'string' ? link.url : '';
    document.getElementById('title').value = typeof link.title === 'string' ? link.title : '';
    document.getElementById('note').value = typeof link.note === 'string' ? link.note : '';
    document.getElementById('tags').value = Array.isArray(link.tags) ? link.tags.join('، ') : '';
    editingId = link.id;
    document.getElementById('submit-button').textContent = 'حفظ التعديل';
    document.getElementById('add-link-heading').textContent = 'تعديل رابط';
    document.getElementById('cancel-edit').hidden = false;
    clearMessages();
    return true;
  }

  function cancelEdit() {
    editingId = null;
    const form = document.getElementById('add-link-form');
    if (form) form.reset();
    document.getElementById('submit-button').textContent = 'إضافة';
    document.getElementById('add-link-heading').textContent = 'إضافة رابط';
    document.getElementById('cancel-edit').hidden = true;
    clearMessages();
  }

  function handleDeleteClick(event) {
    const button = event.currentTarget;
    const id = button && typeof button.getAttribute === 'function' ? button.getAttribute('data-id') : null;
    if (typeof id !== 'string' || !id) return false;
    const item = typeof button.closest === 'function' ? button.closest('li') : null;
    const anchor = item ? item.querySelector('a') : null;
    const title = anchor ? anchor.textContent : '';
    const message = 'هل تريد حذف الرابط «' + title + '»؟ لا يمكن التراجع عن ذلك.';
    if (!window.confirm(message)) return false;
    if (!deleteLinkById(id)) {
      showError('تعذر حذف الرابط. الرابط غير موجود أو تعذرت الكتابة في التخزين.');
      return false;
    }
    if (editingId === id) cancelEdit();
    renderLinks(loadLinks());
    showError('');
    showStatus('تم حذف الرابط بنجاح.');
    return true;
  }

  function handleFavoriteClick(event) {
    const button = event.currentTarget;
    const id = button && typeof button.getAttribute === 'function' ? button.getAttribute('data-id') : null;
    if (typeof id !== 'string' || !id) {
      showError('تعذر تحديد الرابط المطلوب تحديثه.');
      return false;
    }
    if (!toggleFavoriteById(id)) {
      showError('تعذر تحديث المفضلة. الرابط غير موجود أو تعذرت الكتابة في التخزين.');
      return false;
    }
    showError('');
    renderLinks(loadLinks());
    return true;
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
      if (link.favorite === true) item.classList.add('is-favorite');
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
      if (typeof link.id === 'string') {
        const favoriteButton = document.createElement('button');
        favoriteButton.type = 'button';
        favoriteButton.className = 'link-favorite';
        favoriteButton.setAttribute('data-id', link.id);
        favoriteButton.setAttribute('aria-pressed', link.favorite === true ? 'true' : 'false');
        favoriteButton.setAttribute('aria-label', link.favorite === true
          ? 'إزالة الرابط من المفضلة'
          : 'إضافة الرابط إلى المفضلة');
        favoriteButton.textContent = link.favorite === true ? '★ مفضلة' : '☆ إضافة إلى المفضلة';
        favoriteButton.addEventListener('click', handleFavoriteClick);
        item.appendChild(favoriteButton);
        const editButton = document.createElement('button');
        editButton.type = 'button';
        editButton.className = 'link-edit';
        editButton.textContent = 'تعديل';
        editButton.setAttribute('data-id', link.id);
        editButton.addEventListener('click', () => startEdit(link.id));
        item.appendChild(editButton);
        const deleteButton = document.createElement('button');
        deleteButton.type = 'button';
        deleteButton.className = 'link-delete';
        deleteButton.textContent = 'حذف';
        deleteButton.setAttribute('data-id', link.id);
        deleteButton.addEventListener('click', handleDeleteClick);
        item.appendChild(deleteButton);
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

    if (editingId !== null) {
      const values = {
        url: urlInput.value,
        title: titleInput.value,
        note: noteInput.value,
        tags: tagsInput.value
      };
      if (!updateLinkById(editingId, values)) {
        showError('تعذر حفظ التعديل. الرابط غير موجود أو تعذرت الكتابة في التخزين.');
        return;
      }
      cancelEdit();
      renderLinks(loadLinks());
      showStatus('تم حفظ التعديل بنجاح.');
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
    const cancel = document.getElementById('cancel-edit');
    if (cancel) cancel.addEventListener('click', cancelEdit);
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
    findLinkIndex,
    updateLinkById,
    deleteLinkById,
    toggleFavoriteById,
    handleFavoriteClick,
    renderLinks,
    startEdit,
    cancelEdit,
    handleSubmit,
    init
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();
