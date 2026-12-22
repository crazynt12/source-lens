import { ImageWorkbench } from './cropper.js';

const STORAGE_KEYS = {
  theme: 'sourcelens_theme',
  nsfwMode: 'sourcelens_nsfw_mode',
  incognito: 'sourcelens_incognito',
  apiKeys: 'sourcelens_api_keys',
  history: 'sourcelens_history',
};

const state = {
  theme: localStorage.getItem(STORAGE_KEYS.theme) || 'dark',
  nsfwMode: localStorage.getItem(STORAGE_KEYS.nsfwMode) || 'blur', // 'sfw' | 'blur' | 'show'
  incognito: localStorage.getItem(STORAGE_KEYS.incognito) === '1',
  apiKeys: loadJson(STORAGE_KEYS.apiKeys, {
    saucenaoKey: '',
    gelbooruUserId: '',
    gelbooruKey: '',
    rule34UserId: '',
    rule34Key: '',
  }),
  history: loadJson(STORAGE_KEYS.history, []),

  // Active image state
  filename: null,
  mimeType: null,
  sourceUrl: null, // original remote URL if loaded via URL
  tempPublicUrl: null, // optional litterbox 1h URL
  inspection: null,
  externalLinks: null,

  // Search results state
  searching: false,
  engineReports: [],
  results: [],
  activeFilter: 'all',
  sortBy: 'similarity',
  previewBlurred: false,
};

function loadJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? { ...fallback, ...JSON.parse(raw) } : fallback;
  } catch {
    return fallback;
  }
}

function loadHistory() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.history);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

state.history = loadHistory();

// DOM elements
const $ = (id) => document.getElementById(id);

const els = {
  inputStage: $('input-stage'),
  dropzone: $('dropzone'),
  fileInput: $('file-input'),
  urlForm: $('url-form'),
  urlInput: $('url-input'),
  btnLoadUrl: $('btn-load-url'),
  btnTrySample: $('btn-try-sample'),

  workbench: $('workbench'),
  canvasFrame: $('canvas-frame'),
  previewCanvas: $('preview-canvas'),
  cropIndicator: $('crop-indicator'),
  btnCropToggle: $('btn-crop-toggle'),
  btnFlip: $('btn-flip'),
  btnRotate: $('btn-rotate'),
  btnBlurPreview: $('btn-blur-preview'),
  btnResetEdit: $('btn-reset-edit'),
  btnChangeImage: $('btn-change-image'),
  btnSearchNow: $('btn-search-now'),
  btnDownloadEdited: $('btn-download-edited'),

  fileName: $('file-name'),
  fileSpecs: $('file-specs'),
  engineSelector: $('engine-selector'),
  hashStrip: $('hash-strip'),
  hashMd5: $('hash-md5'),
  hashSha1: $('hash-sha1'),

  aiBanner: $('ai-banner'),
  aiBannerTitle: $('ai-banner-title'),
  aiParams: $('ai-params'),
  aiPromptPre: $('ai-prompt-pre'),
  btnCopyAi: $('btn-copy-ai'),

  resultsSection: $('results-section'),
  engineStatusBar: $('engine-status-bar'),
  detectedTagsBar: $('detected-tags-bar'),
  resultsList: $('results-list'),
  countAll: $('count-all'),
  sortSelect: $('sort-select'),

  launchpadSection: $('launchpad-section'),
  relayBanner: $('relay-banner'),
  btnCreateTempLink: $('btn-create-temp-link'),
  btnOpenTopEngines: $('btn-open-top-engines'),
  extVisualGrid: $('ext-visual-grid'),
  extHashGrid: $('ext-hash-grid'),

  historySection: $('history-section'),
  historyStrip: $('history-strip'),
  btnClearHistory: $('btn-clear-history'),

  btnIncognito: $('btn-incognito'),
  btnTheme: $('btn-theme'),
  btnSettings: $('btn-settings'),
  settingsModal: $('settings-modal'),
  settingsForm: $('settings-form'),
  btnCloseSettings: $('btn-close-settings'),
  btnClearKeys: $('btn-clear-keys'),
  inputSaucenaoKey: $('input-saucenao-key'),
  inputGelbooruUser: $('input-gelbooru-user'),
  inputGelbooruKey: $('input-gelbooru-key'),
  inputRule34User: $('input-rule34-user'),
  inputRule34Key: $('input-rule34-key'),

  videoModal: $('video-modal'),
  videoTitle: $('video-title'),
  videoPlayer: $('video-player'),
  videoCaption: $('video-caption'),
  btnCloseVideo: $('btn-close-video'),

  toast: $('toast'),
};

let toastTimer = null;
function showToast(msg, isError = false) {
  els.toast.textContent = msg;
  els.toast.classList.toggle('error', isError);
  els.toast.classList.add('visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.toast.classList.remove('visible'), 3000);
}

function escapeHtml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatBytes(bytes) {
  if (!bytes) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

// Workbench initialization
const workbench = new ImageWorkbench(els.previewCanvas, els.canvasFrame, (editState) => {
  els.btnResetEdit.classList.toggle('hidden', !editState.isEdited);
  els.btnDownloadEdited.classList.toggle('hidden', !editState.isEdited);
  els.btnCropToggle.classList.toggle('active', workbench.cropMode);
  els.cropIndicator.classList.toggle('hidden', !workbench.cropMode);
  if (editState.isEdited) {
    state.tempPublicUrl = null;
    updateSpecsDisplay(editState.width, editState.height, true);
  } else if (state.inspection) {
    updateSpecsDisplay(state.inspection.width, state.inspection.height, false);
  }
});

// ============================================================================
// Theme, NSFW Mode & Incognito Controls
// ============================================================================

function applyTheme() {
  document.documentElement.setAttribute('data-theme', state.theme);
  localStorage.setItem(STORAGE_KEYS.theme, state.theme);
}

function applyNsfwMode() {
  localStorage.setItem(STORAGE_KEYS.nsfwMode, state.nsfwMode);
  document.querySelectorAll('.nsfw-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.nsfwMode === state.nsfwMode);
  });

  // Toggle NSFW-only engine checkboxes cleanly if SFW
  for (const val of ['iqdb3d', 'ehentai']) {
    const inp = els.engineSelector.querySelector(`input[value="${val}"]`);
    if (inp) {
      inp.disabled = state.nsfwMode === 'sfw';
      inp.closest('.engine-chip').style.opacity = state.nsfwMode === 'sfw' ? '0.45' : '1';
    }
  }

  // Re-render results & external links to reflect blur/SFW state immediately
  if (state.results.length || state.engineReports.length) {
    renderResults();
  }
  if (state.externalLinks) {
    refreshExternalLinksForMode();
  }
}

function applyIncognito() {
  localStorage.setItem(STORAGE_KEYS.incognito, state.incognito ? '1' : '0');
  els.btnIncognito.classList.toggle('active', state.incognito);
  els.btnIncognito.setAttribute('aria-pressed', String(state.incognito));
}

function includeNsfw() {
  return state.nsfwMode !== 'sfw';
}

// ============================================================================
// Image Loading (File, Clipboard Paste, Drag-Drop, Remote URL, Sample)
// ============================================================================

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('Không thể đọc tệp ảnh.'));
    reader.readAsDataURL(file);
  });
}

function updateSpecsDisplay(w, h, edited = false) {
  const parts = [];
  if (w && h) parts.push(`${w} × ${h}px`);
  if (state.inspection?.aspectRatio && !edited) parts.push(`Tỉ lệ ${state.inspection.aspectRatio}`);
  if (state.inspection?.sizeBytes && !edited) parts.push(formatBytes(state.inspection.sizeBytes));
  if (state.mimeType) parts.push(state.mimeType.replace('image/', '').toUpperCase());
  if (edited) parts.push('Đã chỉnh sửa');
  els.fileSpecs.textContent = parts.join(' · ');
}

function renderInspection(inspection) {
  state.inspection = inspection;
  if (!inspection) {
    els.hashStrip.classList.add('hidden');
    els.aiBanner.classList.add('hidden');
    return;
  }

  updateSpecsDisplay(inspection.width, inspection.height, workbench.isEdited);

  if (inspection.hashes) {
    els.hashMd5.textContent = inspection.hashes.md5;
    els.hashSha1.textContent = inspection.hashes.sha1;
    els.hashStrip.classList.remove('hidden');
  }

  const ai = inspection.aiMetadata;
  if (ai && ai.detected) {
    els.aiBannerTitle.textContent = `Phát hiện metadata tạo ảnh bằng AI · ${ai.generator || 'AI Generator'}`;
    const pills = [];
    if (ai.model) pills.push(`<span class="ai-pill">Model: ${escapeHtml(ai.model)}</span>`);
    if (ai.sampler) pills.push(`<span class="ai-pill">Sampler: ${escapeHtml(ai.sampler)}</span>`);
    if (ai.steps) pills.push(`<span class="ai-pill">Steps: ${escapeHtml(ai.steps)}</span>`);
    if (ai.cfgScale) pills.push(`<span class="ai-pill">CFG: ${escapeHtml(ai.cfgScale)}</span>`);
    if (ai.seed) pills.push(`<span class="ai-pill">Seed: ${escapeHtml(ai.seed)}</span>`);
    els.aiParams.innerHTML = pills.join('');

    const promptLines = [];
    if (ai.prompt) promptLines.push(`Prompt:\n${ai.prompt}`);
    if (ai.negativePrompt) promptLines.push(`\nNegative Prompt:\n${ai.negativePrompt}`);
    if (!promptLines.length && ai.raw) promptLines.push(ai.raw);
    els.aiPromptPre.textContent = promptLines.join('\n');
    els.aiBanner.classList.remove('hidden');
  } else {
    els.aiBanner.classList.add('hidden');
  }
}

async function handleLocalFile(file, autoSearch = true) {
  if (!file || (file.type && !file.type.startsWith('image/') && file.type !== 'application/octet-stream')) {
    showToast('Vui lòng chọn tệp hình ảnh (PNG, JPG, WebP, GIF).', true);
    return;
  }
  if (file.size > 15 * 1024 * 1024) {
    showToast('Ảnh vượt quá giới hạn 15 MB.', true);
    return;
  }

  try {
    const dataUrl = await readFileAsDataUrl(file);
    state.filename = file.name || 'clipboard-image.png';
    state.mimeType = file.type;
    state.sourceUrl = null;
    state.tempPublicUrl = null;

    await workbench.loadFromDataUrl(dataUrl, file.type);
    showWorkbench();

    // Quick inspect to show MD5/SHA-1 & AI metadata right away
    const res = await fetch('/api/inspect', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        imageBase64: dataUrl,
        filename: state.filename,
        mimeType: state.mimeType,
        includeNsfw: includeNsfw(),
      }),
    });
    const data = await res.json();
    if (data.ok) {
      renderInspection(data.inspection);
      renderLaunchpad(data.externalLinks);
    }

    if (autoSearch) {
      await runSearch();
    }
  } catch (err) {
    showToast(err.message || 'Không thể tải ảnh.', true);
  }
}

async function handleRemoteUrl(rawUrl, autoSearch = true) {
  const url = rawUrl.trim();
  if (!url) return;

  els.btnLoadUrl.disabled = true;
  els.btnLoadUrl.innerHTML = '<span class="spinner"></span> Đang tải ảnh...';

  try {
    const res = await fetch('/api/inspect', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        imageUrl: url,
        includeNsfw: includeNsfw(),
      }),
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      throw new Error(data.error || 'Không thể tải ảnh từ URL này.');
    }

    state.filename = data.inspection.filename || 'remote-image.jpg';
    state.mimeType = data.inspection.mimeType;
    state.sourceUrl = data.resolvedUrl || url;
    state.tempPublicUrl = null;

    await workbench.loadFromDataUrl(data.previewDataUrl, state.mimeType);
    showWorkbench();
    renderInspection(data.inspection);
    renderLaunchpad(data.externalLinks);

    if (autoSearch) {
      await runSearch();
    }
  } catch (err) {
    showToast(err.message || 'Không thể tải URL ảnh.', true);
  } finally {
    els.btnLoadUrl.disabled = false;
    els.btnLoadUrl.textContent = 'Tải & tìm nguồn';
  }
}

function showWorkbench() {
  els.inputStage.classList.add('hidden');
  els.workbench.classList.remove('hidden');
  els.fileName.textContent = state.filename || 'image';
}

let activeSearchController = null;

function resetToInputStage() {
  if (activeSearchController) {
    activeSearchController.abort();
    activeSearchController = null;
  }
  els.workbench.classList.add('hidden');
  els.inputStage.classList.remove('hidden');
  els.resultsSection.classList.add('hidden');
  els.launchpadSection.classList.add('hidden');
  els.aiBanner.classList.add('hidden');
  els.urlInput.value = '';
  state.sourceUrl = null;
  state.tempPublicUrl = null;
  state.inspection = null;
  state.externalLinks = null;
  state.results = [];
  state.engineReports = [];
}

// ============================================================================
// Multi-Engine Search
// ============================================================================

function getSelectedEngines() {
  return Array.from(els.engineSelector.querySelectorAll('input[type="checkbox"]:checked:not(:disabled)')).map(
    (el) => el.value
  );
}

async function runSearch() {
  if (activeSearchController) {
    activeSearchController.abort();
    activeSearchController = null;
  }
  const engines = getSelectedEngines();
  if (!engines.length) {
    showToast('Vui lòng chọn ít nhất một công cụ tìm kiếm.', true);
    return;
  }

  const controller = new AbortController();
  activeSearchController = controller;
  state.searching = true;
  els.btnSearchNow.innerHTML = '<span class="spinner"></span> Đang quét (bấm để chạy lại)';
  els.resultsSection.classList.remove('hidden');

  // Initialize live loading status chips
  const labels = {
    yandex: 'Yandex Visual (Web · Ảnh thật · 18+)',
    ehentai: 'E-Hentai Visual (Doujin · 18+)',
    booru_hash: 'Booru Exact MD5',
    tracemoe: 'trace.moe (Anime ≥87%)',
    iqdb: 'IQDB (2D Anime/Art)',
    iqdb3d: '3D IQDB (Cosplay/3D)',
    saucenao: 'SauceNAO',
  };
  state.engineReports = engines.map((id) => ({
    engineId: id,
    engineName: labels[id] || id,
    status: 'loading',
    message: 'Đang truy vấn...',
    elapsedMs: 0,
    count: 0,
  }));
  state.results = [];
  if (els.detectedTagsBar) {
    els.detectedTagsBar.innerHTML = '';
    els.detectedTagsBar.classList.add('hidden');
  }
  renderEngineStatuses();

  els.resultsList.innerHTML = `
    <div class="empty-state" style="grid-column:1/-1">
      <div class="spinner" style="margin:0 auto 0.65rem; width:22px; height:22px; color:var(--accent)"></div>
      <strong>Đang truy vấn song song ${engines.length} công cụ...</strong>
      <p>Yandex Visual, E-Hentai, Booru MD5 và trace.moe sẽ trả kết quả trực tiếp ngay trong trang.</p>
    </div>`;

  try {
    const useOriginalRemote = Boolean(state.sourceUrl && !workbench.isEdited);
    const payload = {
      engines,
      includeNsfw: includeNsfw(),
      apiKeys: state.apiKeys,
    };

    if (useOriginalRemote) {
      payload.imageUrl = state.sourceUrl;
    } else {
      let exported = workbench.exportDataUrl();
      // Keep base64 payload safely under Vercel's 4.5MB serverless limit for massive phone photos
      if (exported.dataUrl.length > 3.2 * 1024 * 1024 && workbench.workingCanvas.width) {
        const maxDim = 1500;
        const scale = Math.min(1, maxDim / Math.max(workbench.workingCanvas.width, workbench.workingCanvas.height));
        const tmp = document.createElement('canvas');
        tmp.width = Math.max(1, Math.round(workbench.workingCanvas.width * scale));
        tmp.height = Math.max(1, Math.round(workbench.workingCanvas.height * scale));
        tmp.getContext('2d').drawImage(workbench.workingCanvas, 0, 0, tmp.width, tmp.height);
        exported = { dataUrl: tmp.toDataURL('image/jpeg', 0.88), mimeType: 'image/jpeg' };
      }
      payload.imageBase64 = exported.dataUrl;
      payload.mimeType = exported.mimeType;
      payload.filename = state.filename || 'cropped.jpg';
    }

    const res = await fetch('/api/search?stream=1', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData.error || `Tìm kiếm thất bại (HTTP ${res.status}).`);
    }

    let latestInspection = state.inspection;
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    const handleEvent = (ev) => {
      if (ev.type === 'init') {
        latestInspection = ev.inspection;
        renderInspection(ev.inspection);
        if (state.tempPublicUrl && !ev.externalLinks.hasPublicUrl) {
          refreshExternalLinksWithUrl(state.tempPublicUrl);
        } else {
          renderLaunchpad(ev.externalLinks);
        }
      } else if (ev.type === 'engine' && ev.engine) {
        const idx = state.engineReports.findIndex((r) => r.engineId === ev.engine.engineId);
        if (idx >= 0) {
          state.engineReports[idx] = ev.engine;
        } else {
          state.engineReports.push(ev.engine);
        }
        if (Array.isArray(ev.engine.detectedTags) && ev.engine.detectedTags.length) {
          renderDetectedTags(ev.engine.detectedTags);
        }
        if (Array.isArray(ev.results) && ev.results.length) {
          state.results.push(...ev.results);
          state.results.sort((a, b) => (b.similarity || 0) - (a.similarity || 0));
        }
        renderEngineStatuses();
        renderResults();
      }
    };

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          handleEvent(JSON.parse(line));
        } catch {
          // ignore malformed line
        }
      }
    }
    if (buffer.trim()) {
      try {
        handleEvent(JSON.parse(buffer));
      } catch {
        // ignore
      }
    }

    renderEngineStatuses();
    renderResults();
    saveToHistory({ inspection: latestInspection, results: state.results });
  } catch (err) {
    if (err.name === 'AbortError') return;
    showToast(err.message || 'Lỗi khi tìm nguồn ảnh.', true);
    els.resultsList.innerHTML = `<div class="empty-state" style="grid-column:1/-1"><strong>Không thể hoàn tất tìm kiếm</strong><p>${escapeHtml(err.message)}</p></div>`;
  } finally {
    if (activeSearchController === controller) {
      activeSearchController = null;
      state.searching = false;
      els.btnSearchNow.disabled = false;
      els.btnSearchNow.textContent = 'Tìm nguồn ngay';
    }
  }
}

function renderDetectedTags(tags) {
  if (!els.detectedTagsBar || !tags?.length) return;
  els.detectedTagsBar.classList.remove('hidden');
  els.detectedTagsBar.innerHTML =
    `<span class="status-chip" style="border-color:transparent;background:transparent;padding-left:0"><strong>AI nhận diện từ khóa:</strong></span>` +
    tags
      .map(
        (t) =>
          `<a class="status-chip" href="https://www.google.com/search?q=${encodeURIComponent(t)}" target="_blank" rel="noopener noreferrer" title="Tìm thêm trên Google">${escapeHtml(t)} ↗</a>`
      )
      .join('');
}

function renderEngineStatuses() {
  els.engineStatusBar.innerHTML = state.engineReports
    .map((rep) => {
      const timeTxt = rep.elapsedMs ? ` · ${(rep.elapsedMs / 1000).toFixed(1)}s` : '';
      return `
        <span class="status-chip ${escapeHtml(rep.status)}" title="${escapeHtml(rep.message || '')}">
          <span class="status-dot"></span>
          <strong>${escapeHtml(rep.engineName)}</strong>
          <span>${escapeHtml(rep.message || '')}${timeTxt}</span>
        </span>`;
    })
    .join('');
}

function ratingLabel(rating) {
  const map = {
    safe: 'Safe',
    sensitive: 'Sensitive',
    questionable: '18+ Ecchi',
    explicit: '18+ Explicit',
    unrated: 'Unrated',
  };
  return map[rating] || 'Unrated';
}

function getFilteredSortedResults() {
  let list = [...state.results];

  // Respect live NSFW mode switch even on cached results
  if (state.nsfwMode === 'sfw') {
    list = list.filter((r) => !r.isNsfw);
  }

  els.countAll.textContent = String(list.length);

  if (state.activeFilter === 'high') {
    list = list.filter((r) => (r.similarity || 0) >= 80);
  } else if (state.activeFilter === 'exact') {
    list = list.filter((r) => r.engineId === 'booru_hash' || (r.engineId === 'yandex' && r.matchType === 'Exact Site'));
  } else if (state.activeFilter === 'anime') {
    list = list.filter((r) => r.engineId === 'tracemoe' || r.engineId === 'ehentai');
  } else if (state.activeFilter === 'nsfw') {
    list = list.filter((r) => r.isNsfw || r.rating === 'sensitive');
  }

  if (state.sortBy === 'resolution') {
    list.sort((a, b) => ((b.width || 0) * (b.height || 0)) - ((a.width || 0) * (a.height || 0)));
  } else if (state.sortBy === 'engine') {
    list.sort((a, b) => String(a.engineName).localeCompare(String(b.engineName)) || (b.similarity - a.similarity));
  } else {
    list.sort((a, b) => (b.similarity || 0) - (a.similarity || 0));
  }

  return list;
}

function renderResults() {
  const list = getFilteredSortedResults();

  if (!list.length) {
    const nsfwHint =
      state.nsfwMode === 'sfw' && state.results.some((r) => r.isNsfw)
        ? 'Một số kết quả 18+ đang bị ẩn bởi chế độ SFW. Chuyển sang "18+ Mờ" hoặc "18+ Hiện" trên thanh công cụ để xem.'
        : 'Hãy thử công cụ Cắt vùng (nếu ảnh có viền/nhiều khung), Lật ngang, hoặc mở rộng sang SauceNAO, ASCII2D, Yandex và E-Hentai SHA-1 ở mục bên dưới.';

    els.resultsList.innerHTML = `
      <div class="empty-state" style="grid-column:1/-1">
        <strong>Chưa có kết quả khớp trong bộ lọc hiện tại</strong>
        <p>${escapeHtml(nsfwHint)}</p>
      </div>`;
    return;
  }

  els.resultsList.innerHTML = list
    .map((item) => {
      const shouldBlur = item.isNsfw && state.nsfwMode === 'blur';
      const sim = typeof item.similarity === 'number' ? item.similarity : 0;
      const simClass = sim >= 85 ? 'high' : sim >= 65 ? 'mid' : '';
      const simText = item.matchType === 'Exact MD5' ? '100% MD5' : `${sim.toFixed(1)}%`;

      const metaLines = [];
      if (item.artist) metaLines.push(`<div class="result-meta-line"><strong>Tác giả:</strong> ${escapeHtml(item.artist)}</div>`);
      if (item.character) metaLines.push(`<div class="result-meta-line"><strong>Nhân vật:</strong> ${escapeHtml(item.character)}</div>`);
      if (item.episode || item.timestamp) {
        metaLines.push(
          `<div class="result-meta-line mono"><strong>Cảnh:</strong> ${item.episode ? `Tập ${escapeHtml(item.episode)} · ` : ''}${escapeHtml(item.timestamp || '')}</div>`
        );
      }
      if (item.width && item.height) {
        metaLines.push(`<div class="result-meta-line mono"><strong>Kích thước:</strong> ${item.width} × ${item.height}px</div>`);
      } else if (item.subtitle) {
        metaLines.push(`<div class="result-meta-line">${escapeHtml(item.subtitle)}</div>`);
      }

      const actions = [];
      if (item.url) {
        actions.push(
          `<a class="link-btn primary" href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer">Mở bài đăng ↗</a>`
        );
      }
      if (item.sourceUrl) {
        actions.push(
          `<a class="link-btn" href="${escapeHtml(item.sourceUrl)}" target="_blank" rel="noopener noreferrer">Nguồn gốc ↗</a>`
        );
      }
      if (item.videoUrl) {
        actions.push(
          `<button type="button" class="link-btn" data-video-url="${escapeHtml(item.videoUrl)}" data-video-title="${escapeHtml(item.title)}" data-video-cap="${escapeHtml((item.episode ? `Tập ${item.episode} · ` : '') + (item.timestamp || ''))}">Xem clip</button>`
        );
      }
      for (const ex of (item.extraLinks || []).slice(0, 2)) {
        if (ex.url && ex.url !== item.videoUrl) {
          actions.push(
            `<a class="link-btn" href="${escapeHtml(ex.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(ex.label)} ↗</a>`
          );
        }
      }
      if (item.url) {
        actions.push(`<button type="button" class="link-btn" data-copy-url="${escapeHtml(item.sourceUrl || item.url)}">Chép link</button>`);
      }

      return `
        <article class="result-card">
          <div class="result-thumb-wrap ${shouldBlur ? 'nsfw-blurred' : ''}">
            ${
              item.thumbnail
                ? `<img class="result-thumb" src="${escapeHtml(item.thumbnail)}" alt="${escapeHtml(item.title)}" loading="lazy" />`
                : `<div style="width:100%;height:100%;display:grid;place-items:center;color:var(--text-muted);font-size:0.74rem">No preview</div>`
            }
            <button type="button" class="nsfw-veil" data-unblur-thumb title="Bấm để xem rõ ảnh 18+">
              <span>18+ NSFW</span>
              <span style="font-weight:500;opacity:0.85">Bấm để hiện</span>
            </button>
            <span class="sim-badge ${simClass}">${escapeHtml(simText)}</span>
          </div>

          <div class="result-body">
            <div class="result-badges">
              <span class="site-pill">${escapeHtml(item.siteName || item.engineName)}</span>
              <span class="rating-pill ${escapeHtml(item.rating || 'unrated')}">${escapeHtml(ratingLabel(item.rating))}</span>
            </div>

            <h3 class="result-title">
              ${
                item.url
                  ? `<a href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(item.title)}</a>`
                  : escapeHtml(item.title)
              }
            </h3>

            <div class="result-meta">${metaLines.join('')}</div>
            <div class="result-actions">${actions.join('')}</div>
          </div>
        </article>`;
    })
    .join('');
}

// ============================================================================
// External Multi-Engine Launchpad & Optional Temp Relay
// ============================================================================

function renderLaunchpad(links) {
  state.externalLinks = links;
  if (!links) {
    els.launchpadSection.classList.add('hidden');
    return;
  }

  els.launchpadSection.classList.remove('hidden');
  els.relayBanner.classList.toggle('hidden', links.hasPublicUrl);
  els.btnOpenTopEngines.classList.toggle('hidden', !links.hasPublicUrl);

  els.extVisualGrid.innerHTML = (links.visual || [])
    .map(
      (eng) => `
      <a class="ext-card" href="${escapeHtml(eng.url)}" target="_blank" rel="noopener noreferrer">
        <div class="ext-card-top">
          <span class="ext-card-name">${escapeHtml(eng.name)}</span>
          <span class="${eng.nsfwCapable ? 'tag-18' : 'tag-sfw'}">${eng.nsfwCapable ? '18+' : 'SFW'}</span>
        </div>
        <span class="ext-card-badge">${escapeHtml(eng.badge)}</span>
        <span class="ext-card-desc">${escapeHtml(eng.description)}</span>
      </a>`
    )
    .join('');

  els.extHashGrid.innerHTML = (links.hashes || [])
    .map(
      (h) => `
      <a class="hash-link" href="${escapeHtml(h.url)}" target="_blank" rel="noopener noreferrer">
        <span class="hash-link-title">
          <span>${escapeHtml(h.name)}</span>
          <span class="mono" style="font-size:0.68rem;color:var(--text-muted)">${escapeHtml(h.hashType)}</span>
        </span>
        <span class="hash-link-sub">${escapeHtml(h.badge)}</span>
      </a>`
    )
    .join('');
}

function refreshExternalLinksForMode() {
  if (!state.inspection) return;
  const publicUrl = state.tempPublicUrl || (!workbench.isEdited ? state.sourceUrl : null);
  refreshExternalLinksWithUrl(publicUrl);
}

function refreshExternalLinksWithUrl(publicUrl) {
  const md5 = state.inspection?.hashes?.md5;
  const sha1 = state.inspection?.hashes?.sha1;
  const nsfw = includeNsfw();
  const enc = publicUrl ? encodeURIComponent(publicUrl) : null;

  const visual = [
    {
      id: 'saucenao',
      name: 'SauceNAO',
      badge: 'Anime · Pixiv · 18+',
      nsfwCapable: true,
      description: 'Mạnh nhất cho Pixiv, Doujinshi, E-Hentai, nHentai, Danbooru, Fakku',
      url: enc ? `https://saucenao.com/search.php?db=999${nsfw ? '&hide=0' : '&hide=3'}&url=${enc}` : 'https://saucenao.com/',
    },
    {
      id: 'ascii2d',
      name: 'ASCII2D (Màu & Đặc trưng)',
      badge: 'Twitter · Pixiv · 18+',
      nsfwCapable: true,
      description: 'Rất hiệu quả với ảnh cắt xén, fanart Twitter/X và Pixiv (kể cả NSFW)',
      url: enc ? `https://ascii2d.net/search/url/${enc}` : 'https://ascii2d.net/',
    },
    {
      id: 'yandex',
      name: 'Yandex Images',
      badge: 'Tổng quát · Ảnh thật · 18+',
      nsfwCapable: true,
      description: 'Tìm ảnh chụp thật, cosplay, khuôn mặt & NSFW ít bị kiểm duyệt nhất',
      url: enc ? `https://yandex.com/images/search?rpt=imageview&url=${enc}` : 'https://yandex.com/images/',
    },
    {
      id: 'google_lens',
      name: 'Google Lens',
      badge: 'Web · Ảnh chụp',
      nsfwCapable: false,
      description: 'Tìm kiếm đa năng trên web, sản phẩm, nhân vật, tác phẩm phổ thông',
      url: enc ? `https://lens.google.com/uploadbyurl?url=${enc}` : 'https://lens.google.com/',
    },
    {
      id: 'iqdb_web',
      name: 'IQDB Web (2D)',
      badge: 'Multi-Booru · 18+',
      nsfwCapable: true,
      description: 'Mở trực tiếp trên trang IQDB (Danbooru, Yande.re, Gelbooru, Sankaku)',
      url: enc ? `https://iqdb.org/?url=${enc}` : 'https://iqdb.org/',
    },
    ...(nsfw
      ? [
          {
            id: 'iqdb_3d',
            name: '3D IQDB',
            badge: 'Cosplay · 3D · 18+',
            nsfwCapable: true,
            description: 'Chuyên tìm ảnh cosplay, idol và ảnh chụp 3D (hỗ trợ 18+)',
            url: enc ? `https://3d.iqdb.org/?url=${enc}` : 'https://3d.iqdb.org/',
          },
        ]
      : []),
    {
      id: 'bing',
      name: 'Bing Visual Search',
      badge: 'Web · Tương tự',
      nsfwCapable: false,
      description: 'Tìm biến thể kích thước cao và nguồn ảnh web',
      url: enc
        ? `https://www.bing.com/images/search?view=detailv2&iss=sbi&form=SBIVSP&sbisrc=UrlPaste&q=imgurl:${enc}`
        : 'https://www.bing.com/visualsearch',
    },
    {
      id: 'tineye',
      name: 'TinEye',
      badge: 'Ảnh gốc lâu đời',
      nsfwCapable: true,
      description: 'Lần theo bản đăng đầu tiên trên internet (ít bị chặn NSFW)',
      url: enc ? `https://tineye.com/search?url=${enc}` : 'https://tineye.com/',
    },
    {
      id: 'imgops',
      name: 'ImgOps',
      badge: 'Meta Hub',
      nsfwCapable: true,
      description: 'Trạm trung chuyển mở nhanh hàng chục công cụ phân tích ảnh',
      url: enc ? `https://imgops.com/${publicUrl.replace(/^https?:\/\//i, '')}` : 'https://imgops.com/',
    },
  ];

  const hashes = [];
  if (sha1 && nsfw) {
    hashes.push(
      {
        id: 'ehentai',
        name: 'E-Hentai (SHA-1)',
        badge: 'Doujinshi · H-Manga · 18+',
        hashType: 'SHA-1',
        url: `https://e-hentai.org/?f_shash=${sha1}&fs_similar=1&fs_covers=1&fs_exp=1`,
      },
      {
        id: 'exhentai',
        name: 'ExHentai (SHA-1)',
        badge: 'Archive · 18+',
        hashType: 'SHA-1',
        url: `https://exhentai.org/?f_shash=${sha1}&fs_similar=1&fs_covers=1&fs_exp=1`,
      }
    );
  }
  if (md5) {
    hashes.push(
      { id: 'danbooru_md5', name: 'Danbooru (MD5)', badge: 'Anime · Art', hashType: 'MD5', url: `https://danbooru.donmai.us/posts?tags=md5:${md5}` },
      { id: 'yandere_md5', name: 'Yande.re (MD5)', badge: 'High-Res · Artbook', hashType: 'MD5', url: `https://yande.re/post?tags=md5:${md5}` },
      { id: 'konachan_md5', name: 'Konachan (MD5)', badge: 'Wallpaper', hashType: 'MD5', url: `https://konachan.com/post?tags=md5:${md5}` },
      { id: 'safebooru_md5', name: 'Safebooru (MD5)', badge: 'SFW Booru', hashType: 'MD5', url: `https://safebooru.org/index.php?page=post&s=list&tags=md5:${md5}` }
    );
    if (nsfw) {
      hashes.push(
        { id: 'gelbooru_md5', name: 'Gelbooru (MD5)', badge: 'Kho lớn · 18+', hashType: 'MD5', url: `https://gelbooru.com/index.php?page=post&s=list&tags=md5:${md5}` },
        { id: 'rule34_md5', name: 'Rule34 (MD5)', badge: 'NSFW · 18+', hashType: 'MD5', url: `https://rule34.xxx/index.php?page=post&s=list&tags=md5:${md5}` },
        { id: 'e621_md5', name: 'e621 (MD5)', badge: 'Furry · Art · 18+', hashType: 'MD5', url: `https://e621.net/posts?tags=md5:${md5}` },
        { id: 'sankaku_md5', name: 'Sankaku Channel (MD5)', badge: '2D & 3D · 18+', hashType: 'MD5', url: `https://chan.sankakucomplex.com/?tags=md5:${md5}` }
      );
    }
  }

  renderLaunchpad({ visual, hashes, hasPublicUrl: Boolean(publicUrl), publicUrl });
}

async function createTempPublicLink() {
  els.btnCreateTempLink.disabled = true;
  els.btnCreateTempLink.innerHTML = '<span class="spinner"></span> Đang tạo link...';
  try {
    const exported = workbench.exportDataUrl();
    const res = await fetch('/api/temp-upload', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        imageBase64: exported.dataUrl,
        mimeType: exported.mimeType,
        filename: state.filename || 'image.jpg',
        includeNsfw: includeNsfw(),
      }),
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      throw new Error(data.error || 'Không tạo được link tạm.');
    }
    state.tempPublicUrl = data.tempUrl;
    renderLaunchpad(data.externalLinks);
    showToast(`Đã tạo link tạm (tự xóa sau ${data.expiresIn}). Các nút mở nhanh đã sẵn sàng!`);
  } catch (err) {
    showToast(err.message || 'Không thể tải lên link tạm.', true);
  } finally {
    els.btnCreateTempLink.disabled = false;
    els.btnCreateTempLink.textContent = 'Tạo link tạm (1 giờ)';
  }
}

// ============================================================================
// Local History (Respects Incognito Mode)
// ============================================================================

function saveToHistory(searchResponse) {
  if (state.incognito) return;
  const thumb = workbench.exportThumbnailDataUrl(96);
  const top = searchResponse.results?.[0];
  const hasNsfw = (searchResponse.results || []).some((r) => r.isNsfw);

  const entry = {
    id: Date.now(),
    filename: state.filename || 'image',
    sourceUrl: state.sourceUrl || null,
    thumb,
    md5: searchResponse.inspection?.hashes?.md5 || null,
    topTitle: top ? `${top.siteName} (${Math.round(top.similarity)}%)` : `${searchResponse.results?.length || 0} kết quả`,
    topUrl: top?.sourceUrl || top?.url || null,
    hasNsfw,
    at: new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }),
  };

  state.history = [entry, ...state.history.filter((h) => h.md5 !== entry.md5 || !entry.md5)].slice(0, 12);
  try {
    localStorage.setItem(STORAGE_KEYS.history, JSON.stringify(state.history));
  } catch {
    // ignore storage quota
  }
  renderHistory();
}

function renderHistory() {
  if (!state.history.length) {
    els.historySection.classList.add('hidden');
    return;
  }
  els.historySection.classList.remove('hidden');
  els.historyStrip.innerHTML = state.history
    .map((h) => {
      const blurClass = h.hasNsfw && state.nsfwMode !== 'show' ? 'blurred' : '';
      return `
        <button type="button" class="history-item" data-history-id="${h.id}" title="${escapeHtml(h.filename)}">
          ${h.thumb ? `<img class="history-thumb ${blurClass}" src="${h.thumb}" alt="" />` : ''}
          <div class="history-info">
            <div class="history-name">${escapeHtml(h.filename)}</div>
            <div class="history-meta">${escapeHtml(h.topTitle)} · ${escapeHtml(h.at)}</div>
          </div>
        </button>`;
    })
    .join('');
}

// ============================================================================
// Event Listeners
// ============================================================================

// Drag & Drop + File Picker (real <input type="file"> covers #dropzone directly)
els.fileInput.addEventListener('change', (e) => {
  const file = e.target.files?.[0];
  if (file) handleLocalFile(file, true);
  e.target.value = '';
});

['dragenter', 'dragover'].forEach((ev) => {
  els.dropzone.addEventListener(ev, (e) => {
    e.preventDefault();
    els.dropzone.classList.add('dragover');
  });
});

['dragleave', 'drop'].forEach((ev) => {
  els.dropzone.addEventListener(ev, (e) => {
    e.preventDefault();
    els.dropzone.classList.remove('dragover');
  });
});

els.dropzone.addEventListener('drop', (e) => {
  const file = e.dataTransfer?.files?.[0];
  if (file) {
    handleLocalFile(file, true);
  } else {
    const uri = e.dataTransfer?.getData('text/uri-list') || e.dataTransfer?.getData('text/plain');
    if (uri && /^https?:\/\//i.test(uri.trim())) {
      handleRemoteUrl(uri.trim(), true);
    }
  }
});

// Global Ctrl+V clipboard image paste
window.addEventListener('paste', (e) => {
  if (document.activeElement?.tagName === 'INPUT' || document.activeElement?.tagName === 'TEXTAREA') {
    return;
  }
  const items = e.clipboardData?.items || [];
  for (const item of items) {
    if (item.type.startsWith('image/')) {
      const file = item.getAsFile();
      if (file) {
        e.preventDefault();
        handleLocalFile(file, true);
        return;
      }
    }
  }
});

// URL Form & Sample button
els.urlForm.addEventListener('submit', (e) => {
  e.preventDefault();
  handleRemoteUrl(els.urlInput.value, true);
});

els.btnTrySample.addEventListener('click', async () => {
  els.btnTrySample.disabled = true;
  els.btnTrySample.textContent = 'Đang lấy mẫu...';
  try {
    const res = await fetch('/api/sample');
    const data = await res.json();
    if (!data.ok || !data.url) throw new Error(data.error || 'Không lấy được ảnh mẫu.');
    els.urlInput.value = data.url;
    await handleRemoteUrl(data.url, true);
  } catch (err) {
    showToast(err.message || 'Không tải được ảnh mẫu.', true);
  } finally {
    els.btnTrySample.disabled = false;
    els.btnTrySample.textContent = 'Thử ảnh mẫu';
  }
});

// Workbench Controls
els.btnCropToggle.addEventListener('click', () => {
  const next = !workbench.cropMode;
  workbench.setCropMode(next);
  els.btnCropToggle.classList.toggle('active', next);
  els.cropIndicator.classList.toggle('hidden', !next);
  if (next) showToast('Kéo chuột trên ảnh để chọn vùng cần cắt.');
});

els.btnFlip.addEventListener('click', () => workbench.flipHorizontal());
els.btnRotate.addEventListener('click', () => workbench.rotate90());
els.btnResetEdit.addEventListener('click', () => workbench.reset());

els.btnBlurPreview.addEventListener('click', () => {
  state.previewBlurred = !state.previewBlurred;
  els.canvasFrame.classList.toggle('is-blurred', state.previewBlurred);
  els.btnBlurPreview.classList.toggle('active', state.previewBlurred);
  els.btnBlurPreview.textContent = state.previewBlurred ? 'Hiện ảnh' : 'Che ảnh';
});

els.btnChangeImage.addEventListener('click', () => resetToInputStage());
els.btnSearchNow.addEventListener('click', () => runSearch());

els.btnDownloadEdited.addEventListener('click', () => {
  const { dataUrl } = workbench.exportDataUrl();
  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = `edited-${state.filename || 'image.jpg'}`;
  a.click();
});

// Engine chip styling sync
els.engineSelector.addEventListener('change', (e) => {
  if (e.target.matches('input[type="checkbox"]')) {
    e.target.closest('.engine-chip').classList.toggle('checked', e.target.checked);
  }
});

// Copy buttons (hashes & AI prompt)
document.addEventListener('click', async (e) => {
  const copyTarget = e.target.closest('[data-copy-target]');
  if (copyTarget) {
    const el = $(copyTarget.dataset.copyTarget);
    if (el && el.textContent) {
      await navigator.clipboard.writeText(el.textContent.trim()).catch(() => {});
      showToast('Đã sao chép mã hash!');
    }
    return;
  }

  const copyUrl = e.target.closest('[data-copy-url]');
  if (copyUrl) {
    await navigator.clipboard.writeText(copyUrl.dataset.copyUrl).catch(() => {});
    showToast('Đã sao chép đường dẫn nguồn!');
    return;
  }

  const unblurBtn = e.target.closest('[data-unblur-thumb]');
  if (unblurBtn) {
    unblurBtn.closest('.result-thumb-wrap').classList.remove('nsfw-blurred');
    return;
  }

  const videoBtn = e.target.closest('[data-video-url]');
  if (videoBtn) {
    els.videoTitle.textContent = videoBtn.dataset.videoTitle || 'Xem trước cảnh Anime';
    els.videoCaption.textContent = videoBtn.dataset.videoCap || '';
    els.videoPlayer.src = videoBtn.dataset.videoUrl;
    els.videoModal.classList.remove('hidden');
    return;
  }

  const histItem = e.target.closest('[data-history-id]');
  if (histItem) {
    const id = Number(histItem.dataset.historyId);
    const entry = state.history.find((h) => h.id === id);
    if (entry?.sourceUrl) {
      els.urlInput.value = entry.sourceUrl;
      handleRemoteUrl(entry.sourceUrl, true);
    } else if (entry?.topUrl) {
      window.open(entry.topUrl, '_blank', 'noopener,noreferrer');
    } else {
      showToast('Ảnh tải từ máy không lưu file gốc trong lịch sử.');
    }
  }
});

els.btnCopyAi.addEventListener('click', async () => {
  await navigator.clipboard.writeText(els.aiPromptPre.textContent || '').catch(() => {});
  showToast('Đã sao chép thông số AI Prompt!');
});

// Filter & Sort
document.querySelectorAll('.filter-tab').forEach((tab) => {
  tab.addEventListener('click', () => {
    state.activeFilter = tab.dataset.filter;
    document.querySelectorAll('.filter-tab').forEach((t) => t.classList.toggle('active', t === tab));
    renderResults();
  });
});

els.sortSelect.addEventListener('change', (e) => {
  state.sortBy = e.target.value;
  renderResults();
});

// Launchpad actions
els.btnCreateTempLink.addEventListener('click', () => createTempPublicLink());

els.btnOpenTopEngines.addEventListener('click', () => {
  const visual = state.externalLinks?.visual || [];
  const targets = visual.filter((v) => ['saucenao', 'ascii2d', 'yandex'].includes(v.id));
  for (const t of targets) {
    window.open(t.url, '_blank', 'noopener,noreferrer');
  }
});

// Header Controls
document.querySelectorAll('.nsfw-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    state.nsfwMode = btn.dataset.nsfwMode;
    applyNsfwMode();
    const msgs = {
      sfw: 'Đã bật chế độ SFW: chỉ hiển thị nội dung an toàn.',
      blur: 'Chế độ 18+ Mờ: bao gồm NSFW nhưng tự làm mờ ảnh xem trước.',
      show: 'Chế độ 18+ Hiện: hiển thị rõ toàn bộ kết quả kể cả NSFW.',
    };
    showToast(msgs[state.nsfwMode]);
  });
});

els.btnIncognito.addEventListener('click', () => {
  state.incognito = !state.incognito;
  applyIncognito();
  showToast(state.incognito ? 'Đã bật chế độ ẩn danh (không lưu lịch sử).' : 'Đã tắt chế độ ẩn danh.');
});

els.btnTheme.addEventListener('click', () => {
  state.theme = state.theme === 'dark' ? 'light' : 'dark';
  applyTheme();
});

els.btnClearHistory.addEventListener('click', () => {
  state.history = [];
  localStorage.removeItem(STORAGE_KEYS.history);
  renderHistory();
  showToast('Đã xóa toàn bộ lịch sử tìm kiếm.');
});

// Settings Modal
function openSettings() {
  els.inputSaucenaoKey.value = state.apiKeys.saucenaoKey || '';
  els.inputGelbooruUser.value = state.apiKeys.gelbooruUserId || '';
  els.inputGelbooruKey.value = state.apiKeys.gelbooruKey || '';
  els.inputRule34User.value = state.apiKeys.rule34UserId || '';
  els.inputRule34Key.value = state.apiKeys.rule34Key || '';
  els.settingsModal.classList.remove('hidden');
}

function closeSettings() {
  els.settingsModal.classList.add('hidden');
}

els.btnSettings.addEventListener('click', openSettings);
els.btnCloseSettings.addEventListener('click', closeSettings);
els.settingsModal.addEventListener('click', (e) => {
  if (e.target === els.settingsModal) closeSettings();
});

els.settingsForm.addEventListener('submit', (e) => {
  e.preventDefault();
  state.apiKeys = {
    saucenaoKey: els.inputSaucenaoKey.value.trim(),
    gelbooruUserId: els.inputGelbooruUser.value.trim(),
    gelbooruKey: els.inputGelbooruKey.value.trim(),
    rule34UserId: els.inputRule34User.value.trim(),
    rule34Key: els.inputRule34Key.value.trim(),
  };
  localStorage.setItem(STORAGE_KEYS.apiKeys, JSON.stringify(state.apiKeys));
  closeSettings();
  showToast('Đã lưu API Key cục bộ trên trình duyệt.');
});

els.btnClearKeys.addEventListener('click', () => {
  state.apiKeys = { saucenaoKey: '', gelbooruUserId: '', gelbooruKey: '', rule34UserId: '', rule34Key: '' };
  localStorage.removeItem(STORAGE_KEYS.apiKeys);
  openSettings();
  showToast('Đã xóa toàn bộ API Key.');
});

// Video Modal
function closeVideoModal() {
  els.videoPlayer.pause();
  els.videoPlayer.removeAttribute('src');
  els.videoModal.classList.add('hidden');
}

els.btnCloseVideo.addEventListener('click', closeVideoModal);
els.videoModal.addEventListener('click', (e) => {
  if (e.target === els.videoModal) closeVideoModal();
});

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    closeSettings();
    closeVideoModal();
  }
});

// Boot
applyTheme();
applyNsfwMode();
applyIncognito();
renderHistory();
