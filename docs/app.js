import { ImageWorkbench } from './cropper.js';

const STORAGE = {
  theme: 'sl_pages_theme',
  nsfwMode: 'sl_pages_nsfw',
  incognito: 'sl_pages_incog',
  settings: 'sl_pages_settings',
  history: 'sl_pages_hist',
};

// Official trace.moe threshold: matches below 87% are usually false positives
const TRACEMOE_HIGH_CONFIDENCE = 87;

function loadJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

const state = {
  theme: localStorage.getItem(STORAGE.theme) || 'dark',
  nsfwMode: localStorage.getItem(STORAGE.nsfwMode) || 'blur', // 'sfw' | 'blur' | 'show'
  incognito: localStorage.getItem(STORAGE.incognito) === '1',
  settings: { backendUrl: '', saucenaoKey: '', ...loadJson(STORAGE.settings, {}) },
  history: Array.isArray(loadJson(STORAGE.history, [])) ? loadJson(STORAGE.history, []) : [],

  // Active image
  mode: null, // 'file' | 'url'
  file: null,
  optimizedFile: null, // pre-built <=1600px JPEG File for synchronous, popup-safe mobile POST
  bingBase64: null, // pre-built <=1000px JPEG base64 for Bing imageBin POST
  filename: null,
  mimeType: null,
  sizeBytes: null,
  sourceUrl: null,
  md5: null,
  sha1: null,
  previewBlurred: false,

  // Results
  engineReports: [],
  results: [],
  showLowConfidence: false,
  activeFilter: 'all',
};

const $ = (id) => document.getElementById(id);

const els = {
  inputStage: $('input-stage'),
  dropzone: $('dropzone'),
  fileInput: $('file-input'),
  urlForm: $('url-form'),
  urlInput: $('url-input'),

  workbench: $('workbench'),
  canvasFrame: $('canvas-frame'),
  previewCanvas: $('preview-canvas'),
  remotePreview: $('remote-preview'),
  cropIndicator: $('crop-indicator'),
  workbenchTools: $('workbench-tools'),
  btnCropToggle: $('btn-crop-toggle'),
  btnFlip: $('btn-flip'),
  btnRotate: $('btn-rotate'),
  btnBlurPreview: $('btn-blur-preview'),
  btnResetEdit: $('btn-reset-edit'),
  btnDownloadEdited: $('btn-download-edited'),
  btnChangeImage: $('btn-change-image'),

  fileName: $('file-name'),
  fileSpecs: $('file-specs'),
  hashStrip: $('hash-strip'),
  hashMd5: $('hash-md5'),
  hashSha1: $('hash-sha1'),

  btnPostIqdb3d: $('btn-post-iqdb3d'),
  btnPostEhentai: $('btn-post-ehentai'),
  btnScanLive: $('btn-scan-live'),

  directPostForm: $('direct-post-form'),
  directPostFile: $('direct-post-file'),
  directPostFields: $('direct-post-fields'),
  bingPostForm: $('bing-post-form'),
  bingImageBin: $('bing-image-bin'),

  aiBanner: $('ai-banner'),
  aiBannerTitle: $('ai-banner-title'),
  aiParams: $('ai-params'),
  aiPromptPre: $('ai-prompt-pre'),
  btnCopyAi: $('btn-copy-ai'),

  resultsSection: $('results-section'),
  resultsToolbar: $('results-toolbar'),
  engineStatusBar: $('engine-status-bar'),
  resultsList: $('results-list'),
  countAll: $('count-all'),
  btnToggleLow: $('btn-toggle-low'),

  launchpadDesc: $('launchpad-desc'),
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
  btnClearSettings: $('btn-clear-settings'),
  inputBackendUrl: $('input-backend-url'),
  inputSaucenaoKey: $('input-saucenao-key'),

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
  toastTimer = setTimeout(() => els.toast.classList.remove('visible'), 3200);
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
  if (!bytes) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1048576).toFixed(2)} MB`;
}

function formatTime(seconds) {
  if (typeof seconds !== 'number' || Number.isNaN(seconds)) return '';
  const total = Math.max(0, Math.floor(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return h > 0 ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

function includeNsfw() {
  return state.nsfwMode !== 'sfw';
}

// ============================================================================
// Pure-JS Binary MD5 (RFC 1321) + WebCrypto SHA-1 + PNG AI Prompt Extractor
// ============================================================================

function computeMD5(bytes) {
  const len = bytes.length;
  const bitLen = len * 8;
  const paddedLen = (((len + 8) >> 6) + 1) << 6;
  const buf = new Uint8Array(paddedLen);
  buf.set(bytes);
  buf[len] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(paddedLen - 8, bitLen >>> 0, true);
  view.setUint32(paddedLen - 4, Math.floor(bitLen / 0x100000000) >>> 0, true);

  const K = new Uint32Array(64);
  for (let i = 0; i < 64; i++) K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) >>> 0;
  const S = [
    7,12,17,22,7,12,17,22,7,12,17,22,7,12,17,22,
    5,9,14,20,5,9,14,20,5,9,14,20,5,9,14,20,
    4,11,16,23,4,11,16,23,4,11,16,23,4,11,16,23,
    6,10,15,21,6,10,15,21,6,10,15,21,6,10,15,21,
  ];

  let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
  const M = new Uint32Array(16);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) M[i] = view.getUint32(offset + i * 4, true);
    let A = a0, B = b0, C = c0, D = d0;
    for (let i = 0; i < 64; i++) {
      let F, g;
      if (i < 16) { F = (B & C) | (~B & D); g = i; }
      else if (i < 32) { F = (D & B) | (~D & C); g = (5 * i + 1) & 15; }
      else if (i < 48) { F = B ^ C ^ D; g = (3 * i + 5) & 15; }
      else { F = C ^ (B | ~D); g = (7 * i) & 15; }
      const sum = (A + F + K[i] + M[g]) >>> 0;
      A = D; D = C; C = B;
      const s = S[i];
      B = (B + ((sum << s) | (sum >>> (32 - s)))) >>> 0;
    }
    a0 = (a0 + A) >>> 0;
    b0 = (b0 + B) >>> 0;
    c0 = (c0 + C) >>> 0;
    d0 = (d0 + D) >>> 0;
  }

  const out = new Uint8Array(16);
  const ov = new DataView(out.buffer);
  ov.setUint32(0, a0, true); ov.setUint32(4, b0, true);
  ov.setUint32(8, c0, true); ov.setUint32(12, d0, true);
  return Array.from(out, (b) => b.toString(16).padStart(2, '0')).join('');
}

async function computeSHA1(bytes) {
  if (!crypto?.subtle) return null;
  const digest = await crypto.subtle.digest('SHA-1', bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

async function inflateBytes(bytes) {
  if (typeof DecompressionStream === 'undefined') return null;
  try {
    const ds = new DecompressionStream('deflate');
    const w = ds.writable.getWriter();
    w.write(bytes);
    w.close();
    const out = await new Response(ds.readable).arrayBuffer();
    return new TextDecoder('utf-8').decode(out);
  } catch {
    return null;
  }
}

async function extractPngAiInfo(bytes) {
  const chunks = {};
  if (bytes.length < 24 || bytes[0] !== 0x89 || bytes[1] !== 0x50 || bytes[2] !== 0x4e || bytes[3] !== 0x47) {
    return { detected: false };
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const latin = new TextDecoder('latin1');
  const utf8 = new TextDecoder('utf-8');
  let offset = 8;

  while (offset + 8 <= bytes.length) {
    const len = view.getUint32(offset, false);
    const type = latin.decode(bytes.subarray(offset + 4, offset + 8));
    const start = offset + 8;
    const end = start + len;
    if (end > bytes.length) break;

    if (type === 'tEXt') {
      const slice = bytes.subarray(start, end);
      const sep = slice.indexOf(0);
      if (sep > 0) chunks[latin.decode(slice.subarray(0, sep))] = utf8.decode(slice.subarray(sep + 1)).slice(0, 6000);
    } else if (type === 'zTXt') {
      const slice = bytes.subarray(start, end);
      const sep = slice.indexOf(0);
      if (sep > 0 && slice[sep + 1] === 0) {
        const txt = await inflateBytes(slice.subarray(sep + 2));
        if (txt) chunks[latin.decode(slice.subarray(0, sep))] = txt.slice(0, 6000);
      }
    } else if (type === 'iTXt') {
      const slice = bytes.subarray(start, end);
      const sep = slice.indexOf(0);
      if (sep > 0 && sep + 3 < slice.length) {
        const key = latin.decode(slice.subarray(0, sep));
        const comp = slice[sep + 1];
        const lEnd = slice.indexOf(0, sep + 3);
        if (lEnd !== -1) {
          const tEnd = slice.indexOf(0, lEnd + 1);
          if (tEnd !== -1) {
            const payload = slice.subarray(tEnd + 1);
            const txt = comp === 1 ? await inflateBytes(payload) : utf8.decode(payload);
            if (txt) chunks[key] = txt.slice(0, 6000);
          }
        }
      }
    } else if (type === 'IEND') {
      break;
    }
    offset = end + 4;
  }

  const info = { detected: false, generator: null, prompt: null, negative: null, pills: [] };
  if (chunks.parameters && (chunks.parameters.includes('Steps:') || chunks.parameters.includes('Negative prompt:'))) {
    const p = chunks.parameters;
    info.detected = true;
    info.generator = 'Stable Diffusion (WebUI / A1111)';
    const nIdx = p.indexOf('Negative prompt:');
    const sIdx = p.indexOf('Steps:');
    if (nIdx !== -1) {
      info.prompt = p.slice(0, nIdx).trim();
      info.negative = (sIdx > nIdx ? p.slice(nIdx + 16, sIdx) : p.slice(nIdx + 16)).trim();
    } else if (sIdx !== -1) {
      info.prompt = p.slice(0, sIdx).trim();
    }
    const tail = sIdx !== -1 ? p.slice(sIdx) : p;
    for (const [label, re] of [
      ['Model', /Model:\s*([^,\n]+)/],
      ['Sampler', /Sampler:\s*([^,\n]+)/],
      ['Steps', /Steps:\s*([^,\n]+)/],
      ['CFG', /CFG scale:\s*([^,\n]+)/],
      ['Seed', /Seed:\s*([^,\n]+)/],
    ]) {
      const m = tail.match(re);
      if (m) info.pills.push(`${label}: ${m[1].trim()}`);
    }
    return info;
  }

  if (chunks.Software === 'NovelAI' || (chunks.Source && chunks.Source.includes('NovelAI'))) {
    info.detected = true;
    info.generator = `NovelAI${chunks.Source ? ` (${chunks.Source})` : ''}`;
    info.prompt = chunks.Description || null;
    if (chunks.Comment) {
      try {
        const c = JSON.parse(chunks.Comment);
        info.prompt = info.prompt || c.prompt || null;
        info.negative = c.uc || null;
        if (c.sampler) info.pills.push(`Sampler: ${c.sampler}`);
        if (c.steps) info.pills.push(`Steps: ${c.steps}`);
        if (c.scale) info.pills.push(`CFG: ${c.scale}`);
        if (c.seed) info.pills.push(`Seed: ${c.seed}`);
      } catch {}
    }
    return info;
  }

  if (chunks.prompt && chunks.prompt.trim().startsWith('{')) {
    info.detected = true;
    info.generator = 'ComfyUI';
    try {
      const parsed = JSON.parse(chunks.prompt);
      const texts = [];
      for (const node of Object.values(parsed)) {
        if (typeof node?.inputs?.text === 'string' && node.inputs.text.trim()) texts.push(node.inputs.text.trim());
        if (typeof node?.inputs?.ckpt_name === 'string' && !info.pills.some((x) => x.startsWith('Model:'))) {
          info.pills.push(`Model: ${node.inputs.ckpt_name}`);
        }
      }
      info.prompt = texts[0] || chunks.prompt.slice(0, 1200);
      info.negative = texts[1] || null;
    } catch {
      info.prompt = chunks.prompt.slice(0, 1200);
    }
  }
  return info;
}

// ============================================================================
// Canvas Workbench & Pre-Built Synchronous Upload Assets (Popup-Safe on Mobile!)
// ============================================================================

function renderScaledCanvas(srcCanvas, maxDim) {
  const sw = srcCanvas.width;
  const sh = srcCanvas.height;
  const scale = Math.min(1, maxDim / Math.max(sw, sh));
  const dw = Math.max(1, Math.round(sw * scale));
  const dh = Math.max(1, Math.round(sh * scale));
  const c = document.createElement('canvas');
  c.width = dw;
  c.height = dh;
  const cctx = c.getContext('2d');
  cctx.fillStyle = '#ffffff';
  cctx.fillRect(0, 0, dw, dh);
  cctx.drawImage(srcCanvas, 0, 0, dw, dh);
  return c;
}

async function rebuildOptimizedUploads() {
  if (state.mode !== 'file' || !workbench.workingCanvas.width) {
    state.optimizedFile = null;
    state.bingBase64 = null;
    return;
  }

  const baseName = (state.filename || 'image').replace(/\.[^.]+$/, '') + '.jpg';

  // 1. Pre-build <=1600px JPEG File for fast, reliable upload to Yandex/Google Lens/SauceNAO/IQDB/E-Hentai
  const needsResize =
    workbench.isEdited ||
    !state.file ||
    state.file.size > 3.5 * 1024 * 1024 ||
    Math.max(workbench.workingCanvas.width, workbench.workingCanvas.height) > 1600;

  if (!needsResize && state.file) {
    state.optimizedFile = state.file;
  } else {
    const scaled = renderScaledCanvas(workbench.workingCanvas, 1600);
    const blob = await new Promise((resolve) => scaled.toBlob((b) => resolve(b), 'image/jpeg', 0.91));
    state.optimizedFile = new File([blob], baseName, { type: 'image/jpeg' });
  }

  // 2. Pre-build <=960px JPEG base64 string for Bing Visual Search imageBin POST
  const bingCanvas = renderScaledCanvas(workbench.workingCanvas, 960);
  const bingDataUrl = bingCanvas.toDataURL('image/jpeg', 0.85);
  state.bingBase64 = bingDataUrl.replace(/^data:image\/jpeg;base64,/, '');
}

const workbench = new ImageWorkbench(els.previewCanvas, els.canvasFrame, (editState) => {
  els.btnResetEdit.classList.toggle('hidden', !editState.isEdited);
  els.btnDownloadEdited.classList.toggle('hidden', !editState.isEdited);
  els.btnCropToggle.classList.toggle('active', workbench.cropMode);
  els.cropIndicator.classList.toggle('hidden', !workbench.cropMode);
  if (state.mode === 'file') {
    updateSpecs(editState.width, editState.height, editState.isEdited);
    rebuildOptimizedUploads();
  }
});

function updateSpecs(w, h, edited = false) {
  const parts = [];
  if (w && h) parts.push(`${w} × ${h}px`);
  if (state.sizeBytes && !edited) parts.push(formatBytes(state.sizeBytes));
  if (edited) parts.push('Đã chỉnh sửa (gửi bản đã cắt)');
  els.fileSpecs.textContent = parts.join(' · ');
}

// ============================================================================
// 1-Tap Direct Visual Search POST (100% Synchronous — Works on Android Chrome!)
// ============================================================================

const ENGINE_LABELS = {
  yandex: 'Yandex (Trang chứa ảnh gốc)',
  yandex_similar: 'Yandex (Ảnh tương tự)',
  bing: 'Bing Visual Search',
  saucenao: 'SauceNAO',
  iqdb: 'IQDB 2D',
  iqdb3d: '3D IQDB',
  ehentai: 'E-Hentai Visual',
};

function submitDirectVisualSearch(target) {
  const nsfw = includeNsfw();

  // Remote URL mode -> instant GET deep link
  if (state.mode === 'url' && state.sourceUrl) {
    const enc = encodeURIComponent(state.sourceUrl);
    const urlMap = {
      yandex: `https://yandex.com/images/search?rpt=imageview&cbir_page=sites&url=${enc}`,
      yandex_similar: `https://yandex.com/images/search?rpt=imageview&cbir_page=similar&url=${enc}`,
      google_lens: `https://lens.google.com/uploadbyurl?url=${enc}`,
      bing: `https://www.bing.com/images/search?view=detailv2&iss=sbi&form=SBIVSP&sbisrc=UrlPaste&q=imgurl:${enc}`,
      saucenao: `https://saucenao.com/search.php?db=999&hide=${nsfw ? '0' : '3'}&url=${enc}`,
      iqdb: `https://iqdb.org/?url=${enc}`,
      iqdb3d: `https://3d.iqdb.org/?url=${enc}`,
      ehentai: 'https://e-hentai.org/',
    };
    window.open(urlMap[target] || 'https://yandex.com/images/', '_blank', 'noopener,noreferrer');
    return;
  }

  // Google Lens blocks cross-site POST (HTTP 403), so open cleanly instead of failing
  if (target === 'google_lens') {
    window.open('https://lens.google.com/', '_blank', 'noopener,noreferrer');
    return;
  }

  // Local file mode -> synchronous direct form POST straight to results!
  if (target === 'bing') {
    if (!state.bingBase64) {
      window.open('https://www.bing.com/visualsearch', '_blank', 'noopener,noreferrer');
      return;
    }
    els.bingImageBin.value = state.bingBase64;
    els.bingPostForm.submit();
    showToast('Đang gửi ảnh trực tiếp sang Bing Visual Search...');
    return;
  }

  const uploadFile = state.optimizedFile || state.file;
  if (!uploadFile || typeof DataTransfer === 'undefined') {
    showToast('Vui lòng chọn ảnh trước.');
    return;
  }

  const form = els.directPostForm;
  const fileEl = els.directPostFile;
  const fields = els.directPostFields;
  fields.innerHTML = '';

  if (target === 'yandex') {
    form.action = 'https://yandex.com/images/touch/search?rpt=imageview&cbir_page=sites';
    fileEl.name = 'upfile';
  } else if (target === 'yandex_similar') {
    form.action = 'https://yandex.com/images/touch/search?rpt=imageview&cbir_page=similar';
    fileEl.name = 'upfile';
  } else if (target === 'saucenao') {
    form.action = 'https://saucenao.com/search.php';
    fileEl.name = 'file';
    fields.innerHTML = `
      <input type="hidden" name="frame" value="1" />
      <input type="hidden" name="db" value="999" />
      <input type="hidden" name="database" value="999" />
      <input type="hidden" name="hide" value="${nsfw ? '0' : '3'}" />
    `;
  } else if (target === 'iqdb') {
    form.action = 'https://iqdb.org/';
    fileEl.name = 'file';
    fields.innerHTML = '<input type="hidden" name="MAX_FILE_SIZE" value="8388608" />';
  } else if (target === 'iqdb3d') {
    form.action = 'https://3d.iqdb.org/';
    fileEl.name = 'file';
    fields.innerHTML = '<input type="hidden" name="MAX_FILE_SIZE" value="8388608" />';
  } else if (target === 'ehentai') {
    form.action = 'https://upld.e-hentai.org/image_lookup.php';
    fileEl.name = 'sfile';
    fields.innerHTML = `
      <input type="hidden" name="f_sfile" value="File Search" />
      <input type="hidden" name="fs_similar" value="on" />
      <input type="hidden" name="fs_covers" value="on" />
      <input type="hidden" name="fs_exp" value="on" />
    `;
  } else {
    return;
  }

  const dt = new DataTransfer();
  dt.items.add(uploadFile);
  fileEl.files = dt.files;
  form.submit();
  showToast(`Đang gửi thẳng ảnh sang ${ENGINE_LABELS[target] || target}...`);
}

// ============================================================================
// Live Client-Side Scan (Strict High-Confidence Only: trace.moe >=87% + Danbooru MD5)
// ============================================================================

async function runLiveScan() {
  if (!state.mode) return;
  const nsfw = includeNsfw();
  state.showLowConfidence = false;
  els.resultsSection.classList.remove('hidden');

  const customBackend = (state.settings.backendUrl || '').trim().replace(/\/+$/, '');
  if (customBackend) {
    return runCustomBackendScan(customBackend, nsfw);
  }

  state.engineReports = [
    { engineId: 'tracemoe', engineName: 'trace.moe (Cảnh phim Anime/H-Anime)', status: 'loading', message: 'Đang kiểm tra ≥87%...', elapsedMs: 0 },
    ...(state.md5
      ? [{ engineId: 'danbooru', engineName: 'Danbooru Exact MD5', status: 'loading', message: 'Đang tra MD5...', elapsedMs: 0 }]
      : []),
  ];
  state.results = [];
  renderEngineStatuses();
  els.resultsToolbar.classList.add('hidden');
  els.resultsList.innerHTML = `
    <div class="empty-state" style="grid-column:1/-1">
      <div class="spinner" style="margin:0 auto 0.65rem;width:20px;height:20px;color:var(--accent)"></div>
      <strong>Đang kiểm tra nhanh cảnh Anime &amp; mã MD5 gốc...</strong>
      <p>Với ảnh chụp thật, cosplay, tranh fanart hoặc ảnh đã qua nén, hãy bấm thẳng nút <strong>Yandex Images</strong>, <strong>SauceNAO</strong>, <strong>Google Lens</strong>, <strong>IQDB</strong> hoặc <strong>E-Hentai Visual</strong> ở ngay phía trên để ra kết quả chính xác nhất.</p>
    </div>`;

  const tasks = [];

  // 1. Live trace.moe — strictly tag low-confidence (<87%) so fake matches never pollute the UI
  tasks.push((async () => {
    const t0 = Date.now();
    try {
      let res;
      if (state.mode === 'file') {
        const upload = state.optimizedFile || state.file;
        res = await fetch('https://api.trace.moe/search?anilistInfo&cutBorders', {
          method: 'POST',
          body: upload,
          headers: { 'Content-Type': upload.type || 'image/jpeg' },
        });
      } else {
        res = await fetch(`https://api.trace.moe/search?anilistInfo&cutBorders&url=${encodeURIComponent(state.sourceUrl)}`);
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const mapped = (data.result || []).slice(0, 8).map((item, idx) => {
        const ani = typeof item.anilist === 'object' ? item.anilist : {};
        const title = ani.title?.english || ani.title?.romaji || ani.title?.native || item.filename || 'Anime Match';
        const isAdult = Boolean(ani.isAdult);
        const sim = Math.round((item.similarity || 0) * 1000) / 10;
        return {
          id: `tm-${idx}`,
          engineId: 'tracemoe',
          engineName: 'trace.moe',
          siteName: isAdult ? 'AniList (18+ H-Anime)' : 'AniList',
          similarity: sim,
          lowConfidence: sim < TRACEMOE_HIGH_CONFIDENCE,
          rating: isAdult ? 'explicit' : 'safe',
          isNsfw: isAdult,
          title,
          subtitle: ani.title?.native && ani.title.native !== title ? ani.title.native : null,
          url: ani.id ? `https://anilist.co/anime/${ani.id}` : null,
          sourceUrl: ani.idMal ? `https://myanimelist.net/anime/${ani.idMal}` : null,
          thumbnail: item.image || null,
          videoUrl: item.video || null,
          episode: item.episode != null ? String(item.episode) : null,
          timestamp: item.from != null ? `${formatTime(item.from)} – ${formatTime(item.to)}` : null,
        };
      });
      const filtered = nsfw ? mapped : mapped.filter((r) => !r.isNsfw);
      const highCount = filtered.filter((r) => !r.lowConfidence).length;
      updateEngineReport({
        engineId: 'tracemoe',
        engineName: 'trace.moe (Anime/H-Anime)',
        status: highCount ? 'ok' : 'empty',
        message: highCount
          ? `${highCount} cảnh khớp chuẩn (≥87%)`
          : 'Không phải cảnh phim Anime (đã ẩn dự đoán <87%)',
        elapsedMs: Date.now() - t0,
      }, filtered);
    } catch (err) {
      updateEngineReport({
        engineId: 'tracemoe',
        engineName: 'trace.moe (Anime/H-Anime)',
        status: 'error',
        message: err.message || 'Lỗi kết nối',
        elapsedMs: Date.now() - t0,
      }, []);
    }
  })());

  // 2. Live Danbooru Exact MD5
  if (state.md5) {
    tasks.push((async () => {
      const t0 = Date.now();
      try {
        const res = await fetch(`https://danbooru.donmai.us/posts.json?tags=md5:${state.md5}`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const posts = await res.json();
        const p = Array.isArray(posts) ? posts[0] : null;
        if (!p || !p.id) {
          updateEngineReport({
            engineId: 'danbooru',
            engineName: 'Danbooru Exact MD5',
            status: 'empty',
            message: 'Không khớp MD5 (ảnh đã bị nén lại)',
            elapsedMs: Date.now() - t0,
          }, []);
          return;
        }
        const isNsfw = p.rating === 'e' || p.rating === 'q';
        const rating = p.rating === 'e' ? 'explicit' : p.rating === 'q' ? 'questionable' : p.rating === 's' ? 'sensitive' : 'safe';
        const item = {
          id: `db-${p.id}`,
          engineId: 'danbooru',
          engineName: 'Danbooru MD5',
          siteName: 'Danbooru',
          matchType: 'Exact MD5',
          similarity: 100,
          lowConfidence: false,
          rating,
          isNsfw,
          title: p.tag_string_character
            ? `${p.tag_string_character.replace(/_/g, ' ')} (${(p.tag_string_copyright || 'Original').replace(/_/g, ' ')})`
            : `Danbooru #${p.id}`,
          url: `https://danbooru.donmai.us/posts/${p.id}`,
          sourceUrl: p.source && /^https?:\/\//i.test(p.source) ? p.source : null,
          thumbnail: p.preview_file_url || p.large_file_url || null,
          width: p.image_width || null,
          height: p.image_height || null,
          artist: p.tag_string_artist ? p.tag_string_artist.replace(/_/g, ' ') : null,
          character: p.tag_string_character ? p.tag_string_character.replace(/_/g, ' ') : null,
        };
        const out = nsfw || !isNsfw ? [item] : [];
        updateEngineReport({
          engineId: 'danbooru',
          engineName: 'Danbooru Exact MD5',
          status: out.length ? 'ok' : 'empty',
          message: out.length ? 'Khớp chính xác 100%' : 'Đã ẩn kết quả 18+ (SFW)',
          elapsedMs: Date.now() - t0,
        }, out);
      } catch {
        updateEngineReport({
          engineId: 'danbooru',
          engineName: 'Danbooru Exact MD5',
          status: 'empty',
          message: 'Dùng nút Danbooru MD5 bên dưới',
          elapsedMs: Date.now() - t0,
        }, []);
      }
    })());
  }

  await Promise.all(tasks);
}

async function runCustomBackendScan(backendBase, nsfw) {
  state.engineReports = [{ engineId: 'backend', engineName: 'Backend SourceLens', status: 'loading', message: 'Đang quét đa công cụ...', elapsedMs: 0 }];
  state.results = [];
  renderEngineStatuses();
  try {
    const payload = { includeNsfw: nsfw, apiKeys: { saucenaoKey: state.settings.saucenaoKey || '' } };
    if (state.mode === 'url') {
      payload.imageUrl = state.sourceUrl;
    } else {
      const exp = workbench.exportDataUrl();
      payload.imageBase64 = exp.dataUrl;
      payload.mimeType = exp.mimeType;
      payload.filename = state.filename || 'image.jpg';
    }
    const res = await fetch(`${backendBase}/api/search`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!data.ok) throw new Error(data.error || 'Lỗi máy chủ Backend');
    state.engineReports = data.engines || [];
    state.results = (data.results || []).map((r) => ({
      ...r,
      lowConfidence: r.engineId === 'tracemoe' && (r.similarity || 0) < TRACEMOE_HIGH_CONFIDENCE,
      thumbnail: r.thumbnail && r.thumbnail.startsWith('/') ? `${backendBase}${r.thumbnail}` : r.thumbnail,
    }));
    renderEngineStatuses();
    renderResults();
  } catch (err) {
    showToast(err.message || 'Không kết nối được Backend URL.', true);
    state.engineReports = [{ engineId: 'backend', engineName: 'Backend', status: 'error', message: err.message, elapsedMs: 0 }];
    renderEngineStatuses();
    renderResults();
  }
}

function updateEngineReport(rep, newResults) {
  const idx = state.engineReports.findIndex((r) => r.engineId === rep.engineId);
  if (idx >= 0) state.engineReports[idx] = rep;
  else state.engineReports.push(rep);
  if (newResults.length) {
    state.results.push(...newResults);
    state.results.sort((a, b) => (b.similarity || 0) - (a.similarity || 0));
  }
  renderEngineStatuses();
  renderResults();
}

function renderEngineStatuses() {
  els.engineStatusBar.innerHTML = state.engineReports
    .map((rep) => {
      const t = rep.elapsedMs ? ` · ${(rep.elapsedMs / 1000).toFixed(1)}s` : '';
      return `<span class="status-chip ${escapeHtml(rep.status)}"><span class="status-dot"></span><strong>${escapeHtml(rep.engineName)}</strong><span>${escapeHtml(rep.message || '')}${t}</span></span>`;
    })
    .join('');
}

function ratingLabel(rating) {
  return { safe: 'Safe', sensitive: 'Sensitive', questionable: '18+ Ecchi', explicit: '18+ Explicit', unrated: 'Unrated' }[rating] || 'Unrated';
}

function renderResults() {
  const baseList = state.nsfwMode === 'sfw' ? state.results.filter((r) => !r.isNsfw) : [...state.results];
  const highList = baseList.filter((r) => !r.lowConfidence);
  const lowCount = baseList.length - highList.length;

  let list = state.showLowConfidence ? baseList : highList;
  els.countAll.textContent = String(list.length);

  if (state.activeFilter === 'anime') list = list.filter((r) => r.engineId === 'tracemoe');
  else if (state.activeFilter === 'nsfw') list = list.filter((r) => r.isNsfw || r.rating === 'sensitive');

  els.resultsToolbar.classList.toggle('hidden', baseList.length === 0);
  if (lowCount > 0) {
    els.btnToggleLow.classList.remove('hidden');
    els.btnToggleLow.textContent = state.showLowConfidence
      ? 'Ẩn dự đoán độ khớp thấp (<87%)'
      : `Xem thêm ${lowCount} dự đoán Anime khớp thấp (<87%)`;
  } else {
    els.btnToggleLow.classList.add('hidden');
  }

  if (!list.length) {
    const nsfwBtns = includeNsfw()
      ? `<button type="button" class="btn btn-sm" data-direct-post="iqdb">IQDB 2D (18+) ↗</button>
         <button type="button" class="btn btn-sm" data-direct-post="ehentai">E-Hentai Visual (18+) ↗</button>`
      : '';
    els.resultsList.innerHTML = `
      <div class="empty-state" style="grid-column:1/-1">
        <strong>Không có kết quả tự khớp MD5 / cảnh phim Anime (≥87%)</strong>
        <p style="max-width:580px;margin:0.4rem auto 0.9rem">
          Hầu hết ảnh tải từ mạng xã hội (Facebook, X/Twitter, Zalo, Telegram, Reddit) đã bị nén lại nên khác mã MD5 và không phải khung phim Anime.
          Hãy bấm 1 chạm bên dưới để gửi thẳng ảnh sang các bộ máy AI nhận diện hình ảnh chính xác nhất:
        </p>
        <div class="action-row" style="justify-content:center">
          <button type="button" class="btn btn-primary btn-sm" data-direct-post="yandex">Yandex — Trang chứa ảnh gốc (18+) ↗</button>
          <button type="button" class="btn btn-primary btn-sm" data-direct-post="saucenao">SauceNAO (18+ · Tranh 2D / Pixiv / Doujin) ↗</button>
          <button type="button" class="btn btn-sm" data-direct-post="bing">Bing Visual ↗</button>
          ${nsfwBtns}
        </div>
      </div>`;
    return;
  }

  els.resultsList.innerHTML = list.map((item) => {
    const shouldBlur = item.isNsfw && state.nsfwMode === 'blur';
    const sim = typeof item.similarity === 'number' ? item.similarity : 0;
    const simClass = sim >= 87 ? 'high' : sim >= 75 ? 'mid' : '';
    const simText = item.matchType === 'Exact MD5' ? '100% MD5' : `${sim.toFixed(1)}%`;

    const meta = [];
    if (item.artist) meta.push(`<div class="result-meta-line"><strong>Tác giả:</strong> ${escapeHtml(item.artist)}</div>`);
    if (item.character) meta.push(`<div class="result-meta-line"><strong>Nhân vật:</strong> ${escapeHtml(item.character)}</div>`);
    if (item.episode || item.timestamp) meta.push(`<div class="result-meta-line mono"><strong>Cảnh:</strong> ${item.episode ? `Tập ${escapeHtml(item.episode)} · ` : ''}${escapeHtml(item.timestamp || '')}</div>`);
    if (item.width && item.height) meta.push(`<div class="result-meta-line mono"><strong>Kích thước:</strong> ${item.width} × ${item.height}px</div>`);
    else if (item.subtitle) meta.push(`<div class="result-meta-line">${escapeHtml(item.subtitle)}</div>`);

    const actions = [];
    if (item.url) actions.push(`<a class="link-btn primary" href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer">Mở bài đăng ↗</a>`);
    if (item.sourceUrl) actions.push(`<a class="link-btn" href="${escapeHtml(item.sourceUrl)}" target="_blank" rel="noopener noreferrer">Nguồn gốc ↗</a>`);
    if (item.videoUrl) actions.push(`<button type="button" class="link-btn" data-video-url="${escapeHtml(item.videoUrl)}" data-video-title="${escapeHtml(item.title)}" data-video-cap="${escapeHtml((item.episode ? `Tập ${item.episode} · ` : '') + (item.timestamp || ''))}">Xem clip</button>`);
    if (item.url) actions.push(`<button type="button" class="link-btn" data-copy-url="${escapeHtml(item.sourceUrl || item.url)}">Chép link</button>`);

    return `
      <article class="result-card">
        <div class="result-thumb-wrap ${shouldBlur ? 'nsfw-blurred' : ''}">
          ${item.thumbnail ? `<img class="result-thumb" src="${escapeHtml(item.thumbnail)}" alt="${escapeHtml(item.title)}" loading="lazy" />` : `<div style="width:100%;height:100%;display:grid;place-items:center;color:var(--text-muted);font-size:0.74rem">No preview</div>`}
          <button type="button" class="nsfw-veil" data-unblur-thumb><span>18+ NSFW</span><span style="font-weight:500;opacity:0.85">Bấm để hiện</span></button>
          <span class="sim-badge ${simClass}">${escapeHtml(simText)}</span>
        </div>
        <div class="result-body">
          <div class="result-badges">
            <span class="site-pill">${escapeHtml(item.siteName || item.engineName)}</span>
            <span class="rating-pill ${escapeHtml(item.rating || 'unrated')}">${escapeHtml(ratingLabel(item.rating))}</span>
          </div>
          <h3 class="result-title">${item.url ? `<a href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(item.title)}</a>` : escapeHtml(item.title)}</h3>
          <div class="result-meta">${meta.join('')}</div>
          <div class="result-actions">${actions.join('')}</div>
        </div>
      </article>`;
  }).join('');
}

// ============================================================================
// External Launchpad (All 9 Visual + 10 Hash Engines)
// ============================================================================

function renderLaunchpad() {
  const nsfw = includeNsfw();
  const url = state.mode === 'url' ? state.sourceUrl : null;
  const enc = url ? encodeURIComponent(url) : null;
  const hasFile = state.mode === 'file';

  els.btnOpenTopEngines.classList.toggle('hidden', !enc);
  els.btnPostIqdb3d.classList.toggle('hidden', !nsfw);
  els.btnPostEhentai.classList.toggle('hidden', !nsfw);

  const visual = [
    {
      id: 'yandex',
      name: 'Yandex — Trang chứa ảnh gốc',
      badge: 'Ảnh thật · Cosplay · 18+',
      nsfwCapable: true,
      desc: 'Độ chính xác cao nhất: mở thẳng danh sách trang web chứa ảnh gốc (kể cả NSFW, cosplay, người thật).',
      url: enc ? `https://yandex.com/images/search?rpt=imageview&cbir_page=sites&url=${enc}` : 'https://yandex.com/images/',
      directPost: hasFile ? 'yandex' : null,
    },
    {
      id: 'saucenao',
      name: 'SauceNAO',
      badge: 'Pixiv · Doujinshi · 18+',
      nsfwCapable: true,
      desc: 'Chính xác nhất cho tranh 2D, Pixiv, Danbooru, Gelbooru, E-Hentai, nHentai, Fakku, H-Magazines.',
      url: enc ? `https://saucenao.com/search.php?db=999&hide=${nsfw ? '0' : '3'}&url=${enc}` : 'https://saucenao.com/',
      directPost: hasFile ? 'saucenao' : null,
    },
    {
      id: 'google_lens',
      name: 'Google Lens',
      badge: 'Web · Ảnh chụp (chọn trên trang)',
      nsfwCapable: false,
      desc: 'Google chặn gửi ảnh chéo tên miền (403) khi dùng file từ máy — mở trực tiếp trang Google Lens hoặc dán URL ảnh.',
      url: enc ? `https://lens.google.com/uploadbyurl?url=${enc}` : 'https://lens.google.com/',
    },
    {
      id: 'iqdb',
      name: 'IQDB (2D Booru)',
      badge: 'Multi-Booru · 18+',
      nsfwCapable: true,
      desc: 'Nhận diện hình ảnh trên Danbooru, Gelbooru, Yande.re, Konachan, Sankaku, Zerochan (chấp nhận ảnh nén).',
      url: enc ? `https://iqdb.org/?url=${enc}` : 'https://iqdb.org/',
      directPost: hasFile ? 'iqdb' : null,
    },
    ...(nsfw ? [{
      id: 'ehentai',
      name: 'E-Hentai Visual',
      badge: 'Doujinshi · H-Manga · 18+',
      nsfwCapable: true,
      desc: 'Tìm trực tiếp bộ truyện H-Manga / Doujinshi / CG Set bằng nhận diện hình ảnh (kể cả ảnh đã nén/cắt).',
      url: 'https://e-hentai.org/',
      directPost: hasFile ? 'ehentai' : null,
    }] : []),
    ...(nsfw ? [{
      id: 'iqdb3d',
      name: '3D IQDB',
      badge: 'Cosplay · 3D · 18+',
      nsfwCapable: true,
      desc: 'Chuyên tìm ảnh cosplay, gravure và ảnh chụp 3D trên Sankaku Idol (18+).',
      url: enc ? `https://3d.iqdb.org/?url=${enc}` : 'https://3d.iqdb.org/',
      directPost: hasFile ? 'iqdb3d' : null,
    }] : []),
    {
      id: 'bing',
      name: 'Bing Visual Search',
      badge: 'Web · Ảnh tương tự',
      nsfwCapable: false,
      desc: 'Tìm biến thể ảnh kích thước cao và trang web tương tự.',
      url: enc
        ? `https://www.bing.com/images/search?view=detailv2&iss=sbi&form=SBIVSP&sbisrc=UrlPaste&q=imgurl:${enc}`
        : 'https://www.bing.com/visualsearch',
      directPost: hasFile ? 'bing' : null,
    },
    {
      id: 'ascii2d',
      name: 'ASCII2D (Màu & Đặc trưng)',
      badge: 'Twitter/X · Pixiv · 18+',
      nsfwCapable: true,
      desc: 'Rất hiệu quả với fanart Twitter/X & Pixiv bị cắt xén (dán URL hoặc tải trực tiếp trên trang).',
      url: enc ? `https://ascii2d.net/search/url/${enc}` : 'https://ascii2d.net/',
    },
    {
      id: 'tineye',
      name: 'TinEye',
      badge: 'Ảnh gốc lâu đời',
      nsfwCapable: true,
      desc: 'Lần theo bản đăng đầu tiên trên internet (ít chặn NSFW).',
      url: enc ? `https://tineye.com/search?url=${enc}` : 'https://tineye.com/',
    },
  ];

  els.extVisualGrid.innerHTML = visual.map((eng) => {
    if (eng.directPost) {
      return `
        <button type="button" class="ext-card" style="text-align:left" data-direct-post="${eng.directPost}">
          <div class="ext-card-top">
            <span class="ext-card-name">${escapeHtml(eng.name)} ↗</span>
            <span class="${eng.nsfwCapable ? 'tag-18' : 'tag-sfw'}">Gửi thẳng ảnh</span>
          </div>
          <span class="ext-card-badge">${escapeHtml(eng.badge)}</span>
          <span class="ext-card-desc">${escapeHtml(eng.desc)}</span>
        </button>`;
    }
    return `
      <a class="ext-card" href="${escapeHtml(eng.url)}" target="_blank" rel="noopener noreferrer">
        <div class="ext-card-top">
          <span class="ext-card-name">${escapeHtml(eng.name)} ↗</span>
          <span class="${eng.nsfwCapable ? 'tag-18' : 'tag-sfw'}">${eng.nsfwCapable ? '18+' : 'SFW'}</span>
        </div>
        <span class="ext-card-badge">${escapeHtml(eng.badge)}</span>
        <span class="ext-card-desc">${escapeHtml(eng.desc)}</span>
      </a>`;
  }).join('');

  const md5 = state.md5;
  const sha1 = state.sha1;
  const hashes = [
    ...(nsfw ? [
      { name: 'E-Hentai', type: 'SHA-1', badge: 'Doujinshi · H-Manga · 18+', url: sha1 ? `https://e-hentai.org/?f_shash=${sha1}&fs_similar=1&fs_covers=1&fs_exp=1` : 'https://e-hentai.org/', ready: Boolean(sha1) },
      { name: 'ExHentai', type: 'SHA-1', badge: 'Archive · 18+', url: sha1 ? `https://exhentai.org/?f_shash=${sha1}&fs_similar=1&fs_covers=1&fs_exp=1` : 'https://exhentai.org/', ready: Boolean(sha1) },
    ] : []),
    { name: 'Danbooru', type: 'MD5', badge: 'Anime · Art', url: md5 ? `https://danbooru.donmai.us/posts?tags=md5:${md5}` : 'https://danbooru.donmai.us/', ready: Boolean(md5) },
    { name: 'Yande.re', type: 'MD5', badge: 'High-Res · Artbook', url: md5 ? `https://yande.re/post?tags=md5:${md5}` : 'https://yande.re/', ready: Boolean(md5) },
    { name: 'Konachan', type: 'MD5', badge: 'Wallpaper', url: md5 ? `https://konachan.com/post?tags=md5:${md5}` : 'https://konachan.com/', ready: Boolean(md5) },
    { name: 'Safebooru', type: 'MD5', badge: 'SFW Booru', url: md5 ? `https://safebooru.org/index.php?page=post&s=list&tags=md5:${md5}` : 'https://safebooru.org/', ready: Boolean(md5) },
    ...(nsfw ? [
      { name: 'Gelbooru', type: 'MD5', badge: 'Kho lớn · 18+', url: md5 ? `https://gelbooru.com/index.php?page=post&s=list&tags=md5:${md5}` : 'https://gelbooru.com/', ready: Boolean(md5) },
      { name: 'Rule34', type: 'MD5', badge: 'NSFW · 18+', url: md5 ? `https://rule34.xxx/index.php?page=post&s=list&tags=md5:${md5}` : 'https://rule34.xxx/', ready: Boolean(md5) },
      { name: 'e621', type: 'MD5', badge: 'Furry · Art · 18+', url: md5 ? `https://e621.net/posts?tags=md5:${md5}` : 'https://e621.net/', ready: Boolean(md5) },
      { name: 'Sankaku Channel', type: 'MD5', badge: '2D & 3D · 18+', url: md5 ? `https://chan.sankakucomplex.com/?tags=md5:${md5}` : 'https://chan.sankakucomplex.com/', ready: Boolean(md5) },
    ] : []),
  ];

  els.extHashGrid.innerHTML = hashes.map((h) => `
    <a class="hash-link" href="${escapeHtml(h.url)}" target="_blank" rel="noopener noreferrer">
      <span class="hash-link-title">
        <span>${escapeHtml(h.name)} ↗</span>
        <span class="mono" style="font-size:0.68rem;color:${h.ready ? 'var(--ok)' : 'var(--text-muted)'}">${h.ready ? `${h.type} ✓` : h.type}</span>
      </span>
      <span class="hash-link-sub">${escapeHtml(h.badge)}</span>
    </a>`).join('');
}

// ============================================================================
// Loading Images (File & URL)
// ============================================================================

async function handleLocalFile(file) {
  if (!file) return;
  if (file.type && !file.type.startsWith('image/') && file.type !== 'application/octet-stream') {
    showToast('Vui lòng chọn tệp hình ảnh (PNG, JPG, WebP, GIF).', true);
    return;
  }

  try {
    const ab = await file.arrayBuffer();
    const bytes = new Uint8Array(ab);
    const md5 = computeMD5(bytes);
    const sha1 = await computeSHA1(bytes);
    const ai = await extractPngAiInfo(bytes);

    const dataUrl = await new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(fr.result);
      fr.onerror = () => reject(new Error('Không đọc được tệp ảnh.'));
      fr.readAsDataURL(file);
    });

    state.mode = 'file';
    state.file = file;
    state.filename = file.name || 'image.png';
    state.mimeType = file.type || 'image/jpeg';
    state.sizeBytes = file.size;
    state.sourceUrl = null;
    state.md5 = md5;
    state.sha1 = sha1;

    els.previewCanvas.classList.remove('hidden');
    els.remotePreview.classList.add('hidden');
    els.workbenchTools.classList.remove('hidden');

    const { width, height } = await workbench.loadFromDataUrl(dataUrl, state.mimeType);
    await rebuildOptimizedUploads();

    els.inputStage.classList.add('hidden');
    els.workbench.classList.remove('hidden');
    els.fileName.textContent = state.filename;
    updateSpecs(width, height, false);

    els.hashMd5.textContent = md5;
    els.hashSha1.textContent = sha1 || '—';
    els.hashStrip.classList.remove('hidden');

    renderAiBanner(ai);
    renderLaunchpad();
    saveHistory({ name: state.filename, md5, url: null, thumb: workbench.exportThumbnailDataUrl(84) });
    await runLiveScan();
  } catch (err) {
    showToast(err?.message || 'Không thể mở tệp ảnh này.', true);
  }
}

async function handleRemoteUrl(rawUrl) {
  const url = rawUrl.trim();
  if (!/^https?:\/\//i.test(url)) {
    showToast('Đường dẫn phải bắt đầu bằng http:// hoặc https://', true);
    return;
  }

  state.mode = 'url';
  state.file = null;
  state.optimizedFile = null;
  state.bingBase64 = null;
  state.filename = url.split('/').pop()?.split('?')[0] || 'remote-image';
  state.mimeType = null;
  state.sizeBytes = null;
  state.sourceUrl = url;
  state.md5 = null;
  state.sha1 = null;

  els.inputStage.classList.add('hidden');
  els.workbench.classList.remove('hidden');
  els.previewCanvas.classList.add('hidden');
  els.workbenchTools.classList.add('hidden');
  els.hashStrip.classList.add('hidden');
  els.aiBanner.classList.add('hidden');

  els.remotePreview.src = url;
  els.remotePreview.classList.remove('hidden');
  els.fileName.textContent = state.filename;
  els.fileSpecs.textContent = 'URL công khai · Mở trực tiếp trên tất cả công cụ';

  renderLaunchpad();
  saveHistory({ name: state.filename, md5: null, url, thumb: null });
  await runLiveScan();
}

function renderAiBanner(ai) {
  if (!ai || !ai.detected) {
    els.aiBanner.classList.add('hidden');
    return;
  }
  els.aiBannerTitle.textContent = `Phát hiện metadata ảnh AI · ${ai.generator}`;
  els.aiParams.innerHTML = ai.pills.map((p) => `<span class="ai-pill">${escapeHtml(p)}</span>`).join('');
  const lines = [];
  if (ai.prompt) lines.push(`Prompt:\n${ai.prompt}`);
  if (ai.negative) lines.push(`\nNegative Prompt:\n${ai.negative}`);
  els.aiPromptPre.textContent = lines.join('\n');
  els.aiBanner.classList.remove('hidden');
}

function resetStage() {
  els.workbench.classList.add('hidden');
  els.inputStage.classList.remove('hidden');
  els.resultsSection.classList.add('hidden');
  els.aiBanner.classList.add('hidden');
  els.urlInput.value = '';
  state.mode = null;
  state.file = null;
  state.optimizedFile = null;
  state.bingBase64 = null;
  state.sourceUrl = null;
  state.md5 = null;
  state.sha1 = null;
  state.results = [];
  state.engineReports = [];
  renderLaunchpad();
}

// ============================================================================
// History & Theme / NSFW / Settings
// ============================================================================

function saveHistory(entry) {
  if (state.incognito) return;
  const item = { ...entry, id: Date.now(), at: new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }) };
  state.history = [item, ...state.history.filter((h) => (item.md5 && h.md5 !== item.md5) || (item.url && h.url !== item.url))].slice(0, 10);
  try { localStorage.setItem(STORAGE.history, JSON.stringify(state.history)); } catch {}
  renderHistory();
}

function renderHistory() {
  if (!state.history.length) {
    els.historySection.classList.add('hidden');
    return;
  }
  els.historySection.classList.remove('hidden');
  els.historyStrip.innerHTML = state.history.map((h) => `
    <button type="button" class="history-item" data-history-id="${h.id}">
      ${h.thumb ? `<img class="history-thumb ${state.nsfwMode === 'blur' ? 'blurred' : ''}" src="${h.thumb}" alt="" />` : ''}
      <div class="history-info">
        <div class="history-name">${escapeHtml(h.name)}</div>
        <div class="history-meta mono">${h.md5 ? h.md5.slice(0, 10) + '…' : 'URL'} · ${escapeHtml(h.at)}</div>
      </div>
    </button>`).join('');
}

function applyTheme() {
  document.documentElement.setAttribute('data-theme', state.theme);
  localStorage.setItem(STORAGE.theme, state.theme);
}

function applyNsfwMode() {
  localStorage.setItem(STORAGE.nsfwMode, state.nsfwMode);
  document.querySelectorAll('.nsfw-btn').forEach((b) => b.classList.toggle('active', b.dataset.nsfwMode === state.nsfwMode));
  renderLaunchpad();
  if (state.results.length || state.engineReports.length) renderResults();
  renderHistory();
}

function applyIncognito() {
  localStorage.setItem(STORAGE.incognito, state.incognito ? '1' : '0');
  els.btnIncognito.classList.toggle('active', state.incognito);
  els.btnIncognito.setAttribute('aria-pressed', String(state.incognito));
}

// ============================================================================
// Events
// ============================================================================

els.fileInput.addEventListener('change', (e) => {
  const f = e.target.files?.[0];
  if (f) handleLocalFile(f);
  e.target.value = '';
});

['dragenter', 'dragover'].forEach((ev) => els.dropzone.addEventListener(ev, (e) => { e.preventDefault(); els.dropzone.classList.add('dragover'); }));
['dragleave', 'drop'].forEach((ev) => els.dropzone.addEventListener(ev, (e) => { e.preventDefault(); els.dropzone.classList.remove('dragover'); }));
els.dropzone.addEventListener('drop', (e) => {
  const f = e.dataTransfer?.files?.[0];
  if (f) handleLocalFile(f);
  else {
    const uri = e.dataTransfer?.getData('text/uri-list') || e.dataTransfer?.getData('text/plain');
    if (uri && /^https?:\/\//i.test(uri.trim())) handleRemoteUrl(uri.trim());
  }
});

window.addEventListener('paste', (e) => {
  if (document.activeElement?.tagName === 'INPUT') return;
  for (const item of (e.clipboardData?.items || [])) {
    if (item.type.startsWith('image/')) {
      const f = item.getAsFile();
      if (f) { e.preventDefault(); handleLocalFile(f); return; }
    }
  }
});

els.urlForm.addEventListener('submit', (e) => { e.preventDefault(); handleRemoteUrl(els.urlInput.value); });

els.btnCropToggle.addEventListener('click', () => {
  const next = !workbench.cropMode;
  workbench.setCropMode(next);
  els.btnCropToggle.classList.toggle('active', next);
  els.cropIndicator.classList.toggle('hidden', !next);
  if (next) showToast('Chạm kéo trên ảnh để cắt vùng cần tìm.');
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
els.btnDownloadEdited.addEventListener('click', () => {
  const { dataUrl } = workbench.exportDataUrl();
  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = `edited-${state.filename || 'image.jpg'}`;
  a.click();
});
els.btnChangeImage.addEventListener('click', resetStage);
els.btnScanLive.addEventListener('click', () => runLiveScan());

els.btnToggleLow.addEventListener('click', () => {
  state.showLowConfidence = !state.showLowConfidence;
  renderResults();
});

els.btnOpenTopEngines.addEventListener('click', () => {
  if (!state.sourceUrl) return;
  const enc = encodeURIComponent(state.sourceUrl);
  window.open(`https://yandex.com/images/search?rpt=imageview&url=${enc}`, '_blank', 'noopener,noreferrer');
  window.open(`https://saucenao.com/search.php?db=999&hide=${includeNsfw() ? '0' : '3'}&url=${enc}`, '_blank', 'noopener,noreferrer');
  window.open(`https://lens.google.com/uploadbyurl?url=${enc}`, '_blank', 'noopener,noreferrer');
});

els.btnCopyAi.addEventListener('click', () => {
  navigator.clipboard?.writeText(els.aiPromptPre.textContent || '').catch(() => {});
  showToast('Đã sao chép AI Prompt!');
});

document.addEventListener('click', (e) => {
  const postBtn = e.target.closest('[data-direct-post]');
  if (postBtn) { submitDirectVisualSearch(postBtn.dataset.directPost); return; }

  const copyTarget = e.target.closest('[data-copy-target]');
  if (copyTarget) {
    const val = $(copyTarget.dataset.copyTarget)?.textContent?.trim();
    if (val) navigator.clipboard?.writeText(val).catch(() => {});
    showToast('Đã sao chép mã Hash!');
    return;
  }

  const copyUrl = e.target.closest('[data-copy-url]');
  if (copyUrl) {
    navigator.clipboard?.writeText(copyUrl.dataset.copyUrl).catch(() => {});
    showToast('Đã sao chép đường dẫn nguồn!');
    return;
  }

  const unblur = e.target.closest('[data-unblur-thumb]');
  if (unblur) { unblur.closest('.result-thumb-wrap').classList.remove('nsfw-blurred'); return; }

  const vBtn = e.target.closest('[data-video-url]');
  if (vBtn) {
    els.videoTitle.textContent = vBtn.dataset.videoTitle || 'Xem trước cảnh Anime';
    els.videoCaption.textContent = vBtn.dataset.videoCap || '';
    els.videoPlayer.src = vBtn.dataset.videoUrl;
    els.videoModal.classList.remove('hidden');
    return;
  }

  const hBtn = e.target.closest('[data-history-id]');
  if (hBtn) {
    const entry = state.history.find((x) => x.id === Number(hBtn.dataset.historyId));
    if (entry?.url) { els.urlInput.value = entry.url; handleRemoteUrl(entry.url); }
    else if (entry?.md5) {
      navigator.clipboard?.writeText(entry.md5).catch(() => {});
      showToast('Đã sao chép mã MD5 từ lịch sử!');
    }
  }
});

document.querySelectorAll('.filter-tab').forEach((t) => t.addEventListener('click', () => {
  state.activeFilter = t.dataset.filter;
  document.querySelectorAll('.filter-tab').forEach((x) => x.classList.toggle('active', x === t));
  renderResults();
}));

document.querySelectorAll('.nsfw-btn').forEach((b) => b.addEventListener('click', () => {
  state.nsfwMode = b.dataset.nsfwMode;
  applyNsfwMode();
  showToast(state.nsfwMode === 'sfw' ? 'Chế độ SFW: ẩn nguồn 18+.' : state.nsfwMode === 'blur' ? 'Chế độ 18+ Mờ.' : 'Chế độ 18+ Hiện tất cả.');
}));

els.btnIncognito.addEventListener('click', () => {
  state.incognito = !state.incognito;
  applyIncognito();
  showToast(state.incognito ? 'Đã bật chế độ ẩn danh.' : 'Đã tắt chế độ ẩn danh.');
});
els.btnTheme.addEventListener('click', () => { state.theme = state.theme === 'dark' ? 'light' : 'dark'; applyTheme(); });
els.btnClearHistory.addEventListener('click', () => {
  state.history = [];
  localStorage.removeItem(STORAGE.history);
  renderHistory();
  showToast('Đã xóa lịch sử.');
});

// Settings Modal
els.btnSettings.addEventListener('click', () => {
  els.inputBackendUrl.value = state.settings.backendUrl || '';
  els.inputSaucenaoKey.value = state.settings.saucenaoKey || '';
  els.settingsModal.classList.remove('hidden');
});
els.btnCloseSettings.addEventListener('click', () => els.settingsModal.classList.add('hidden'));
els.settingsModal.addEventListener('click', (e) => { if (e.target === els.settingsModal) els.settingsModal.classList.add('hidden'); });
els.settingsForm.addEventListener('submit', (e) => {
  e.preventDefault();
  state.settings = {
    backendUrl: els.inputBackendUrl.value.trim(),
    saucenaoKey: els.inputSaucenaoKey.value.trim(),
  };
  localStorage.setItem(STORAGE.settings, JSON.stringify(state.settings));
  els.settingsModal.classList.add('hidden');
  showToast('Đã lưu cài đặt.');
});
els.btnClearSettings.addEventListener('click', () => {
  state.settings = { backendUrl: '', saucenaoKey: '' };
  localStorage.removeItem(STORAGE.settings);
  els.inputBackendUrl.value = '';
  els.inputSaucenaoKey.value = '';
  showToast('Đã đặt lại cài đặt.');
});

// Video modal
function closeVideo() {
  els.videoPlayer.pause();
  els.videoPlayer.removeAttribute('src');
  els.videoModal.classList.add('hidden');
}
els.btnCloseVideo.addEventListener('click', closeVideo);
els.videoModal.addEventListener('click', (e) => { if (e.target === els.videoModal) closeVideo(); });
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { els.settingsModal.classList.add('hidden'); closeVideo(); }
});

// Boot
applyTheme();
applyNsfwMode();
applyIncognito();
renderHistory();
