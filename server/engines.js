const USER_AGENT =
  'SourceLens/1.0 (+https://github.com/sourcelens) Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36';

function decodeHtmlEntities(str = '') {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'")
    .replace(/&nbsp;/g, ' ');
}

function normalizeUrl(url, baseHost = '') {
  if (!url) return null;
  const trimmed = decodeHtmlEntities(url).trim();
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) return trimmed;
  if (trimmed.startsWith('//')) return `https:${trimmed}`;
  if (trimmed.startsWith('/') && baseHost) return `https://${baseHost}${trimmed}`;
  return trimmed;
}

function formatTime(seconds) {
  if (typeof seconds !== 'number' || Number.isNaN(seconds)) return null;
  const total = Math.max(0, Math.floor(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return h > 0 ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

function proxyThumb(url) {
  if (!url) return null;
  return `/api/thumb?url=${encodeURIComponent(url)}`;
}

function parseIqdbHtml(html, { host, engineId, engineName }) {
  const results = [];
  let queryThumbUrl = null;

  const tables = html.match(/<table>[\s\S]*?<\/table>/gi) || [];

  for (const table of tables) {
    const thMatch = table.match(/<th[^>]*>([\s\S]*?)<\/th>/i);
    const heading = thMatch ? thMatch[1].replace(/<[^>]+>/g, '').trim() : '';

    if (/Your image/i.test(heading)) {
      const thumbMatch = table.match(/<img[^>]+src=['"]([^'"]+)['"]/i);
      if (thumbMatch) {
        queryThumbUrl = normalizeUrl(thumbMatch[1], host);
      }
      continue;
    }

    if (/No relevant matches/i.test(heading)) {
      continue;
    }

    const linkMatch = table.match(/<td[^>]*class=['"]image['"][^>]*>[\s\S]*?<a[^>]+href=['"]([^'"]+)['"][^>]*>[\s\S]*?<img[^>]+src=['"]([^'"]+)['"]([^>]*)>/i);
    if (!linkMatch) continue;

    const url = normalizeUrl(linkMatch[1], host);
    const rawThumb = normalizeUrl(linkMatch[2], host);
    const imgAttrs = linkMatch[3] || '';

    const altMatch = imgAttrs.match(/alt=(?:"([^"]*)"|'([^']*)')/i);
    const altText = decodeHtmlEntities(altMatch?.[1] || altMatch?.[2] || '');

    const simMatch = table.match(/(\d+(?:\.\d+)?)%\s*similarity/i);
    const similarity = simMatch ? Number(simMatch[1]) : 0;

    const dimMatch = table.match(/(\d+)\s*[×x]\s*(\d+)/i);
    const width = dimMatch ? Number(dimMatch[1]) : null;
    const height = dimMatch ? Number(dimMatch[2]) : null;

    // Rating detection
    let rating = 'unrated';
    let isNsfw = false;
    const bracketRating = table.match(/\[(Safe|Ero|Explicit|Unrated)\]/i)?.[1]?.toLowerCase();
    const altRating = altText.match(/Rating:\s*([a-z])/i)?.[1]?.toLowerCase();

    if (bracketRating === 'explicit' || altRating === 'e') {
      rating = 'explicit';
      isNsfw = true;
    } else if (bracketRating === 'ero' || altRating === 'q') {
      rating = 'questionable';
      isNsfw = true;
    } else if (bracketRating === 'safe' || altRating === 'g') {
      rating = 'safe';
      isNsfw = false;
    } else if (altRating === 's') {
      // On modern Danbooru 's' is sensitive; on older boorus 's' was safe
      if (url && url.includes('danbooru.donmai.us')) {
        rating = 'sensitive';
        isNsfw = false;
      } else {
        rating = 'safe';
        isNsfw = false;
      }
    }

    // Extract tags from alt
    let tags = [];
    const tagsMatch = altText.match(/Tags:\s*(.+)$/i);
    if (tagsMatch) {
      tags = tagsMatch[1]
        .trim()
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 20);
    }

    // Extract service name & extra links
    const extraLinks = [];
    const extraRe = /<span[^>]*class=['"]el['"][^>]*>[\s\S]*?<a[^>]+href=['"]([^'"]+)['"][^>]*>([\s\S]*?)<\/a>/gi;
    let ex;
    while ((ex = extraRe.exec(table)) !== null) {
      const exUrl = normalizeUrl(ex[1], host);
      const exLabel = ex[2].replace(/<[^>]+>/g, '').trim();
      if (exUrl) extraLinks.push({ label: exLabel || 'Mirror', url: exUrl });
    }

    let siteName = engineName;
    try {
      const hostname = new URL(url).hostname.replace(/^www\./, '');
      const siteMap = {
        'danbooru.donmai.us': 'Danbooru',
        'gelbooru.com': 'Gelbooru',
        'yande.re': 'Yande.re',
        'konachan.com': 'Konachan',
        'konachan.net': 'Konachan',
        'chan.sankakucomplex.com': 'Sankaku Channel',
        'idol.sankakucomplex.com': 'Sankaku Idol (3D)',
        'e-shuushuu.net': 'e-shuushuu',
        'www.zerochan.net': 'Zerochan',
        'zerochan.net': 'Zerochan',
        'anime-pictures.net': 'Anime-Pictures',
        'theanimegallery.com': 'Anime Gallery',
      };
      siteName = siteMap[hostname] || hostname;
    } catch {
      // fallback
    }

    results.push({
      id: `${engineId}-${url}-${results.length}`,
      engineId,
      engineName,
      siteName,
      matchType: heading || 'Other match',
      similarity,
      rating,
      isNsfw,
      title: `${siteName}${heading ? ` · ${heading}` : ''}`,
      url,
      sourceUrl: null,
      thumbnail: proxyThumb(rawThumb),
      rawThumbnail: rawThumb,
      width,
      height,
      artist: null,
      character: null,
      copyright: null,
      tags,
      extraLinks,
    });
  }

  return { results, queryThumbUrl };
}

export async function searchIQDB(
  { buffer, filename, mimeType, imageUrl },
  { host = 'iqdb.org', engineId = 'iqdb', engineName = 'IQDB (2D)', includeNsfw = true } = {}
) {
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 60000);

  try {
    const fd = new FormData();
    if (imageUrl) {
      fd.append('url', imageUrl);
    } else if (buffer) {
      const blob = new Blob([buffer], { type: mimeType || 'image/jpeg' });
      fd.append('file', blob, filename || 'query.jpg');
    } else {
      throw new Error('Thiếu dữ liệu ảnh.');
    }

    const res = await fetch(`https://${host}/`, {
      method: 'POST',
      body: fd,
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36',
      },
    });

    if (!res.ok) {
      return {
        engineId,
        engineName,
        status: 'error',
        message: `HTTP ${res.status}`,
        elapsedMs: Date.now() - started,
        results: [],
      };
    }

    const html = await res.text();
    const errMatch = html.match(/<div[^>]*class=['"]err['"][^>]*>([\s\S]*?)<\/div>/i);
    if (errMatch) {
      const errTxt = decodeHtmlEntities(errMatch[1].replace(/<[^>]+>/g, '').trim());
      if (errTxt) {
        return {
          engineId,
          engineName,
          status: 'error',
          message: errTxt.slice(0, 100),
          elapsedMs: Date.now() - started,
          results: [],
        };
      }
    }

    const { results: parsed, queryThumbUrl } = parseIqdbHtml(html, { host, engineId, engineName });
    const filtered = includeNsfw ? parsed : parsed.filter((r) => !r.isNsfw);
    const hiddenNsfwCount = parsed.length - filtered.length;

    return {
      engineId,
      engineName,
      status: filtered.length ? 'ok' : 'empty',
      message: filtered.length
        ? `${filtered.length} kết quả`
        : hiddenNsfwCount > 0
          ? `Đã ẩn ${hiddenNsfwCount} kết quả 18+ (chế độ SFW)`
          : 'Không có ảnh khớp',
      elapsedMs: Date.now() - started,
      hiddenNsfwCount,
      queryThumbUrl,
      results: filtered,
    };
  } catch (err) {
    return {
      engineId,
      engineName,
      status: 'error',
      message: err.name === 'AbortError' ? 'Hàng đợi IQDB quá tải (>60s)' : err.message,
      elapsedMs: Date.now() - started,
      results: [],
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function searchTraceMoe({ buffer, mimeType, imageUrl }, { includeNsfw = true } = {}) {
  const started = Date.now();
  const engineId = 'tracemoe';
  const engineName = 'trace.moe (Anime / H-Anime)';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 14000);

  try {
    let res;
    if (buffer) {
      res = await fetch('https://api.trace.moe/search?anilistInfo&cutBorders', {
        method: 'POST',
        body: buffer,
        signal: controller.signal,
        headers: {
          'Content-Type': mimeType || 'image/jpeg',
          'User-Agent': USER_AGENT,
        },
      });
    } else if (imageUrl) {
      res = await fetch(`https://api.trace.moe/search?anilistInfo&cutBorders&url=${encodeURIComponent(imageUrl)}`, {
        method: 'GET',
        signal: controller.signal,
        headers: { 'User-Agent': USER_AGENT },
      });
    } else {
      throw new Error('Thiếu dữ liệu ảnh.');
    }

    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      return {
        engineId,
        engineName,
        status: 'error',
        message: `HTTP ${res.status}${txt ? `: ${txt.slice(0, 80)}` : ''}`,
        elapsedMs: Date.now() - started,
        results: [],
      };
    }

    const data = await res.json();
    const rawList = Array.isArray(data.result) ? data.result : [];
    const mapped = rawList.slice(0, 8).map((item, idx) => {
      const ani = item.anilist || {};
      const titleObj = typeof ani === 'object' ? ani.title || {} : {};
      const title = titleObj.english || titleObj.romaji || titleObj.native || item.filename || 'Anime Match';
      const altTitle = titleObj.native && titleObj.native !== title ? titleObj.native : titleObj.romaji;
      const isAdult = Boolean(ani.isAdult);
      const anilistId = typeof ani === 'object' ? ani.id : ani;
      const malId = typeof ani === 'object' ? ani.idMal : null;
      const sim = Math.round((item.similarity || 0) * 1000) / 10;

      const extraLinks = [];
      if (malId) extraLinks.push({ label: 'MyAnimeList', url: `https://myanimelist.net/anime/${malId}` });
      if (item.video) extraLinks.push({ label: 'Video cảnh', url: item.video });

      return {
        id: `tracemoe-${anilistId || idx}-${idx}`,
        engineId,
        engineName,
        siteName: isAdult ? 'AniList (18+ H-Anime)' : 'AniList',
        matchType: sim >= 87 ? 'Best match' : 'Scene match',
        similarity: sim,
        rating: isAdult ? 'explicit' : 'safe',
        isNsfw: isAdult,
        title,
        subtitle: altTitle && altTitle !== title ? altTitle : null,
        url: anilistId ? `https://anilist.co/anime/${anilistId}` : null,
        sourceUrl: malId ? `https://myanimelist.net/anime/${malId}` : null,
        thumbnail: proxyThumb(item.image),
        rawThumbnail: item.image || null,
        videoUrl: item.video || null,
        episode: item.episode != null ? String(item.episode) : null,
        timestamp: item.from != null ? `${formatTime(item.from)} – ${formatTime(item.to)}` : null,
        width: null,
        height: null,
        artist: null,
        character: null,
        copyright: title,
        tags: isAdult ? ['h-anime', '18+'] : ['anime'],
        extraLinks,
      };
    });

    const highConfidence = mapped.filter((r) => r.similarity >= 87);
    const filtered = includeNsfw ? highConfidence : highConfidence.filter((r) => !r.isNsfw);
    const hiddenNsfwCount = highConfidence.length - filtered.length;

    return {
      engineId,
      engineName,
      status: filtered.length ? 'ok' : 'empty',
      message: filtered.length
        ? `${filtered.length} cảnh khớp chuẩn (≥87%)`
        : hiddenNsfwCount > 0
          ? `Đã ẩn ${hiddenNsfwCount} cảnh 18+ (chế độ SFW)`
          : 'Không phải cảnh phim Anime (không có kết quả ≥87%)',
      elapsedMs: Date.now() - started,
      hiddenNsfwCount,
      results: filtered,
    };
  } catch (err) {
    return {
      engineId,
      engineName,
      status: 'error',
      message: err.name === 'AbortError' ? 'Quá thời gian chờ' : err.message,
      elapsedMs: Date.now() - started,
      results: [],
    };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchJsonSafe(url, headers = {}, timeoutMs = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json', ...headers },
    });
    if (!res.ok) return null;
    const text = await res.text();
    try {
      return JSON.parse(text);
    } catch {
      return null;
    }
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function mapBooruRating(code) {
  const c = String(code || '').toLowerCase();
  if (c === 'e' || c === 'explicit') return { rating: 'explicit', isNsfw: true };
  if (c === 'q' || c === 'questionable') return { rating: 'questionable', isNsfw: true };
  if (c === 's' || c === 'sensitive') return { rating: 'sensitive', isNsfw: false };
  if (c === 'g' || c === 'general' || c === 'safe') return { rating: 'safe', isNsfw: false };
  return { rating: 'unrated', isNsfw: false };
}

export async function searchBooruHashes(
  { md5 },
  { includeNsfw = true, gelbooruKey = '', gelbooruUserId = '', rule34Key = '', rule34UserId = '' } = {}
) {
  const started = Date.now();
  const engineId = 'booru_hash';
  const engineName = 'Booru Exact MD5';

  if (!md5) {
    return { engineId, engineName, status: 'empty', message: 'Không có MD5', elapsedMs: 0, results: [] };
  }

  const queries = [
    // Danbooru
    fetchJsonSafe(`https://danbooru.donmai.us/posts.json?tags=md5:${md5}`).then((data) => {
      const p = Array.isArray(data) ? data[0] : null;
      if (!p || !p.id) return null;
      const { rating, isNsfw } = mapBooruRating(p.rating);
      const thumb = p.preview_file_url || p.large_file_url || p.file_url || null;
      return {
        id: `danbooru-${p.id}`,
        engineId,
        engineName,
        siteName: 'Danbooru',
        matchType: 'Exact MD5',
        similarity: 100,
        rating,
        isNsfw,
        title: p.tag_string_character
          ? `${p.tag_string_character.replace(/_/g, ' ')} (${(p.tag_string_copyright || 'Original').replace(/_/g, ' ')})`
          : `Danbooru #${p.id}`,
        url: `https://danbooru.donmai.us/posts/${p.id}`,
        sourceUrl: p.source && /^https?:\/\//i.test(p.source) ? p.source : null,
        thumbnail: proxyThumb(thumb),
        rawThumbnail: thumb,
        width: p.image_width || null,
        height: p.image_height || null,
        artist: p.tag_string_artist ? p.tag_string_artist.replace(/_/g, ' ') : null,
        character: p.tag_string_character ? p.tag_string_character.replace(/_/g, ' ') : null,
        copyright: p.tag_string_copyright ? p.tag_string_copyright.replace(/_/g, ' ') : null,
        tags: (p.tag_string || '').split(/\s+/).filter(Boolean).slice(0, 24),
        extraLinks: p.pixiv_id ? [{ label: `Pixiv #${p.pixiv_id}`, url: `https://www.pixiv.net/artworks/${p.pixiv_id}` }] : [],
      };
    }),

    // Yande.re
    fetchJsonSafe(`https://yande.re/post.json?tags=md5:${md5}`).then((data) => {
      const p = Array.isArray(data) ? data[0] : null;
      if (!p || !p.id) return null;
      const rCode = p.rating === 's' ? 'safe' : p.rating;
      const { rating, isNsfw } = mapBooruRating(rCode);
      const thumb = p.preview_url || p.sample_url || null;
      return {
        id: `yandere-${p.id}`,
        engineId,
        engineName,
        siteName: 'Yande.re',
        matchType: 'Exact MD5',
        similarity: 100,
        rating,
        isNsfw,
        title: `Yande.re #${p.id}`,
        url: `https://yande.re/post/show/${p.id}`,
        sourceUrl: p.source && /^https?:\/\//i.test(p.source) ? p.source : null,
        thumbnail: proxyThumb(thumb),
        rawThumbnail: thumb,
        width: p.width || null,
        height: p.height || null,
        artist: p.author || null,
        character: null,
        copyright: null,
        tags: (p.tags || '').split(/\s+/).filter(Boolean).slice(0, 24),
        extraLinks: p.file_url ? [{ label: 'Ảnh gốc full-res', url: p.file_url }] : [],
      };
    }),

    // Konachan
    fetchJsonSafe(`https://konachan.net/post.json?tags=md5:${md5}`).then((data) => {
      const p = Array.isArray(data) ? data[0] : null;
      if (!p || !p.id) return null;
      const rCode = p.rating === 's' ? 'safe' : p.rating;
      const { rating, isNsfw } = mapBooruRating(rCode);
      const thumb = normalizeUrl(p.preview_url || p.sample_url);
      return {
        id: `konachan-${p.id}`,
        engineId,
        engineName,
        siteName: 'Konachan',
        matchType: 'Exact MD5',
        similarity: 100,
        rating,
        isNsfw,
        title: `Konachan #${p.id}`,
        url: `https://konachan.com/post/show/${p.id}`,
        sourceUrl: p.source && /^https?:\/\//i.test(p.source) ? p.source : null,
        thumbnail: proxyThumb(thumb),
        rawThumbnail: thumb,
        width: p.width || null,
        height: p.height || null,
        artist: p.author || null,
        character: null,
        copyright: null,
        tags: (p.tags || '').split(/\s+/).filter(Boolean).slice(0, 24),
        extraLinks: [],
      };
    }),

    // e621 (requires descriptive User-Agent)
    fetchJsonSafe(`https://e621.net/posts.json?tags=md5:${md5}`).then((data) => {
      const p = Array.isArray(data?.posts) ? data.posts[0] : null;
      if (!p || !p.id) return null;
      const rCode = p.rating === 's' ? 'safe' : p.rating;
      const { rating, isNsfw } = mapBooruRating(rCode);
      const thumb = p.preview?.url || p.sample?.url || null;
      const artists = Array.isArray(p.tags?.artist) ? p.tags.artist.filter((a) => a !== 'conditional_dnp') : [];
      const characters = Array.isArray(p.tags?.character) ? p.tags.character : [];
      const copyrights = Array.isArray(p.tags?.copyright) ? p.tags.copyright : [];
      const sources = Array.isArray(p.sources) ? p.sources.filter((s) => /^https?:\/\//i.test(s)) : [];
      return {
        id: `e621-${p.id}`,
        engineId,
        engineName,
        siteName: 'e621',
        matchType: 'Exact MD5',
        similarity: 100,
        rating,
        isNsfw,
        title: artists.length ? `e621 #${p.id} · ${artists.join(', ')}` : `e621 #${p.id}`,
        url: `https://e621.net/posts/${p.id}`,
        sourceUrl: sources[0] || null,
        thumbnail: proxyThumb(thumb),
        rawThumbnail: thumb,
        width: p.file?.width || null,
        height: p.file?.height || null,
        artist: artists.join(', ') || null,
        character: characters.join(', ') || null,
        copyright: copyrights.join(', ') || null,
        tags: (p.tags?.general || []).slice(0, 24),
        extraLinks: sources.slice(1, 4).map((u, i) => ({ label: `Nguồn #${i + 2}`, url: u })),
      };
    }),

    // Safebooru
    fetchJsonSafe(`https://safebooru.org/index.php?page=dapi&s=post&q=index&json=1&tags=md5:${md5}`).then((data) => {
      const p = Array.isArray(data) ? data[0] : null;
      if (!p || !p.id) return null;
      const thumb = p.directory && p.image
        ? `https://safebooru.org/thumbnails/${p.directory}/thumbnail_${p.image.replace(/\.[^.]+$/, '.jpg')}`
        : null;
      return {
        id: `safebooru-${p.id}`,
        engineId,
        engineName,
        siteName: 'Safebooru',
        matchType: 'Exact MD5',
        similarity: 100,
        rating: 'safe',
        isNsfw: false,
        title: `Safebooru #${p.id}`,
        url: `https://safebooru.org/index.php?page=post&s=view&id=${p.id}`,
        sourceUrl: p.source && /^https?:\/\//i.test(p.source) ? p.source : null,
        thumbnail: proxyThumb(thumb),
        rawThumbnail: thumb,
        width: p.width || null,
        height: p.height || null,
        artist: null,
        character: null,
        copyright: null,
        tags: (p.tags || '').split(/\s+/).filter(Boolean).slice(0, 24),
        extraLinks: [],
      };
    }),
  ];

  // Optional Gelbooru authenticated API
  if (gelbooruKey && gelbooruUserId) {
    const gbUrl = `https://gelbooru.com/index.php?page=dapi&s=post&q=index&json=1&api_key=${encodeURIComponent(gelbooruKey)}&user_id=${encodeURIComponent(gelbooruUserId)}&tags=md5:${md5}`;
    queries.push(
      fetchJsonSafe(gbUrl).then((data) => {
        const list = Array.isArray(data?.post) ? data.post : Array.isArray(data) ? data : [];
        const p = list[0];
        if (!p || !p.id) return null;
        const { rating, isNsfw } = mapBooruRating(p.rating);
        return {
          id: `gelbooru-${p.id}`,
          engineId,
          engineName,
          siteName: 'Gelbooru',
          matchType: 'Exact MD5',
          similarity: 100,
          rating,
          isNsfw,
          title: `Gelbooru #${p.id}`,
          url: `https://gelbooru.com/index.php?page=post&s=view&id=${p.id}`,
          sourceUrl: p.source && /^https?:\/\//i.test(p.source) ? p.source : null,
          thumbnail: proxyThumb(p.preview_url || p.sample_url),
          rawThumbnail: p.preview_url || p.sample_url || null,
          width: p.width || null,
          height: p.height || null,
          artist: null,
          character: null,
          copyright: null,
          tags: (p.tags || '').split(/\s+/).filter(Boolean).slice(0, 24),
          extraLinks: [],
        };
      })
    );
  }

  // Optional Rule34 authenticated API
  if (rule34Key && rule34UserId && includeNsfw) {
    const r34Url = `https://api.rule34.xxx/index.php?page=dapi&s=post&q=index&json=1&api_key=${encodeURIComponent(rule34Key)}&user_id=${encodeURIComponent(rule34UserId)}&tags=md5:${md5}`;
    queries.push(
      fetchJsonSafe(r34Url).then((data) => {
        const p = Array.isArray(data) ? data[0] : null;
        if (!p || !p.id) return null;
        return {
          id: `rule34-${p.id}`,
          engineId,
          engineName,
          siteName: 'Rule34',
          matchType: 'Exact MD5',
          similarity: 100,
          rating: 'explicit',
          isNsfw: true,
          title: `Rule34 #${p.id}`,
          url: `https://rule34.xxx/index.php?page=post&s=view&id=${p.id}`,
          sourceUrl: p.source && /^https?:\/\//i.test(p.source) ? p.source : null,
          thumbnail: proxyThumb(p.preview_url || p.sample_url),
          rawThumbnail: p.preview_url || p.sample_url || null,
          width: p.width || null,
          height: p.height || null,
          artist: null,
          character: null,
          copyright: null,
          tags: (p.tags || '').split(/\s+/).filter(Boolean).slice(0, 24),
          extraLinks: [],
        };
      })
    );
  }

  const settled = (await Promise.all(queries)).filter(Boolean);
  const filtered = includeNsfw ? settled : settled.filter((r) => !r.isNsfw);
  const hiddenNsfwCount = settled.length - filtered.length;

  return {
    engineId,
    engineName,
    status: filtered.length ? 'ok' : 'empty',
    message: filtered.length
      ? `Khớp chính xác ${filtered.length} nguồn`
      : hiddenNsfwCount > 0
        ? `Đã ẩn ${hiddenNsfwCount} kết quả 18+ (chế độ SFW)`
        : 'Không khớp MD5 (ảnh có thể đã bị nén lại)',
    elapsedMs: Date.now() - started,
    hiddenNsfwCount,
    results: filtered,
  };
}

// SauceNAO NSFW index IDs: 0 H-Magazines, 2 H-Game CG, 16 FAKKU, 18 H-Doujin/E-Hentai, 38 H-Misc/E-Hentai
const SAUCENAO_EXPLICIT_INDEXES = new Set([0, 2, 16, 18, 38]);

export async function searchSauceNAO(
  { buffer, filename, mimeType, imageUrl },
  { apiKey = '', includeNsfw = true } = {}
) {
  const started = Date.now();
  const engineId = 'saucenao';
  const engineName = 'SauceNAO';

  if (!apiKey) {
    return {
      engineId,
      engineName,
      status: 'needs_key',
      message: 'Cần API key miễn phí (hoặc dùng nút mở trực tiếp bên dưới)',
      elapsedMs: 0,
      results: [],
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 14000);

  try {
    const params = new URLSearchParams({
      output_type: '2',
      api_key: apiKey,
      db: '999',
      numres: '12',
      hide: includeNsfw ? '0' : '3',
    });

    let res;
    if (buffer) {
      const fd = new FormData();
      fd.append('file', new Blob([buffer], { type: mimeType || 'image/jpeg' }), filename || 'query.jpg');
      res = await fetch(`https://saucenao.com/search.php?${params.toString()}`, {
        method: 'POST',
        body: fd,
        signal: controller.signal,
        headers: { 'User-Agent': USER_AGENT },
      });
    } else if (imageUrl) {
      params.set('url', imageUrl);
      res = await fetch(`https://saucenao.com/search.php?${params.toString()}`, {
        method: 'GET',
        signal: controller.signal,
        headers: { 'User-Agent': USER_AGENT },
      });
    } else {
      throw new Error('Thiếu dữ liệu ảnh.');
    }

    if (res.status === 403 || res.status === 429) {
      return {
        engineId,
        engineName,
        status: 'error',
        message: res.status === 429 ? 'Đạt giới hạn lượt gọi SauceNAO' : 'API key không hợp lệ hoặc bị chặn (HTTP 403)',
        elapsedMs: Date.now() - started,
        results: [],
      };
    }

    const data = await res.json();
    if (data?.header?.status && data.header.status !== 0 && !data.results?.length) {
      return {
        engineId,
        engineName,
        status: 'error',
        message: data.header.message || 'SauceNAO trả về lỗi',
        elapsedMs: Date.now() - started,
        results: [],
      };
    }

    const mapped = (data.results || []).map((item, idx) => {
      const h = item.header || {};
      const d = item.data || {};
      const similarity = Number(h.similarity || 0);
      const hidden = Number(h.hidden || 0);
      const indexId = Number(h.index_id);
      const isExplicitDb = SAUCENAO_EXPLICIT_INDEXES.has(indexId);
      const isNsfw = isExplicitDb || hidden >= 2;
      const rating = isExplicitDb || hidden === 3 ? 'explicit' : hidden === 2 ? 'questionable' : hidden === 1 ? 'sensitive' : 'safe';

      const extUrls = Array.isArray(d.ext_urls) ? d.ext_urls : [];
      const primaryUrl = extUrls[0] || (d.pixiv_id ? `https://www.pixiv.net/artworks/${d.pixiv_id}` : null);
      const artist = d.member_name || d.creator || d.author_name || d.twitter_user_handle || null;
      const title =
        d.title ||
        d.eng_name ||
        d.jp_name ||
        d.source ||
        (h.index_name ? h.index_name.replace(/^Index #\d+:\s*/i, '').split(' - ')[0] : 'SauceNAO Match');

      const siteLabel = h.index_name
        ? h.index_name.replace(/^Index #\d+:\s*/i, '').split(' - ')[0].trim()
        : 'SauceNAO';

      return {
        id: `saucenao-${idx}-${primaryUrl || title}`,
        engineId,
        engineName,
        siteName: siteLabel,
        matchType: similarity >= 80 ? 'High match' : 'Possible match',
        similarity,
        rating,
        isNsfw,
        title: Array.isArray(title) ? title.join(', ') : String(title),
        subtitle: d.jp_name && d.eng_name && d.jp_name !== d.eng_name ? d.jp_name : null,
        url: primaryUrl,
        sourceUrl: extUrls[1] || null,
        thumbnail: proxyThumb(h.thumbnail),
        rawThumbnail: h.thumbnail || null,
        width: null,
        height: null,
        artist: Array.isArray(artist) ? artist.join(', ') : artist,
        character: d.characters || null,
        copyright: d.material || null,
        tags: isExplicitDb ? ['nsfw', '18+'] : [],
        extraLinks: extUrls.slice(1, 4).map((u, i) => ({ label: `Link #${i + 2}`, url: u })),
      };
    });

    const filtered = includeNsfw ? mapped : mapped.filter((r) => !r.isNsfw);
    const hiddenNsfwCount = mapped.length - filtered.length;

    return {
      engineId,
      engineName,
      status: filtered.length ? 'ok' : 'empty',
      message: filtered.length ? `${filtered.length} kết quả` : 'Không tìm thấy nguồn',
      elapsedMs: Date.now() - started,
      hiddenNsfwCount,
      results: filtered,
    };
  } catch (err) {
    return {
      engineId,
      engineName,
      status: 'error',
      message: err.name === 'AbortError' ? 'Quá thời gian chờ' : err.message,
      elapsedMs: Date.now() - started,
      results: [],
    };
  } finally {
    clearTimeout(timer);
  }
}

const NSFW_DOMAINS_RE = /(pornhub|xvideos|xhamster|xnxx|redtube|youporn|spankbang|eporner|rule34|nhentai|e-hentai|exhentai|hitomi\.la|hentai|gelbooru|sankaku|danbooru|yande\.re|e621|kemono|coomer|onlyfans|fansly|fantia|dlsite|fakku|jav|missav|jable|avgle|njav|supjav|18comic|wnacg|tsumino|pururin|luscious|erome|bunkr|fapello|simpcity|chaturbate|stripchat|myfreecams)/i;

function cleanTrackingUrl(rawUrl) {
  if (!rawUrl) return null;
  try {
    const u = new URL(rawUrl);
    u.searchParams.delete('utm_medium');
    u.searchParams.delete('utm_source');
    u.searchParams.delete('utm_campaign');
    return u.toString();
  } catch {
    return rawUrl;
  }
}

export async function searchYandex(
  { buffer, filename, mimeType, imageUrl },
  { includeNsfw = true } = {}
) {
  const started = Date.now();
  const engineId = 'yandex';
  const engineName = 'Yandex Visual (Web · Ảnh thật · 18+)';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 16000);

  try {
    const ua =
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36';
    let res;
    if (buffer) {
      const fd = new FormData();
      fd.append('upfile', new Blob([buffer], { type: mimeType || 'image/jpeg' }), filename || 'query.jpg');
      res = await fetch('https://yandex.com/images/touch/search?rpt=imageview&cbir_page=sites', {
        method: 'POST',
        body: fd,
        redirect: 'follow',
        signal: controller.signal,
        headers: { 'User-Agent': ua, 'Accept-Language': 'en-US,en;q=0.9' },
      });
    } else if (imageUrl) {
      res = await fetch(
        `https://yandex.com/images/touch/search?rpt=imageview&cbir_page=sites&url=${encodeURIComponent(imageUrl)}`,
        {
          method: 'GET',
          redirect: 'follow',
          signal: controller.signal,
          headers: { 'User-Agent': ua, 'Accept-Language': 'en-US,en;q=0.9' },
        }
      );
    } else {
      throw new Error('Thiếu dữ liệu ảnh.');
    }

    if (!res.ok) {
      return {
        engineId,
        engineName,
        status: 'error',
        message: `HTTP ${res.status}`,
        elapsedMs: Date.now() - started,
        results: [],
        detectedTags: [],
      };
    }

    const html = await res.text();
    if (html.includes('SmartCaptcha') || html.includes('showcaptcha')) {
      return {
        engineId,
        engineName,
        status: 'error',
        message: 'Yandex tạm yêu cầu xác minh (dùng nút mở trực tiếp)',
        elapsedMs: Date.now() - started,
        results: [],
        detectedTags: [],
      };
    }

    let initialState = null;
    for (const m of html.matchAll(/data-state="([^"]+)"/g)) {
      if (m[1].length < 4000) continue;
      try {
        const decoded = decodeHtmlEntities(m[1]);
        const parsed = JSON.parse(decoded);
        if (parsed?.initialState?.cbirSites || parsed?.initialState?.cbirSimilar) {
          initialState = parsed.initialState;
          break;
        }
      } catch {
        // continue
      }
    }

    if (!initialState) {
      return {
        engineId,
        engineName,
        status: 'empty',
        message: 'Không đọc được dữ liệu từ Yandex',
        elapsedMs: Date.now() - started,
        results: [],
        detectedTags: [],
      };
    }

    const pageMarkedAdult = Boolean(initialState.pornoDisclaimer?.visible);
    const detectedTags = (initialState.cbirTags?.tags || [])
      .map((t) => t?.text)
      .filter(Boolean)
      .slice(0, 8);

    const sites = Array.isArray(initialState.cbirSites?.sites) ? initialState.cbirSites.sites : [];
    const results = [];
    const seenUrls = new Set();

    for (let i = 0; i < sites.length && results.length < 16; i += 1) {
      const s = sites[i];
      const cleanUrl = cleanTrackingUrl(s?.url);
      if (!cleanUrl || seenUrls.has(cleanUrl)) continue;
      seenUrls.add(cleanUrl);

      const domain = s.domain || (() => { try { return new URL(cleanUrl).hostname.replace(/^www\./, ''); } catch { return 'Web'; } })();
      const isAdultSite = pageMarkedAdult || NSFW_DOMAINS_RE.test(domain) || NSFW_DOMAINS_RE.test(cleanUrl);
      const rawThumb = normalizeUrl(s.thumb?.url);
      const origUrl = normalizeUrl(s.originalImage?.url);
      const w = s.originalImage?.width || null;
      const h = s.originalImage?.height || null;

      // Exact matching sites ranked descending from 96% to 84% so exact MD5 (100%) stays above
      const rankScore = Math.max(82, 96 - results.length);

      results.push({
        id: `yandex-site-${results.length}`,
        engineId,
        engineName,
        siteName: domain,
        matchType: 'Exact Site',
        similarity: rankScore,
        rating: isAdultSite ? 'explicit' : 'unrated',
        isNsfw: isAdultSite,
        title: s.title || domain,
        subtitle: s.description ? s.description.slice(0, 120) : null,
        url: cleanUrl,
        sourceUrl: origUrl && origUrl !== cleanUrl ? origUrl : null,
        thumbnail: proxyThumb(rawThumb),
        rawThumbnail: rawThumb,
        width: w,
        height: h,
        artist: null,
        character: null,
        copyright: null,
        tags: detectedTags.slice(0, 5),
        extraLinks: [],
      });
    }

    // If few exact sites, supplement with top visually similar matches
    if (results.length < 6) {
      const thumbs = Array.isArray(initialState.cbirSimilar?.thumbs) ? initialState.cbirSimilar.thumbs : [];
      for (let i = 0; i < thumbs.length && results.length < 10; i += 1) {
        const th = thumbs[i];
        const link = th.linkUrl ? normalizeUrl(th.linkUrl, 'yandex.com') : null;
        if (!link || seenUrls.has(link)) continue;
        seenUrls.add(link);
        const rawThumb = normalizeUrl(th.imageUrl);
        results.push({
          id: `yandex-sim-${i}`,
          engineId,
          engineName,
          siteName: 'Yandex Similar',
          matchType: 'Similar',
          similarity: Math.max(70, 80 - i),
          rating: pageMarkedAdult ? 'explicit' : 'unrated',
          isNsfw: pageMarkedAdult,
          title: th.title || 'Ảnh tương tự trên Yandex',
          subtitle: null,
          url: link,
          sourceUrl: null,
          thumbnail: proxyThumb(rawThumb),
          rawThumbnail: rawThumb,
          width: th.width || null,
          height: th.height || null,
          artist: null,
          character: null,
          copyright: null,
          tags: [],
          extraLinks: [],
        });
      }
    }

    const filtered = includeNsfw ? results : results.filter((r) => !r.isNsfw);
    const hiddenNsfwCount = results.length - filtered.length;

    return {
      engineId,
      engineName,
      status: filtered.length ? 'ok' : 'empty',
      message: filtered.length
        ? `${filtered.length} nguồn web khớp`
        : hiddenNsfwCount > 0
          ? `Đã ẩn ${hiddenNsfwCount} kết quả 18+ (chế độ SFW)`
          : 'Không thấy trang khớp trên Yandex',
      elapsedMs: Date.now() - started,
      hiddenNsfwCount,
      detectedTags,
      results: filtered,
    };
  } catch (err) {
    return {
      engineId,
      engineName,
      status: 'error',
      message: err.name === 'AbortError' ? 'Quá thời gian chờ Yandex' : err.message,
      elapsedMs: Date.now() - started,
      results: [],
      detectedTags: [],
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function searchEHentaiVisual(
  { buffer, filename, mimeType },
  { includeNsfw = true } = {}
) {
  const started = Date.now();
  const engineId = 'ehentai';
  const engineName = 'E-Hentai Visual (Doujinshi · 18+)';

  if (!includeNsfw) {
    return {
      engineId,
      engineName,
      status: 'skipped',
      message: 'Bỏ qua trong chế độ SFW',
      elapsedMs: 0,
      results: [],
    };
  }

  if (!buffer) {
    return {
      engineId,
      engineName,
      status: 'empty',
      message: 'Cần dữ liệu ảnh',
      elapsedMs: 0,
      results: [],
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 14000);

  try {
    const fd = new FormData();
    fd.append('sfile', new Blob([buffer], { type: mimeType || 'image/jpeg' }), filename || 'query.jpg');
    fd.append('f_sfile', 'File Search');
    fd.append('fs_similar', 'on');
    fd.append('fs_covers', 'on');
    fd.append('fs_exp', 'on');

    const res = await fetch('https://upld.e-hentai.org/image_lookup.php', {
      method: 'POST',
      body: fd,
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
      },
    });

    if (!res.ok) {
      return {
        engineId,
        engineName,
        status: 'error',
        message: `HTTP ${res.status}`,
        elapsedMs: Date.now() - started,
        results: [],
      };
    }

    const html = await res.text();
    const results = [];
    // Parse gallery rows in E-Hentai Compact/Extended table
    const rowRe = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
    let m;
    while ((m = rowRe.exec(html)) !== null && results.length < 10) {
      const row = m[1];
      if (!row.includes('glname')) continue;

      const linkM = row.match(/<td[^>]*class="[^"]*glname[^"]*"[^>]*>[\s\S]*?<a[^>]+href="(https:\/\/e-hentai\.org\/g\/[^"]+)"[^>]*>[\s\S]*?<div[^>]*class="glink"[^>]*>([\s\S]*?)<\/div>/i);
      if (!linkM) continue;

      const url = decodeHtmlEntities(linkM[1]);
      const title = decodeHtmlEntities(linkM[2].replace(/<[^>]+>/g, '').trim());
      const catM = row.match(/<div[^>]*class="cn[^"]*"[^>]*>([^<]+)<\/div>/i);
      const category = catM ? decodeHtmlEntities(catM[1].trim()) : 'Doujinshi';
      const pagesM = row.match(/(\d+)\s+pages/i);
      const pages = pagesM ? `${pagesM[1]} trang` : null;

      const thumbM = row.match(/data-src="(https:\/\/[^"]+)"/i) || row.match(/<div[^>]*class="glthumb"[^>]*>[\s\S]*?<img[^>]+src="(https:\/\/[^"]+)"/i);
      const rawThumb = thumbM ? decodeHtmlEntities(thumbM[1]) : null;

      const artistM = row.match(/title="artist:([^"]+)"/i);
      const charM = row.match(/title="character:([^"]+)"/i);
      const parodyM = row.match(/title="parody:([^"]+)"/i);

      const isNonH = /Non-H/i.test(category);

      results.push({
        id: `ehentai-${results.length}-${url}`,
        engineId,
        engineName,
        siteName: `E-Hentai · ${category}`,
        matchType: 'Visual Match',
        similarity: Math.max(85, 95 - results.length * 2),
        rating: isNonH ? 'safe' : 'explicit',
        isNsfw: !isNonH,
        title,
        subtitle: [parodyM?.[1] ? `Parody: ${decodeHtmlEntities(parodyM[1])}` : null, pages].filter(Boolean).join(' · ') || null,
        url,
        sourceUrl: null,
        thumbnail: proxyThumb(rawThumb),
        rawThumbnail: rawThumb,
        width: null,
        height: null,
        artist: artistM ? decodeHtmlEntities(artistM[1]) : null,
        character: charM ? decodeHtmlEntities(charM[1]) : null,
        copyright: parodyM ? decodeHtmlEntities(parodyM[1]) : null,
        tags: [category.toLowerCase()],
        extraLinks: [],
      });
    }

    return {
      engineId,
      engineName,
      status: results.length ? 'ok' : 'empty',
      message: results.length ? `${results.length} bộ truyện / gallery khớp` : 'Không có bộ truyện khớp trên E-Hentai',
      elapsedMs: Date.now() - started,
      results,
    };
  } catch (err) {
    return {
      engineId,
      engineName,
      status: 'error',
      message: err.name === 'AbortError' ? 'Quá thời gian chờ E-Hentai' : err.message,
      elapsedMs: Date.now() - started,
      results: [],
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function uploadToLitterbox(buffer, filename = 'image.jpg', mimeType = 'image/jpeg') {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const fd = new FormData();
    fd.append('reqtype', 'fileupload');
    fd.append('time', '1h');
    fd.append('fileToUpload', new Blob([buffer], { type: mimeType }), filename);

    const res = await fetch('https://litterbox.catbox.moe/resources/internals/api.php', {
      method: 'POST',
      body: fd,
      signal: controller.signal,
      headers: { 'User-Agent': USER_AGENT },
    });

    const text = (await res.text()).trim();
    if (!res.ok || !/^https?:\/\//i.test(text)) {
      throw new Error(`Không tạo được link tạm (${res.status}).`);
    }
    return { url: text, expiresIn: '1 giờ' };
  } finally {
    clearTimeout(timer);
  }
}

export function buildExternalLinks({ publicUrl, md5, sha1, includeNsfw = true }) {
  const enc = publicUrl ? encodeURIComponent(publicUrl) : null;

  const visual = [
    {
      id: 'saucenao',
      name: 'SauceNAO',
      badge: 'Anime · Pixiv · 18+',
      nsfwCapable: true,
      description: 'Mạnh nhất cho Pixiv, Doujinshi, E-Hentai, nHentai, Danbooru, Fakku',
      url: enc
        ? `https://saucenao.com/search.php?db=999${includeNsfw ? '&hide=0' : '&hide=3'}&url=${enc}`
        : 'https://saucenao.com/',
      requiresUrl: true,
    },
    {
      id: 'ascii2d',
      name: 'ASCII2D (Màu & Đặc trưng)',
      badge: 'Twitter · Pixiv · 18+',
      nsfwCapable: true,
      description: 'Rất hiệu quả với ảnh cắt xén, fanart Twitter/X và Pixiv (kể cả NSFW)',
      url: enc ? `https://ascii2d.net/search/url/${enc}` : 'https://ascii2d.net/',
      requiresUrl: true,
    },
    {
      id: 'yandex',
      name: 'Yandex Images',
      badge: 'Tổng quát · Ảnh thật · 18+',
      nsfwCapable: true,
      description: 'Tìm ảnh chụp thật, cosplay, khuôn mặt & NSFW ít bị kiểm duyệt nhất',
      url: enc ? `https://yandex.com/images/search?rpt=imageview&cbir_page=sites&url=${enc}` : 'https://yandex.com/images/',
      requiresUrl: true,
    },
    {
      id: 'google_lens',
      name: 'Google Lens',
      badge: 'Web · Ảnh chụp',
      nsfwCapable: false,
      description: 'Tìm kiếm đa năng trên web, sản phẩm, nhân vật, tác phẩm phổ thông',
      url: enc ? `https://lens.google.com/uploadbyurl?url=${enc}` : 'https://lens.google.com/',
      requiresUrl: true,
    },
    {
      id: 'iqdb_web',
      name: 'IQDB Web (2D)',
      badge: 'Multi-Booru · 18+',
      nsfwCapable: true,
      description: 'Mở trực tiếp trên trang IQDB (Danbooru, Yande.re, Gelbooru, Sankaku)',
      url: enc ? `https://iqdb.org/?url=${enc}` : 'https://iqdb.org/',
      requiresUrl: true,
    },
    {
      id: 'iqdb_3d',
      name: '3D IQDB',
      badge: 'Cosplay · 3D · 18+',
      nsfwCapable: true,
      description: 'Chuyên tìm ảnh cosplay, idol và ảnh chụp 3D (hỗ trợ 18+)',
      url: enc ? `https://3d.iqdb.org/?url=${enc}` : 'https://3d.iqdb.org/',
      requiresUrl: true,
    },
    {
      id: 'bing',
      name: 'Bing Visual Search',
      badge: 'Web · Tương tự',
      nsfwCapable: false,
      description: 'Tìm biến thể kích thước cao và nguồn ảnh web',
      url: enc
        ? `https://www.bing.com/images/search?view=detailv2&iss=sbi&form=SBIVSP&sbisrc=UrlPaste&q=imgurl:${enc}`
        : 'https://www.bing.com/visualsearch',
      requiresUrl: true,
    },
    {
      id: 'tineye',
      name: 'TinEye',
      badge: 'Ảnh gốc lâu đời',
      nsfwCapable: true,
      description: 'Lần theo bản đăng đầu tiên trên internet (ít bị chặn NSFW)',
      url: enc ? `https://tineye.com/search?url=${enc}` : 'https://tineye.com/',
      requiresUrl: true,
    },
    {
      id: 'imgops',
      name: 'ImgOps',
      badge: 'Meta Hub',
      nsfwCapable: true,
      description: 'Trạm trung chuyển mở nhanh hàng chục công cụ phân tích ảnh',
      url: enc ? `https://imgops.com/${publicUrl.replace(/^https?:\/\//i, '')}` : 'https://imgops.com/',
      requiresUrl: true,
    },
  ];

  const hashes = [];
  if (sha1) {
    if (includeNsfw) {
      hashes.push({
        id: 'ehentai',
        name: 'E-Hentai (SHA-1)',
        badge: 'Doujinshi · H-Manga · 18+',
        nsfwCapable: true,
        hashType: 'SHA-1',
        url: `https://e-hentai.org/?f_shash=${sha1}&fs_similar=1&fs_covers=1&fs_exp=1`,
      });
      hashes.push({
        id: 'exhentai',
        name: 'ExHentai (SHA-1)',
        badge: 'Archive · 18+',
        nsfwCapable: true,
        hashType: 'SHA-1',
        url: `https://exhentai.org/?f_shash=${sha1}&fs_similar=1&fs_covers=1&fs_exp=1`,
      });
    }
  }
  if (md5) {
    hashes.push(
      {
        id: 'danbooru_md5',
        name: 'Danbooru (MD5)',
        badge: 'Anime · Art',
        nsfwCapable: true,
        hashType: 'MD5',
        url: `https://danbooru.donmai.us/posts?tags=md5:${md5}`,
      },
      {
        id: 'yandere_md5',
        name: 'Yande.re (MD5)',
        badge: 'High-Res · Artbook',
        nsfwCapable: true,
        hashType: 'MD5',
        url: `https://yande.re/post?tags=md5:${md5}`,
      },
      {
        id: 'konachan_md5',
        name: 'Konachan (MD5)',
        badge: 'Wallpaper',
        nsfwCapable: true,
        hashType: 'MD5',
        url: `https://konachan.com/post?tags=md5:${md5}`,
      },
      {
        id: 'safebooru_md5',
        name: 'Safebooru (MD5)',
        badge: 'SFW Booru',
        nsfwCapable: false,
        hashType: 'MD5',
        url: `https://safebooru.org/index.php?page=post&s=list&tags=md5:${md5}`,
      }
    );

    if (includeNsfw) {
      hashes.push(
        {
          id: 'gelbooru_md5',
          name: 'Gelbooru (MD5)',
          badge: 'Kho lớn · 18+',
          nsfwCapable: true,
          hashType: 'MD5',
          url: `https://gelbooru.com/index.php?page=post&s=list&tags=md5:${md5}`,
        },
        {
          id: 'rule34_md5',
          name: 'Rule34 (MD5)',
          badge: 'NSFW · 18+',
          nsfwCapable: true,
          hashType: 'MD5',
          url: `https://rule34.xxx/index.php?page=post&s=list&tags=md5:${md5}`,
        },
        {
          id: 'e621_md5',
          name: 'e621 (MD5)',
          badge: 'Furry · Art · 18+',
          nsfwCapable: true,
          hashType: 'MD5',
          url: `https://e621.net/posts?tags=md5:${md5}`,
        },
        {
          id: 'sankaku_md5',
          name: 'Sankaku Channel (MD5)',
          badge: '2D & 3D · 18+',
          nsfwCapable: true,
          hashType: 'MD5',
          url: `https://chan.sankakucomplex.com/?tags=md5:${md5}`,
        }
      );
    }
  }

  return {
    visual: includeNsfw ? visual : visual.filter((v) => v.id !== 'iqdb_3d'),
    hashes,
    hasPublicUrl: Boolean(publicUrl),
    publicUrl: publicUrl || null,
  };
}
