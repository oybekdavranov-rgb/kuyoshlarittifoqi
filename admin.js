const state = {
  session: null,
  elements: [],
  files: [],
  selectedId: null,
  currentView: 'content',
};

const viewTitle = document.getElementById('viewTitle');
const userInfo = document.getElementById('userInfo');
const statsGrid = document.getElementById('statsGrid');
const searchInput = document.getElementById('searchInput');
const typeFilter = document.getElementById('typeFilter');
const elementList = document.getElementById('elementList');
const editorPane = document.getElementById('editorPane');
const selectedType = document.getElementById('selectedType');
const listCount = document.getElementById('listCount');
const fileList = document.getElementById('fileList');
const fileCount = document.getElementById('fileCount');
const uploadForm = document.getElementById('uploadForm');
const uploadInput = document.getElementById('uploadInput');
const uploadMessage = document.getElementById('uploadMessage');
const settingsForm = document.getElementById('settingsForm');
const settingsMessage = document.getElementById('settingsMessage');
const logoutBtn = document.getElementById('logoutBtn');

const navButtons = [...document.querySelectorAll('.nav-btn')];
const views = [...document.querySelectorAll('.view')];

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function setMessage(el, text, type = '') {
  el.textContent = text;
  el.className = `form-message ${type}`.trim();
}

async function api(url, options = {}) {
  const res = await fetch(url, options);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || 'So‘rov bajarilmadi');
  }
  return data;
}

async function loadSession() {
  const data = await api('/api/admin/session');
  if (!data.authenticated) {
    window.location.href = '/admin/login';
    return;
  }
  state.session = data.user;
  userInfo.textContent = `Login: ${data.user.email}`;
}

async function loadElements() {
  const data = await api('/api/admin/elements');
  state.elements = data.elements;
  renderStats(data.summary);
  if (!state.selectedId && state.elements.length) {
    state.selectedId = state.elements[0].id;
  }
  renderElementList();
  renderEditor();
}

async function loadFiles() {
  const data = await api('/api/admin/files');
  state.files = data.files;
  renderFiles();
}

function renderStats(summary) {
  const stats = [
    ['Jami', summary.total],
    ['Text', summary.text],
    ['Link', summary.links],
    ['Image', summary.images],
    ['Video', summary.videos],
    ['O‘zgargan', summary.overridden],
  ];
  statsGrid.innerHTML = stats.map(([label, value]) => `<span class="stat-pill">${label}: ${value}</span>`).join('');
}

function getFilteredElements() {
  const query = searchInput.value.trim().toLowerCase();
  const filter = typeFilter.value;
  return state.elements.filter((item) => {
    const matchesType = filter === 'all' || item.type === filter;
    const haystack = `${item.id} ${item.label} ${item.context} ${JSON.stringify(item.current)}`.toLowerCase();
    const matchesQuery = !query || haystack.includes(query);
    return matchesType && matchesQuery;
  });
}

function renderElementList() {
  const filtered = getFilteredElements();
  listCount.textContent = `${filtered.length} ta`;
  if (!filtered.some((item) => item.id === state.selectedId)) {
    state.selectedId = filtered[0]?.id || null;
  }
  elementList.innerHTML = filtered.length
    ? filtered
        .map(
          (item) => `
            <article class="element-item ${item.id === state.selectedId ? 'active' : ''}" data-id="${item.id}">
              <h4>${escapeHtml(item.label || item.id)}</h4>
              <div class="muted small">${escapeHtml(item.context)}</div>
              <div class="meta-row">
                <span class="meta-chip">${item.type}</span>
                <span class="meta-chip">${item.tag}</span>
                ${item.hasOverride ? '<span class="meta-chip">override</span>' : ''}
              </div>
            </article>
          `
        )
        .join('')
    : '<div class="empty-state">Mos element topilmadi.</div>';

  [...elementList.querySelectorAll('.element-item')].forEach((item) => {
    item.addEventListener('click', () => {
      state.selectedId = item.dataset.id;
      renderElementList();
      renderEditor();
    });
  });
}

function fileOptions(accept = 'all') {
  const filtered = state.files.filter((file) => {
    if (accept === 'image') return file.mime_type.startsWith('image/');
    if (accept === 'video') return file.mime_type.startsWith('video/');
    return true;
  });
  const options = ['<option value="">Kutubxonadan tanlang</option>'];
  for (const file of filtered) {
    options.push(`<option value="${escapeHtml(file.public_path)}">${escapeHtml(file.original_name)}</option>`);
  }
  return options.join('');
}

function field(label, inputHtml, helper = '') {
  return `
    <label>
      <span>${label}</span>
      ${inputHtml}
      ${helper ? `<div class="helper">${helper}</div>` : ''}
    </label>
  `;
}

function checkbox(label, id, checked) {
  return `<label class="checkbox-row"><input type="checkbox" id="${id}" ${checked ? 'checked' : ''}> <span>${label}</span></label>`;
}

function renderEditor() {
  const item = state.elements.find((entry) => entry.id === state.selectedId);
  if (!item) {
    editorPane.className = 'editor-pane empty-state';
    editorPane.textContent = 'Chap tomondan element tanlang.';
    selectedType.textContent = '';
    return;
  }

  selectedType.textContent = `${item.type} • ${item.id}`;
  editorPane.className = 'editor-pane';

  const current = item.current || {};
  const original = item.original || {};

  let specificFields = '';
  if (item.type === 'text') {
    specificFields = `
      ${field('Text', `<textarea id="field-text" rows="8">${escapeHtml(current.text || '')}</textarea>`, 'Bu qiymat saytdagi matnni almashtiradi.')}
    `;
  }
  if (item.type === 'link') {
    specificFields = `
      ${item.editableText ? field('Link text', `<input id="field-text" value="${escapeHtml(current.text || '')}">`) : ''}
      ${field('URL', `<input id="field-href" value="${escapeHtml(current.href || '')}">`, 'https://..., /ichki-yo‘l, #anchor, mailto:, tel: mumkin.')}
      ${field('Target', `<select id="field-target"><option value="_self" ${current.target === '_blank' ? '' : 'selected'}>Shu oynada</option><option value="_blank" ${current.target === '_blank' ? 'selected' : ''}>Yangi oynada</option></select>`)}
    `;
  }
  if (item.type === 'image') {
    specificFields = `
      ${field('Image URL', `<input id="field-src" value="${escapeHtml(current.src || '')}">`, 'Upload qilingan fayl URL manzili yoki tashqi rasm linki.')}
      ${field('Kutubxonadan image tanlash', `<select id="file-picker">${fileOptions('image')}</select>`)}
      ${field('Alt text', `<input id="field-alt" value="${escapeHtml(current.alt || '')}">`)}
      ${field('Title', `<input id="field-title" value="${escapeHtml(current.title || '')}">`)}
    `;
  }
  if (item.type === 'video') {
    specificFields = `
      ${field('Video URL', `<input id="field-src" value="${escapeHtml(current.src || '')}">`, 'Upload qilingan MP4 yoki tashqi video URL.')}
      ${field('Kutubxonadan video tanlash', `<select id="file-picker">${fileOptions('video')}</select>`)}
      ${field('MIME type', `<input id="field-mimeType" value="${escapeHtml(current.mimeType || '')}" placeholder="video/mp4">`)}
      ${field('Poster URL', `<input id="field-poster" value="${escapeHtml(current.poster || '')}">`)}
      <div class="inline-actions">
        ${checkbox('Autoplay', 'field-autoplay', Boolean(current.autoplay))}
        ${checkbox('Controls', 'field-controls', Boolean(current.controls))}
        ${checkbox('Muted', 'field-muted', Boolean(current.muted))}
        ${checkbox('Loop', 'field-loop', Boolean(current.loop))}
      </div>
    `;
  }

  const linkExtras = item.type === 'link'
    ? ''
    : `
      ${field('Bosilganda ochiladigan link', `<input id="field-linkUrl" value="${escapeHtml(current.linkUrl || '')}">`, 'Istalgan text, image yoki video ustiga link bog‘lash mumkin.')}
      ${field('Link target', `<select id="field-linkTarget"><option value="_self" ${current.linkTarget === '_blank' ? '' : 'selected'}>Shu oynada</option><option value="_blank" ${current.linkTarget === '_blank' ? 'selected' : ''}>Yangi oynada</option></select>`)}
    `;

  editorPane.innerHTML = `
    <div class="editor-grid">
      <div class="preview-box"><strong>Context:</strong> ${escapeHtml(item.context)}<br><strong>Original:</strong> <code>${escapeHtml(JSON.stringify(original))}</code></div>
      <form id="elementForm" class="stack">
        ${specificFields}
        ${linkExtras}
        ${checkbox('Elementni yashirish', 'field-hide', Boolean(current.hide))}
        <div class="inline-actions">
          <button type="submit" class="primary-btn">Saqlash</button>
          <button type="button" id="resetBtn" class="secondary-btn">Original holatga qaytarish</button>
          <a href="/" target="_blank" rel="noreferrer" class="secondary-btn" style="text-decoration:none;display:inline-flex;align-items:center;">Saytni ko‘rish</a>
        </div>
      </form>
      <p id="editorMessage" class="form-message"></p>
    </div>
  `;

  const filePicker = document.getElementById('file-picker');
  if (filePicker) {
    filePicker.addEventListener('change', (event) => {
      if (!event.target.value) return;
      const srcField = document.getElementById('field-src');
      if (srcField) srcField.value = event.target.value;
    });
  }

  document.getElementById('elementForm').addEventListener('submit', saveCurrentElement);
  document.getElementById('resetBtn').addEventListener('click', resetCurrentElement);
}

async function saveCurrentElement(event) {
  event.preventDefault();
  const item = state.elements.find((entry) => entry.id === state.selectedId);
  if (!item) return;
  const messageEl = document.getElementById('editorMessage');
  const payload = { hide: document.getElementById('field-hide')?.checked || false };

  if (item.type === 'text') {
    payload.text = document.getElementById('field-text').value;
    payload.linkUrl = document.getElementById('field-linkUrl').value;
    payload.linkTarget = document.getElementById('field-linkTarget').value;
  }
  if (item.type === 'link') {
    if (item.editableText) {
      payload.text = document.getElementById('field-text').value;
    }
    payload.href = document.getElementById('field-href').value;
    payload.target = document.getElementById('field-target').value;
  }
  if (item.type === 'image') {
    payload.src = document.getElementById('field-src').value;
    payload.alt = document.getElementById('field-alt').value;
    payload.title = document.getElementById('field-title').value;
    payload.linkUrl = document.getElementById('field-linkUrl').value;
    payload.linkTarget = document.getElementById('field-linkTarget').value;
  }
  if (item.type === 'video') {
    payload.src = document.getElementById('field-src').value;
    payload.mimeType = document.getElementById('field-mimeType').value;
    payload.poster = document.getElementById('field-poster').value;
    payload.autoplay = document.getElementById('field-autoplay').checked;
    payload.controls = document.getElementById('field-controls').checked;
    payload.muted = document.getElementById('field-muted').checked;
    payload.loop = document.getElementById('field-loop').checked;
    payload.linkUrl = document.getElementById('field-linkUrl').value;
    payload.linkTarget = document.getElementById('field-linkTarget').value;
  }

  try {
    await api(`/api/admin/elements/${encodeURIComponent(item.id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    setMessage(messageEl, 'Saqlab qo‘yildi.', 'success');
    await loadElements();
  } catch (error) {
    setMessage(messageEl, error.message, 'error');
  }
}

async function resetCurrentElement() {
  const item = state.elements.find((entry) => entry.id === state.selectedId);
  if (!item) return;
  const messageEl = document.getElementById('editorMessage');
  try {
    await api(`/api/admin/elements/${encodeURIComponent(item.id)}`, { method: 'DELETE' });
    setMessage(messageEl, 'Original holat tiklandi.', 'success');
    await loadElements();
  } catch (error) {
    setMessage(messageEl, error.message, 'error');
  }
}

function renderFiles() {
  fileCount.textContent = `${state.files.length} ta`;
  fileList.innerHTML = state.files.length
    ? state.files
        .map(
          (file) => `
            <article class="file-item">
              <h4>${escapeHtml(file.original_name)}</h4>
              <div class="muted small">${escapeHtml(file.mime_type)} • ${(file.size_bytes / 1024 / 1024).toFixed(2)} MB</div>
              <a class="file-url" href="${escapeHtml(file.public_path)}" target="_blank" rel="noreferrer">${escapeHtml(file.public_path)}</a>
              <div class="file-actions">
                <button class="secondary-btn copy-btn" data-url="${escapeHtml(file.public_path)}">URL nusxalash</button>
                <button class="secondary-btn delete-file-btn" data-filename="${escapeHtml(file.filename)}">O‘chirish</button>
              </div>
            </article>
          `
        )
        .join('')
    : '<div class="empty-state">Hozircha fayl yo‘q.</div>';

  [...fileList.querySelectorAll('.copy-btn')].forEach((btn) => {
    btn.addEventListener('click', async () => {
      await navigator.clipboard.writeText(btn.dataset.url);
      alert('URL nusxalandi');
    });
  });

  [...fileList.querySelectorAll('.delete-file-btn')].forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!confirm('Faylni o‘chirishni tasdiqlaysizmi?')) return;
      try {
        await api(`/api/admin/files/${encodeURIComponent(btn.dataset.filename)}`, { method: 'DELETE' });
        await loadFiles();
      } catch (error) {
        alert(error.message);
      }
    });
  });
}

uploadForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  setMessage(uploadMessage, '');
  const file = uploadInput.files[0];
  if (!file) {
    setMessage(uploadMessage, 'Fayl tanlang.', 'error');
    return;
  }
  const formData = new FormData();
  formData.append('file', file);
  try {
    const res = await fetch('/api/admin/files', { method: 'POST', body: formData });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Yuklashda xato');
    setMessage(uploadMessage, 'Fayl yuklandi.', 'success');
    uploadForm.reset();
    await loadFiles();
  } catch (error) {
    setMessage(uploadMessage, error.message, 'error');
  }
});

settingsForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  setMessage(settingsMessage, '');
  try {
    const data = await api('/api/admin/change-credentials', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        currentPassword: document.getElementById('currentPassword').value,
        newEmail: document.getElementById('newEmail').value,
        newPassword: document.getElementById('newPassword').value,
      }),
    });
    setMessage(settingsMessage, 'Credentials yangilandi.', 'success');
    document.getElementById('currentPassword').value = '';
    document.getElementById('newPassword').value = '';
    userInfo.textContent = `Login: ${data.user.email}`;
  } catch (error) {
    setMessage(settingsMessage, error.message, 'error');
  }
});

logoutBtn.addEventListener('click', async () => {
  await api('/api/admin/logout', { method: 'POST' });
  window.location.href = '/admin/login';
});

searchInput.addEventListener('input', () => {
  renderElementList();
  renderEditor();
});

typeFilter.addEventListener('change', () => {
  renderElementList();
  renderEditor();
});

navButtons.forEach((button) => {
  button.addEventListener('click', () => {
    state.currentView = button.dataset.view;
    navButtons.forEach((btn) => btn.classList.toggle('active', btn === button));
    views.forEach((view) => view.classList.toggle('active', view.id === `view-${state.currentView}`));
    viewTitle.textContent = state.currentView === 'content'
      ? 'Kontent boshqaruvi'
      : state.currentView === 'files'
      ? 'Fayl kutubxonasi'
      : 'Sozlamalar';
  });
});

(async function init() {
  try {
    await loadSession();
    await Promise.all([loadElements(), loadFiles()]);
  } catch (error) {
    alert(error.message);
  }
})();
