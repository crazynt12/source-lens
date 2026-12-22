import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertSafePublicUrl, detectImageMime, fetchImageSafe } from './security.js';
import { inspectImageBuffer } from './metadata.js';
import {
  buildExternalLinks,
  searchBooruHashes,
  searchEHentaiVisual,
  searchIQDB,
  searchSauceNAO,
  searchTraceMoe,
  searchYandex,
  uploadToLitterbox,
} from './engines.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, '../public');
const PORT = Number(process.env.PORT || 3456);
const MAX_JSON_BODY = 22 * 1024 * 1024; // ~16 MB binary base64

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
};

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

async function readJsonBody(req, maxBytes = MAX_JSON_BODY) {
  // Support pre-parsed req.body on Vercel / Express-style runtimes
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
    return req.body;
  }
  if (typeof req.body === 'string' && req.body.trim()) {
    try {
      return JSON.parse(req.body);
    } catch {
      throw new Error('Dữ liệu JSON không hợp lệ.');
    }
  }
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      throw new Error('Dung lượng ảnh gửi lên quá lớn (tối đa 15 MB).');
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks, total).toString('utf8');
  if (!raw.trim()) return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error('Dữ liệu JSON không hợp lệ.');
  }
}

function decodeBase64Image(imageBase64, fallbackName = 'upload.jpg', fallbackMime = null) {
  if (typeof imageBase64 !== 'string' || !imageBase64.trim()) {
    throw new Error('Dữ liệu ảnh trống.');
  }
  let mime = fallbackMime;
  let b64 = imageBase64.trim();
  const dataUri = b64.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/s);
  if (dataUri) {
    mime = dataUri[1].toLowerCase();
    b64 = dataUri[2];
  }
  const buffer = Buffer.from(b64, 'base64');
  if (!buffer.length || buffer.length > 15 * 1024 * 1024) {
    throw new Error('Kích thước ảnh không hợp lệ (tối đa 15 MB).');
  }
  const detected = detectImageMime(buffer);
  const mimeType = detected || (mime && mime.startsWith('image/') ? mime : null);
  if (!mimeType) {
    throw new Error('Định dạng ảnh không được hỗ trợ. Vui lòng dùng PNG, JPG, WebP hoặc GIF.');
  }
  return { buffer, mimeType, filename: fallbackName || `image.${mimeType.split('/')[1] || 'jpg'}` };
}

async function resolveInputImage(body) {
  if (body.imageBase64) {
    const decoded = decodeBase64Image(body.imageBase64, body.filename, body.mimeType);
    return { ...decoded, imageUrl: null, isRemoteUrl: false };
  }
  if (body.imageUrl && typeof body.imageUrl === 'string') {
    const fetched = await fetchImageSafe(body.imageUrl.trim());
    return {
      buffer: fetched.buffer,
      mimeType: fetched.mimeType,
      filename: fetched.filename,
      imageUrl: fetched.finalUrl,
      isRemoteUrl: true,
    };
  }
  throw new Error('Vui lòng chọn ảnh, dán ảnh từ clipboard, hoặc nhập URL ảnh.');
}

async function handleApi(req, res, urlObj) {
  const pathname = urlObj.pathname;

  if (req.method === 'GET' && pathname === '/api/health') {
    return sendJson(res, 200, { ok: true, name: 'SourceLens', version: '2.0.0' });
  }

  // Provide a live SFW illustration URL for one-click testing
  if (req.method === 'GET' && pathname === '/api/sample') {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 7000);
      const r = await fetch(
        'https://safebooru.org/index.php?page=dapi&s=post&q=index&json=1&limit=10&tags=rating:general',
        { signal: controller.signal, headers: { 'User-Agent': 'SourceLens/2.0' } }
      );
      clearTimeout(timer);
      const posts = await r.json();
      const pick = Array.isArray(posts)
        ? posts.find((p) => p.directory && p.image && /\.(png|jpg|jpeg|webp)$/i.test(p.image))
        : null;
      if (pick) {
        return sendJson(res, 200, {
          ok: true,
          url: `https://safebooru.org/images/${pick.directory}/${pick.image}`,
        });
      }
    } catch {
      // fallback below
    }
    return sendJson(res, 200, {
      ok: true,
      url: 'https://safebooru.org/images/1634/1597767c92f39c80d3def16931115e0f5fdc7d35.png',
    });
  }

  // Safe thumbnail & preview proxy (handles Yandex/Pixiv/Danbooru/Yande.re/IQDB/E-Hentai hotlink protection)
  if (req.method === 'GET' && pathname === '/api/thumb') {
    const targetUrl = urlObj.searchParams.get('url');
    if (!targetUrl) {
      res.writeHead(400);
      return res.end('Missing url');
    }
    try {
      await assertSafePublicUrl(targetUrl);
      const fetched = await fetchImageSafe(targetUrl, { maxBytes: 8 * 1024 * 1024, timeoutMs: 9000 });
      res.writeHead(200, {
        'Content-Type': fetched.mimeType,
        'Cache-Control': 'public, max-age=1800',
        'X-Content-Type-Options': 'nosniff',
      });
      return res.end(fetched.buffer);
    } catch {
      res.writeHead(502);
      return res.end('Thumbnail unavailable');
    }
  }

  // Fast inspect endpoint (fetches remote URL if needed, computes hashes + EXIF + AI prompt)
  if (req.method === 'POST' && pathname === '/api/inspect') {
    try {
      const body = await readJsonBody(req);
      const input = await resolveInputImage(body);
      const includeNsfw = body.includeNsfw !== false;
      const inspection = inspectImageBuffer(input.buffer, input.filename, input.mimeType);
      const externalLinks = buildExternalLinks({
        publicUrl: input.imageUrl,
        md5: inspection.hashes.md5,
        sha1: inspection.hashes.sha1,
        includeNsfw,
      });

      return sendJson(res, 200, {
        ok: true,
        inspection,
        externalLinks,
        previewDataUrl: input.isRemoteUrl
          ? `data:${input.mimeType};base64,${input.buffer.toString('base64')}`
          : null,
        resolvedUrl: input.imageUrl,
      });
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message });
    }
  }

  // Main multi-engine reverse image search endpoint
  if (req.method === 'POST' && pathname === '/api/search') {
    try {
      const body = await readJsonBody(req);
      const input = await resolveInputImage(body);
      const includeNsfw = body.includeNsfw !== false;
      const selected = Array.isArray(body.engines) && body.engines.length
        ? new Set(body.engines)
        : new Set(['yandex', 'ehentai', 'booru_hash', 'tracemoe', 'iqdb', 'saucenao']);
      const keys = body.apiKeys || {};

      const inspection = inspectImageBuffer(input.buffer, input.filename, input.mimeType);

      const tasks = [];

      if (selected.has('yandex')) {
        tasks.push(searchYandex(input, { includeNsfw }));
      }

      if (selected.has('ehentai')) {
        tasks.push(searchEHentaiVisual(input, { includeNsfw }));
      }

      if (selected.has('booru_hash')) {
        tasks.push(
          searchBooruHashes(inspection.hashes, {
            includeNsfw,
            gelbooruKey: keys.gelbooruKey || '',
            gelbooruUserId: keys.gelbooruUserId || '',
            rule34Key: keys.rule34Key || '',
            rule34UserId: keys.rule34UserId || '',
          })
        );
      }

      if (selected.has('tracemoe')) {
        tasks.push(searchTraceMoe(input, { includeNsfw }));
      }

      if (selected.has('iqdb')) {
        tasks.push(
          searchIQDB(input, {
            host: 'iqdb.org',
            engineId: 'iqdb',
            engineName: 'IQDB (2D Anime/Art)',
            includeNsfw,
          })
        );
      }

      if (selected.has('iqdb3d') && includeNsfw) {
        tasks.push(
          searchIQDB(input, {
            host: '3d.iqdb.org',
            engineId: 'iqdb3d',
            engineName: '3D IQDB (Cosplay/3D)',
            includeNsfw,
          })
        );
      } else if (selected.has('iqdb3d') && !includeNsfw) {
        tasks.push(
          Promise.resolve({
            engineId: 'iqdb3d',
            engineName: '3D IQDB (Cosplay/3D)',
            status: 'skipped',
            message: 'Bỏ qua trong chế độ SFW',
            elapsedMs: 0,
            results: [],
          })
        );
      }

      if (selected.has('saucenao')) {
        tasks.push(
          searchSauceNAO(input, {
            apiKey: (keys.saucenaoKey || '').trim(),
            includeNsfw,
          })
        );
      }

      const isStreaming = urlObj.searchParams.get('stream') === '1';
      const externalLinks = buildExternalLinks({
        publicUrl: input.imageUrl || null,
        md5: inspection.hashes.md5,
        sha1: inspection.hashes.sha1,
        includeNsfw,
      });

      if (isStreaming) {
        res.writeHead(200, {
          'Content-Type': 'application/x-ndjson; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
        });

        const writeEvent = (obj) => {
          if (!res.writableEnded) {
            res.write(`${JSON.stringify(obj)}\n`);
          }
        };

        writeEvent({
          type: 'init',
          ok: true,
          includeNsfw,
          inspection,
          externalLinks,
          resolvedUrl: input.imageUrl,
        });

        await Promise.all(
          tasks.map((p) =>
            p.then((rep) => {
              const { results: repResults, ...meta } = rep;
              writeEvent({
                type: 'engine',
                engine: { ...meta, count: Array.isArray(repResults) ? repResults.length : 0 },
                results: Array.isArray(repResults) ? repResults : [],
              });
            })
          )
        );

        writeEvent({ type: 'done' });
        return res.end();
      }

      const engineReports = await Promise.all(tasks);
      const iqdbReport = engineReports.find((r) => r.queryThumbUrl);
      const yandexReport = engineReports.find((r) => r.engineId === 'yandex');

      const allResults = [];
      for (const rep of engineReports) {
        if (Array.isArray(rep.results)) {
          allResults.push(...rep.results);
        }
      }

      allResults.sort((a, b) => (b.similarity || 0) - (a.similarity || 0));

      return sendJson(res, 200, {
        ok: true,
        includeNsfw,
        inspection,
        detectedTags: yandexReport?.detectedTags || [],
        engines: engineReports.map(({ results: _r, ...meta }) => ({
          ...meta,
          count: Array.isArray(_r) ? _r.length : 0,
        })),
        results: allResults,
        externalLinks,
        iqdbThumbUrl: iqdbReport?.queryThumbUrl || null,
        resolvedUrl: input.imageUrl,
      });
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message });
    }
  }

  // Optional user-triggered temporary 1-hour public image upload
  if (req.method === 'POST' && pathname === '/api/temp-upload') {
    try {
      const body = await readJsonBody(req);
      const decoded = decodeBase64Image(body.imageBase64, body.filename, body.mimeType);
      const uploaded = await uploadToLitterbox(decoded.buffer, decoded.filename, decoded.mimeType);
      const inspection = inspectImageBuffer(decoded.buffer, decoded.filename, decoded.mimeType);
      const externalLinks = buildExternalLinks({
        publicUrl: uploaded.url,
        md5: inspection.hashes.md5,
        sha1: inspection.hashes.sha1,
        includeNsfw: body.includeNsfw !== false,
      });
      return sendJson(res, 200, {
        ok: true,
        tempUrl: uploaded.url,
        expiresIn: uploaded.expiresIn,
        externalLinks,
      });
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message });
    }
  }

  return sendJson(res, 404, { ok: false, error: 'Endpoint không tồn tại.' });
}

async function serveStatic(req, res, urlObj) {
  let reqPath = decodeURIComponent(urlObj.pathname);
  if (reqPath === '/favicon.ico') {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="#1b1714"/><circle cx="14.5" cy="14.5" r="7.5" fill="none" stroke="#eb5630" stroke-width="2.5"/><circle cx="14.5" cy="14.5" r="2.5" fill="#eb5630"/><path d="M24.5 24.5L20 20" stroke="#eb5630" stroke-width="2.6" stroke-linecap="round"/></svg>`;
    res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'public, max-age=86400' });
    return res.end(svg);
  }
  if (reqPath === '/') reqPath = '/index.html';

  const safePath = path.normalize(reqPath).replace(/^(\.\.[/\\])+/, '');
  const fullPath = path.join(PUBLIC_DIR, safePath);

  if (!fullPath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    return res.end('Forbidden');
  }

  try {
    const stat = await fs.stat(fullPath);
    const targetFile = stat.isDirectory() ? path.join(fullPath, 'index.html') : fullPath;
    const ext = path.extname(targetFile).toLowerCase();
    const content = await fs.readFile(targetFile);
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600',
    });
    res.end(content);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
  }
}

export async function handleRequest(req, res) {
  try {
    const urlObj = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    if (urlObj.pathname.startsWith('/api/')) {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      if (req.method === 'OPTIONS') {
        res.writeHead(204);
        return res.end();
      }
      return await handleApi(req, res, urlObj);
    }
    return await serveStatic(req, res, urlObj);
  } catch (err) {
    console.error('[server error]', err);
    sendJson(res, 500, { ok: false, error: 'Lỗi máy chủ nội bộ.' });
  }
}

// Start standalone HTTP server when executed directly (local / Render / Docker)
const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun && !process.env.VERCEL) {
  const server = http.createServer(handleRequest);
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`SourceLens v2 running on http://localhost:${PORT}`);
  });
}
