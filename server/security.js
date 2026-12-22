import dns from 'node:dns/promises';
import net from 'node:net';

const MAX_DOWNLOAD_BYTES = 15 * 1024 * 1024; // 15 MB

const PRIVATE_IPV4_CIDRS = [
  [0x00000000, 0xff000000], // 0.0.0.0/8
  [0x0a000000, 0xff000000], // 10.0.0.0/8
  [0x64400000, 0xffc00000], // 100.64.0.0/10
  [0x7f000000, 0xff000000], // 127.0.0.0/8
  [0xa9fe0000, 0xffff0000], // 169.254.0.0/16
  [0xac100000, 0xfff00000], // 172.16.0.0/12
  [0xc0a80000, 0xffff0000], // 192.168.0.0/16
  [0xc6120000, 0xfffe0000], // 198.18.0.0/15
  [0xe0000000, 0xe0000000], // 224.0.0.0/3 multicast/reserved
];

function ipv4ToInt(ip) {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return null;
  }
  return (((parts[0] << 24) >>> 0) + (parts[1] << 16) + (parts[2] << 8) + parts[3]) >>> 0;
}

export function isBlockedIp(ip) {
  if (!ip) return true;
  if (ip.startsWith('::ffff:')) {
    return isBlockedIp(ip.slice(7));
  }
  if (net.isIPv4(ip)) {
    const num = ipv4ToInt(ip);
    if (num === null) return true;
    return PRIVATE_IPV4_CIDRS.some(([base, mask]) => ((num & mask) >>> 0) === base);
  }
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    if (lower === '::' || lower === '::1') return true;
    if (lower.startsWith('fc') || lower.startsWith('fd')) return true; // unique local
    if (lower.startsWith('fe8') || lower.startsWith('fe9') || lower.startsWith('fea') || lower.startsWith('feb')) {
      return true; // link-local
    }
    if (lower.startsWith('ff')) return true; // multicast
    return false;
  }
  return true;
}

export async function assertSafePublicUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('URL không hợp lệ.');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Chỉ hỗ trợ đường dẫn http:// hoặc https://.');
  }

  const host = parsed.hostname.toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new Error('Không được phép truy cập địa chỉ nội bộ.');
  }

  if (net.isIP(host)) {
    if (isBlockedIp(host)) {
      throw new Error('Địa chỉ IP không được phép truy cập.');
    }
    return parsed;
  }

  let addresses;
  try {
    addresses = await dns.lookup(host, { all: true, verbatim: true });
  } catch {
    throw new Error(`Không thể phân giải tên miền: ${host}`);
  }

  if (!addresses.length || addresses.some((a) => isBlockedIp(a.address))) {
    throw new Error('Tên miền trỏ về địa chỉ IP nội bộ không được phép.');
  }

  return parsed;
}

export function detectImageMime(buffer) {
  if (!buffer || buffer.length < 12) return null;
  // PNG
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) {
    return 'image/png';
  }
  // JPEG
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }
  // GIF
  if (buffer[0] === 0x47 && buffer[1] === 0x49 && buffer[2] === 0x46 && buffer[3] === 0x38) {
    return 'image/gif';
  }
  // WebP
  if (
    buffer[0] === 0x52 && buffer[1] === 0x49 && buffer[2] === 0x46 && buffer[3] === 0x46 &&
    buffer[8] === 0x57 && buffer[9] === 0x45 && buffer[10] === 0x42 && buffer[11] === 0x50
  ) {
    return 'image/webp';
  }
  // BMP
  if (buffer[0] === 0x42 && buffer[1] === 0x4d) {
    return 'image/bmp';
  }
  // AVIF / HEIC (ftyp)
  if (buffer.toString('ascii', 4, 8) === 'ftyp') {
    const brand = buffer.toString('ascii', 8, 12);
    if (brand === 'avif' || brand === 'avis') return 'image/avif';
    if (brand === 'heic' || brand === 'mif1') return 'image/heic';
  }
  return null;
}

export async function fetchImageSafe(rawUrl, { maxBytes = MAX_DOWNLOAD_BYTES, timeoutMs = 12000, referer } = {}) {
  let currentUrl = rawUrl;
  let redirects = 0;

  while (redirects <= 4) {
    const parsed = await assertSafePublicUrl(currentUrl);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const headers = {
        'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
      };
      if (referer) {
        headers.Referer = referer;
      } else if (parsed.hostname.includes('pximg.net')) {
        headers.Referer = 'https://www.pixiv.net/';
      } else if (parsed.hostname.includes('yande.re')) {
        headers.Referer = 'https://yande.re/';
      }

      const res = await fetch(parsed.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers,
      });

      if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
        currentUrl = new URL(res.headers.get('location'), parsed).toString();
        redirects += 1;
        continue;
      }

      if (!res.ok) {
        throw new Error(`Không thể tải ảnh từ URL (HTTP ${res.status}).`);
      }

      const contentLength = Number(res.headers.get('content-length') || 0);
      if (contentLength > maxBytes) {
        throw new Error(`Ảnh vượt quá giới hạn ${Math.round(maxBytes / (1024 * 1024))} MB.`);
      }

      const chunks = [];
      let total = 0;
      const reader = res.body?.getReader();
      if (!reader) {
        throw new Error('Không đọc được dữ liệu ảnh.');
      }

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxBytes) {
          reader.cancel().catch(() => {});
          throw new Error(`Ảnh vượt quá giới hạn ${Math.round(maxBytes / (1024 * 1024))} MB.`);
        }
        chunks.push(Buffer.from(value));
      }

      const buffer = Buffer.concat(chunks, total);
      const detectedMime = detectImageMime(buffer);
      const headerMime = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
      const mimeType = detectedMime || (headerMime.startsWith('image/') ? headerMime : null);

      if (!mimeType) {
        throw new Error('URL không trỏ đến tệp hình ảnh hợp lệ (PNG, JPG, WebP, GIF).');
      }

      const pathname = parsed.pathname;
      const rawName = pathname.split('/').pop() || 'image';
      const filename = rawName.includes('.') ? rawName : `image.${mimeType.split('/')[1] || 'jpg'}`;

      return { buffer, mimeType, filename, finalUrl: parsed.toString() };
    } finally {
      clearTimeout(timer);
    }
  }

  throw new Error('Quá nhiều chuyển hướng khi tải ảnh.');
}
