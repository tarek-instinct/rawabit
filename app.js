(function () {
  'use strict';

  const STORAGE_KEY = 'rawabit.links';
  const MAX_IMPORT_SIZE = 1024 * 1024;
  const TAG_SPLIT = /[,،]/;
  const DUPLICATE_WARNING = 'هذا الرابط محفوظ مسبقاً. يمكنك حفظه مع ذلك.';
  let editingId = null;
  let activeTag = null;
  let searchQuery = '';

  function normalizeRecord(record) {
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
  }

  function readStoredLinks() {
    let raw;
    try {
      raw = window.localStorage.getItem(STORAGE_KEY);
    } catch (error) {
      return { readable: false, links: [] };
    }
    if (typeof raw !== 'string') return { readable: true, links: [] };
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      return { readable: false, links: [] };
    }
    if (!Array.isArray(parsed)) return { readable: false, links: [] };
    return { readable: true, links: parsed.map(normalizeRecord) };
  }

  function loadLinks() {
    return readStoredLinks().links;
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

  function serializeLinks() {
    const stored = readStoredLinks();
    if (!stored.readable) return { json: null, count: 0, excluded: 0, unreadable: true };
    const links = stored.links;
    const records = [];
    let excluded = 0;
    for (const record of links) {
      if (!isValidRecord(record)) {
        excluded += 1;
        continue;
      }
      records.push({
        id: record.id,
        url: record.url,
        title: record.title,
        note: record.note,
        tags: record.tags.slice(),
        favorite: record.favorite,
        createdAt: record.createdAt
      });
    }
    return { json: JSON.stringify(records, null, 2), count: records.length, excluded: excluded };
  }

  function parseImport(text) {
    if (typeof text !== 'string') return null;
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch (error) {
      return null;
    }
    if (!Array.isArray(parsed)) return null;
    const records = [];
    for (const entry of parsed) {
      const record = normalizeRecord(entry);
      if (!isValidRecord(record)) return null;
      const url = validateUrl(record.url);
      if (!url) return null;
      records.push(Object.assign({}, record, { url: url }));
    }
    return records;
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

  function collectTags(links) {
    const source = arguments.length > 0 ? links : loadLinks();
    const seen = Object.create(null);
    const tags = [];
    if (!Array.isArray(source)) return tags;
    for (const record of source) {
      if (record === null || typeof record !== 'object' || Array.isArray(record)) continue;
      if (!Array.isArray(record.tags)) continue;
      for (const tag of record.tags) {
        if (typeof tag !== 'string' || seen[tag]) continue;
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

  function findDuplicateLink(value, currentId) {
    const url = validateUrl(value);
    if (!url) return null;
    const links = loadLinks();
    for (const record of links) {
      if (!record || typeof record !== 'object' || Array.isArray(record)) continue;
      if (typeof record.url !== 'string' || record.url !== url) continue;
      if (typeof currentId === 'string' && record.id === currentId) continue;
      return record;
    }
    return null;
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

  function renameTag(oldTag, newTag) {
    const target = typeof oldTag === 'string' ? oldTag.trim() : '';
    const cleaned = splitTags(newTag);
    if (!target || cleaned.length !== 1) return false;
    const replacement = cleaned[0];
    const links = loadLinks();
    let changed = false;
    const next = [];
    for (const record of links) {
      if (!isValidRecord(record)) return false;
      if (record.tags.indexOf(target) === -1) {
        next.push(record);
        continue;
      }
      const tags = [];
      for (const tag of record.tags) {
        const value = tag === target ? replacement : tag;
        if (tags.indexOf(value) === -1) tags.push(value);
      }
      const updated = {
        id: record.id,
        url: record.url,
        title: record.title,
        note: record.note,
        tags: tags,
        favorite: record.favorite,
        createdAt: record.createdAt
      };
      if (!isValidRecord(updated)) return false;
      next.push(updated);
      changed = true;
    }
    if (!changed) return false;
    return saveLinks(next);
  }

  function deleteTag(tag) {
    const target = typeof tag === 'string' ? tag.trim() : '';
    if (!target) return false;
    const links = loadLinks();
    let changed = false;
    const next = [];
    for (const record of links) {
      if (!isValidRecord(record)) return false;
      if (record.tags.indexOf(target) === -1) {
        next.push(record);
        continue;
      }
      const updated = {
        id: record.id,
        url: record.url,
        title: record.title,
        note: record.note,
        tags: record.tags.filter((value) => value !== target),
        favorite: record.favorite,
        createdAt: record.createdAt
      };
      if (!isValidRecord(updated)) return false;
      next.push(updated);
      changed = true;
    }
    if (!changed) return false;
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

  function handleUrlInput() {
    const error = document.getElementById('error-message');
    if (error && error.textContent === DUPLICATE_WARNING) showError('');
    return true;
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
    refreshView();
    showError('');
    showStatus('تم حذف الرابط بنجاح.');
    return true;
  }

  function handleExportClick(event) {
    if (event && typeof event.preventDefault === 'function') event.preventDefault();
    clearMessages();
    try {
      window.localStorage.getItem(STORAGE_KEY);
    } catch (error) {
      showError('تعذر تصدير الروابط لأن قراءة التخزين غير متاحة.');
      return false;
    }
    const result = serializeLinks();
    if (!result || typeof result.json !== 'string') {
      if (result && result.unreadable) {
        showError('تعذر تصدير الروابط لأن البيانات المحفوظة تالفة أو غير قابلة للقراءة.');
      } else {
        showError('تعذر تصدير الروابط. البيانات المحفوظة غير صالحة.');
      }
      return false;
    }
    if (result.count === 0) {
      if (result.excluded > 0) showError('تعذر تصدير الروابط لأن السجلات المحفوظة غير صالحة.');
      else showStatus('لا توجد روابط لتصديرها.');
      return false;
    }
    let objectUrl = null;
    let anchor = null;
    try {
      const blob = new Blob([result.json], { type: 'application/json' });
      objectUrl = URL.createObjectURL(blob);
      anchor = document.createElement('a');
      anchor.href = objectUrl;
      anchor.download = 'rawabit-links.json';
      document.body.appendChild(anchor);
      anchor.click();
    } catch (error) {
      if (anchor && anchor.parentNode) anchor.parentNode.removeChild(anchor);
      if (objectUrl !== null) URL.revokeObjectURL(objectUrl);
      showError('تعذر تصدير الروابط. حدث خطأ أثناء إنشاء ملف التنزيل.');
      return false;
    }
    if (anchor && anchor.parentNode) anchor.parentNode.removeChild(anchor);
    URL.revokeObjectURL(objectUrl);
    let message = 'تم تصدير ' + result.count + ' من الروابط بنجاح بتاريخ ' +
      new Date().toISOString().slice(0, 10) + '.';
    if (result.excluded > 0) message += ' تم تجاهل ' + result.excluded + ' سجل غير صالح.';
    showStatus(message);
    return true;
  }

  function readImportFile(file) {
    if (typeof file.text === 'function') return file.text();
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result == null ? '' : reader.result));
      reader.onerror = () => reject(reader.error || new Error('file read failed'));
      reader.readAsText(file);
    });
  }

  async function handleImportChange(event) {
    const input = event && event.currentTarget && event.currentTarget.getAttribute
      ? event.currentTarget
      : document.getElementById('import-file');
    const file = input && input.files && input.files.length ? input.files[0] : null;
    clearMessages();
    try {
      if (!file) {
        showError('لم يتم اختيار ملف للاستيراد.');
        return false;
      }
      if (file.size === 0) {
        showError('الملف المختار فارغ.');
        return false;
      }
      if (file.size > MAX_IMPORT_SIZE) {
        showError('الملف كبير جداً. اختر ملفاً أصغر من ميجابايت.');
        return false;
      }
      let text;
      try {
        text = await readImportFile(file);
      } catch (error) {
        showError('تعذر قراءة الملف المختار.');
        return false;
      }
      const records = parseImport(text);
      if (!records) {
        showError('ملف الاستيراد غير صالح. يجب أن يحتوي على مصفوفة JSON من الروابط الصحيحة.');
        return false;
      }
      const stored = readStoredLinks();
      if (!stored.readable) {
        showError('تعذر استيراد الروابط لأن البيانات المحفوظة تالفة أو غير قابلة للقراءة.');
        return false;
      }
      const existing = stored.links;
      const seen = Object.create(null);
      const next = existing.slice();
      let added = 0;
      let skipped = 0;
      for (const link of existing) {
        if (link && typeof link.id === 'string') seen[link.id] = true;
      }
      for (const record of records) {
        if (seen[record.id]) {
          skipped += 1;
          continue;
        }
        seen[record.id] = true;
        next.push(record);
        added += 1;
      }
      if (!saveLinks(next)) {
        showError('تعذر حفظ الروابط المستوردة. لم يتم تغيير الروابط الموجودة.');
        return false;
      }
      refreshView();
      let message = added === 0
        ? 'لم يتم استيراد روابط جديدة.'
        : 'تم استيراد ' + added + ' من الروابط بنجاح.';
      if (skipped > 0) message += ' تم تخطي ' + skipped + ' رابط مكرر.';
      showStatus(message);
      return true;
    } finally {
      if (input && typeof input.value === 'string') input.value = '';
    }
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
    refreshView();
    return true;
  }

  function renderLinks(links, totalCount, favoriteCount) {
    const list = document.getElementById('links-list');
    if (!list) return;
    list.textContent = '';
    const source = Array.isArray(links) ? links : [];
    const hasFavorite = typeof favoriteCount === 'number'
      ? favoriteCount > 0
      : source.some((link) => link !== null && typeof link === 'object' &&
        !Array.isArray(link) && link.favorite === true);
    const ordered = sortLinks(filterLinksByFavorite(source));
    let rendered = 0;
    for (const link of ordered) {
      if (!link || typeof link !== 'object' || Array.isArray(link)) continue;
      const item = document.createElement('li');
      if (link.favorite === true) item.classList.add('is-favorite');
      const anchor = document.createElement('a');
      const title = typeof link.title === 'string' ? link.title : '';
      anchor.textContent = title;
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
          ? 'إزالة الرابط «' + title + '» من المفضلة'
          : 'إضافة الرابط «' + title + '» إلى المفضلة');
        favoriteButton.textContent = link.favorite === true ? '★ مفضلة' : '☆ إضافة إلى المفضلة';
        favoriteButton.addEventListener('click', handleFavoriteClick);
        item.appendChild(favoriteButton);
        const editButton = document.createElement('button');
        editButton.type = 'button';
        editButton.className = 'link-edit';
        editButton.textContent = 'تعديل';
        editButton.setAttribute('data-id', link.id);
        editButton.setAttribute('aria-label', 'تعديل الرابط «' + title + '»');
        editButton.addEventListener('click', () => startEdit(link.id));
        item.appendChild(editButton);
        const deleteButton = document.createElement('button');
        deleteButton.type = 'button';
        deleteButton.className = 'link-delete';
        deleteButton.textContent = 'حذف';
        deleteButton.setAttribute('data-id', link.id);
        deleteButton.setAttribute('aria-label', 'حذف الرابط «' + title + '»');
        deleteButton.addEventListener('click', handleDeleteClick);
        item.appendChild(deleteButton);
      }
      list.appendChild(item);
      rendered += 1;
    }
    const total = typeof totalCount === 'number' ? totalCount : source.length;
    let state = 'results';
    if (rendered > 0) state = 'none';
    else if (total === 0) state = 'empty';
    else if (isFavoritesOnly() && !hasFavorite) state = 'favorites';
    const empty = document.getElementById('empty-message');
    if (empty) empty.hidden = state !== 'empty';
    const noFavorites = document.getElementById('favorites-empty-message');
    if (noFavorites) noFavorites.hidden = state !== 'favorites';
    const noResults = document.getElementById('search-empty-message');
    if (noResults) noResults.hidden = state !== 'results';
  }

  function handleRenameTagClick(event) {
    const button = event.currentTarget;
    const tag = button && typeof button.getAttribute === 'function'
      ? button.getAttribute('data-tag') : null;
    if (typeof tag !== 'string' || !tag) return false;
    clearMessages();
    const answer = window.prompt('اكتب الاسم الجديد للوسم «' + tag + '»:');
    if (answer === null || splitTags(answer).length !== 1) {
      showError('تعذر إعادة تسمية الوسم. اكتب اسما واحدا غير فارغ.');
      return false;
    }
    const replacement = splitTags(answer)[0];
    const wasActive = activeTag === tag;
    if (!renameTag(tag, answer)) {
      showError('تعذر إعادة تسمية الوسم. الرابط غير موجود أو تعذرت الكتابة في التخزين.');
      return false;
    }
    if (wasActive) activeTag = replacement;
    refreshView();
    showError('');
    showStatus('تمت إعادة تسمية الوسم بنجاح.');
    return true;
  }

  function handleDeleteTagClick(event) {
    const button = event.currentTarget;
    const tag = button && typeof button.getAttribute === 'function'
      ? button.getAttribute('data-tag') : null;
    if (typeof tag !== 'string' || !tag) return false;
    clearMessages();
    const message = 'هل تريد حذف الوسم «' + tag + '» من كل الروابط؟ لا يمكن التراجع عن ذلك.';
    if (!window.confirm(message)) return false;
    if (!deleteTag(tag)) {
      showError('تعذر حذف الوسم. الوسم غير موجود أو تعذرت الكتابة في التخزين.');
      return false;
    }
    refreshView();
    showError('');
    showStatus('تم حذف الوسم بنجاح.');
    return true;
  }

  function renderTagControls(tags) {
    const controls = document.getElementById('tag-controls');
    if (!controls) return;
    const editControls = document.getElementById('tag-edit-controls');
    const list = Array.isArray(tags) ? tags : collectTags();
    controls.textContent = '';
    if (editControls) editControls.textContent = '';
    for (const tag of list) {
      if (typeof tag !== 'string') continue;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'tag-control';
      button.setAttribute('data-tag', tag);
      button.setAttribute('aria-pressed', tag === activeTag ? 'true' : 'false');
      button.setAttribute('aria-label', 'تصفية الروابط بوسم: ' + tag);
      button.textContent = 'تصفية بوسم: ' + tag;
      button.addEventListener('click', () => handleTagClick(tag));
      controls.appendChild(button);
      if (editControls) {
        const rename = document.createElement('button');
        rename.type = 'button';
        rename.className = 'tag-rename';
        rename.setAttribute('data-tag', tag);
        rename.setAttribute('aria-label', 'إعادة تسمية الوسم ' + tag);
        rename.textContent = 'إعادة تسمية: ' + tag;
        rename.addEventListener('click', handleRenameTagClick);
        editControls.appendChild(rename);
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'tag-delete';
        remove.setAttribute('data-tag', tag);
        remove.setAttribute('aria-label', 'حذف الوسم ' + tag);
        remove.textContent = 'حذف الوسم: ' + tag;
        remove.addEventListener('click', handleDeleteTagClick);
        editControls.appendChild(remove);
      }
    }
    const bar = document.getElementById('tag-filter');
    if (bar) bar.hidden = list.length === 0;
  }

  function renderTags(links) {
    renderTagControls(collectTags(links));
    const clear = document.getElementById('clear-tag-filter');
    if (clear) clear.hidden = activeTag === null;
  }

  function handleTagClick(tag) {
    if (typeof tag !== 'string') return false;
    activeTag = activeTag === tag ? null : tag;
    refreshView();
    return true;
  }

  function handleClearTagFilter() {
    activeTag = null;
    refreshView();
    return true;
  }

  function filterLinksByTag(links, tag) {
    if (!Array.isArray(links) || tag === null) return links || [];
    return links.filter((link) => link !== null && typeof link === 'object' &&
      !Array.isArray(link) && Array.isArray(link.tags) && link.tags.indexOf(tag) !== -1);
  }

  function searchableText(value) {
    return typeof value === 'string' ? value.toLowerCase() : '';
  }

  function matchesQuery(link, needle) {
    if (link === null || typeof link !== 'object' || Array.isArray(link)) return false;
    if (searchableText(link.title).includes(needle)) return true;
    if (searchableText(link.note).includes(needle)) return true;
    if (searchableText(link.url).includes(needle)) return true;
    if (Array.isArray(link.tags)) {
      for (const tag of link.tags) {
        if (searchableText(tag).includes(needle)) return true;
      }
    }
    return false;
  }

  function filterLinksByQuery(links, query) {
    const source = Array.isArray(links) ? links : [];
    const needle = typeof query === 'string' ? query.trim().toLowerCase() : '';
    if (!needle) return source;
    return source.filter((link) => matchesQuery(link, needle));
  }

  function handleSearchInput(event) {
    const input = event && event.currentTarget && typeof event.currentTarget.value === 'string'
      ? event.currentTarget
      : document.getElementById('search-input');
    searchQuery = input && typeof input.value === 'string' ? input.value : '';
    refreshView();
    return true;
  }

  function isFavoritesOnly() {
    const control = document.getElementById('favorites-only');
    return !!(control && control.checked === true);
  }

  function filterLinksByFavorite(links) {
    const source = Array.isArray(links) ? links : [];
    if (!isFavoritesOnly()) return source;
    return source.filter((link) => link !== null && typeof link === 'object' &&
      !Array.isArray(link) && link.favorite === true);
  }

  function handleFavoritesChange() {
    refreshView();
    return true;
  }

  function getSortOrder() {
    const control = document.getElementById('sort-order');
    const value = control && typeof control.value === 'string' ? control.value : '';
    return value === 'oldest' || value === 'title' ? value : 'newest';
  }

  function recordText(record, field) {
    if (!record || typeof record !== 'object' || Array.isArray(record)) return '';
    const value = record[field];
    return typeof value === 'string' ? value : '';
  }

  function compareText(left, right) {
    if (left < right) return -1;
    if (left > right) return 1;
    return 0;
  }

  function compareCreation(left, right, order) {
    const byDate = compareText(recordText(left, 'createdAt'), recordText(right, 'createdAt'));
    if (byDate !== 0) return order === 'oldest' ? byDate : -byDate;
    return compareText(recordText(left, 'id'), recordText(right, 'id'));
  }

  function sortLinks(links) {
    const source = Array.isArray(links) ? links : [];
    const order = getSortOrder();
    if (order === 'title') {
      return source.slice().sort((left, right) => {
        const byTitle = recordText(left, 'title').localeCompare(recordText(right, 'title'), 'ar');
        return byTitle !== 0 ? byTitle : compareCreation(left, right, 'newest');
      });
    }
    return source.slice().sort((left, right) => compareCreation(left, right, order));
  }

  function handleSortChange() {
    refreshView();
    return true;
  }

  function refreshView() {
    const links = loadLinks();
    if (activeTag !== null && collectTags(links).indexOf(activeTag) === -1) activeTag = null;
    renderTags(links);
    const byTag = filterLinksByTag(links, activeTag);
    const favoriteCount = links.filter((link) => link !== null && typeof link === 'object' &&
      !Array.isArray(link) && link.favorite === true).length;
    renderLinks(filterLinksByQuery(byTag, searchQuery), links.length, favoriteCount);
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

    const duplicate = findDuplicateLink(urlInput.value, editingId);
    if (duplicate) showError(DUPLICATE_WARNING);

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
      refreshView();
      showStatus('تم حفظ التعديل بنجاح.');
      if (duplicate) showError(DUPLICATE_WARNING);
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
    refreshView();
    showStatus('تمت إضافة الرابط بنجاح.');
  }

  function init() {
    const form = document.getElementById('add-link-form');
    if (form) form.addEventListener('submit', handleSubmit);
    const urlField = document.getElementById('url');
    if (urlField) urlField.addEventListener('input', handleUrlInput);
    const cancel = document.getElementById('cancel-edit');
    if (cancel) cancel.addEventListener('click', cancelEdit);
    const clear = document.getElementById('clear-tag-filter');
    if (clear) clear.addEventListener('click', handleClearTagFilter);
    const search = document.getElementById('search-input');
    if (search) search.addEventListener('input', handleSearchInput);
    const favorites = document.getElementById('favorites-only');
    if (favorites) favorites.addEventListener('change', handleFavoritesChange);
    const sort = document.getElementById('sort-order');
    if (sort) sort.addEventListener('change', handleSortChange);
    const exportButton = document.getElementById('export-links');
    if (exportButton) exportButton.addEventListener('click', handleExportClick);
    const importField = document.getElementById('import-file');
    if (importField) importField.addEventListener('change', handleImportChange);
    refreshView();
    document.documentElement.dataset.appReady = 'true';
  }

  window.Rawabit = {
    STORAGE_KEY,
    loadLinks,
    saveLinks,
    serializeLinks,
    parseImport,
    validateUrl,
    splitTags,
    collectTags,
    isValidRecord,
    findLinkIndex,
    findDuplicateLink,
    updateLinkById,
    deleteLinkById,
    renameTag,
    deleteTag,
    toggleFavoriteById,
    handleExportClick,
    handleImportChange,
    handleFavoriteClick,
    renderLinks,
    renderTagControls,
    renderTags,
    handleTagClick,
    handleClearTagFilter,
    handleRenameTagClick,
    handleDeleteTagClick,
    filterLinksByTag,
    filterLinksByQuery,
    isFavoritesOnly,
    filterLinksByFavorite,
    handleFavoritesChange,
    getSortOrder,
    sortLinks,
    handleSortChange,
    matchesQuery,
    handleSearchInput,
    refreshView,
    startEdit,
    cancelEdit,
    handleSubmit,
    handleUrlInput,
    init
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();
