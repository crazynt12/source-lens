import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { detectImageMime } from './security.js';

function gcd(a, b) {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y) {
    [x, y] = [y, x % y];
  }
  return x || 1;
}

function parsePngInfo(buf) {
  const result = { width: null, height: null, textChunks: {} };
  if (buf.length < 24 || buf.toString('ascii', 1, 4) !== 'PNG') return result;

  result.width = buf.readUInt32BE(16);
  result.height = buf.readUInt32BE(20);

  let offset = 8;
  while (offset + 8 <= buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.toString('ascii', offset + 4, offset + 8);
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd > buf.length) break;

    if (type === 'tEXt') {
      const slice = buf.subarray(dataStart, dataEnd);
      const sep = slice.indexOf(0);
      if (sep > 0) {
        const key = slice.subarray(0, sep).toString('latin1');
        const val = slice.subarray(sep + 1).toString('utf8');
        result.textChunks[key] = val.slice(0, 8000);
      }
    } else if (type === 'zTXt') {
      const slice = buf.subarray(dataStart, dataEnd);
      const sep = slice.indexOf(0);
      if (sep > 0 && sep + 2 <= slice.length) {
        const key = slice.subarray(0, sep).toString('latin1');
        const compMethod = slice[sep + 1];
        if (compMethod === 0) {
          try {
            const inflated = zlib.inflateSync(slice.subarray(sep + 2), { maxOutputLength: 65536 });
            result.textChunks[key] = inflated.toString('utf8').slice(0, 8000);
          } catch {
            // ignore corrupted zTXt
          }
        }
      }
    } else if (type === 'iTXt') {
      const slice = buf.subarray(dataStart, dataEnd);
      const sep = slice.indexOf(0);
      if (sep > 0 && sep + 3 <= slice.length) {
        const key = slice.subarray(0, sep).toString('latin1');
        const compFlag = slice[sep + 1];
        const compMethod = slice[sep + 2];
        let pos = sep + 3;
        const langEnd = slice.indexOf(0, pos);
        if (langEnd !== -1) {
          pos = langEnd + 1;
          const transEnd = slice.indexOf(0, pos);
          if (transEnd !== -1) {
            const textBytes = slice.subarray(transEnd + 1);
            try {
              const raw = compFlag === 1 && compMethod === 0
                ? zlib.inflateSync(textBytes, { maxOutputLength: 65536 })
                : textBytes;
              result.textChunks[key] = raw.toString('utf8').slice(0, 8000);
            } catch {
              // ignore corrupted iTXt
            }
          }
        }
      }
    } else if (type === 'IEND') {
      break;
    }

    offset = dataEnd + 4; // skip CRC
  }
  return result;
}

function parseJpegInfo(buf) {
  const result = { width: null, height: null, comments: [], exifHints: {} };
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return result;

  let offset = 2;
  while (offset + 4 <= buf.length) {
    if (buf[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    const marker = buf[offset + 1];
    if (marker === 0xd9 || marker === 0xda) break; // EOI / SOS
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      offset += 2;
      continue;
    }

    const size = buf.readUInt16BE(offset + 2);
    if (size < 2 || offset + 2 + size > buf.length) break;

    // SOF0..SOF3, SOF5..SOF7, SOF9..SOF11, SOF13..SOF15
    if (
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf)
    ) {
      if (offset + 9 <= buf.length) {
        result.height = buf.readUInt16BE(offset + 5);
        result.width = buf.readUInt16BE(offset + 7);
      }
    } else if (marker === 0xfe) {
      const comment = buf.subarray(offset + 4, offset + 2 + size).toString('utf8').trim();
      if (comment) result.comments.push(comment.slice(0, 4000));
    } else if (marker === 0xe1) {
      const seg = buf.subarray(offset + 4, offset + 2 + size);
      const ascii = seg.toString('latin1');
      if (ascii.startsWith('Exif\0\0')) {
        // Lightweight scan for readable EXIF strings (software, UNICODE UserComment for SD/WebUI)
        const unicodeIdx = seg.indexOf(Buffer.from('UNICODE\0'));
        if (unicodeIdx !== -1) {
          const ucBuf = seg.subarray(unicodeIdx + 8);
          // Try UTF-16BE or UTF-16LE
          const le = ucBuf.toString('utf16le').replace(/\0+$/g, '').trim();
          const be = Buffer.from(ucBuf).swap16().toString('utf16le').replace(/\0+$/g, '').trim();
          const best = /[a-zA-Z0-9,\s:]{8,}/.test(le) ? le : be;
          if (best && best.length > 6) {
            result.exifHints.UserComment = best.slice(0, 6000);
          }
        }
        const knownSoftware = [
          'Adobe Photoshop', 'CLIP STUDIO PAINT', 'NovelAI', 'Stable Diffusion',
          'ComfyUI', 'Procreate', 'GIMP', 'Krita', 'SAI', 'Blender', 'Midjourney',
        ];
        for (const sw of knownSoftware) {
          if (ascii.includes(sw)) {
            result.exifHints.Software = sw;
            break;
          }
        }
      } else if (ascii.includes('http://ns.adobe.com/xap/')) {
        const creatorMatch = ascii.match(/<dc:creator>[\s\S]*?<rdf:li[^>]*>([^<]+)<\/rdf:li>/i);
        const toolMatch = ascii.match(/<xmp:CreatorTool>([^<]+)<\/xmp:CreatorTool>/i);
        if (creatorMatch) result.exifHints.Creator = creatorMatch[1].trim();
        if (toolMatch) result.exifHints.CreatorTool = toolMatch[1].trim();
      }
    }

    offset += 2 + size;
  }
  return result;
}

function parseGifInfo(buf) {
  if (buf.length < 10) return { width: null, height: null };
  return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) };
}

function parseWebpInfo(buf) {
  if (buf.length < 30) return { width: null, height: null };
  const chunk = buf.toString('ascii', 12, 16);
  if (chunk === 'VP8X' && buf.length >= 30) {
    const w = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16));
    const h = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16));
    return { width: w, height: h };
  }
  if (chunk === 'VP8 ' && buf.length >= 30) {
    const w = buf.readUInt16LE(26) & 0x3fff;
    const h = buf.readUInt16LE(28) & 0x3fff;
    return { width: w, height: h };
  }
  if (chunk === 'VP8L' && buf.length >= 25) {
    const bits = buf.readUInt32LE(21);
    const w = (bits & 0x3fff) + 1;
    const h = ((bits >> 14) & 0x3fff) + 1;
    return { width: w, height: h };
  }
  return { width: null, height: null };
}

function parseAiGenerationInfo(textChunks, exifHints, comments) {
  const ai = {
    detected: false,
    generator: null,
    prompt: null,
    negativePrompt: null,
    model: null,
    seed: null,
    sampler: null,
    steps: null,
    cfgScale: null,
    raw: null,
  };

  // Automatic1111 / Forge / WebUI PNG parameters or JPEG UserComment
  const paramsText = textChunks.parameters || exifHints.UserComment || comments.find((c) => c.includes('Steps:'));
  if (paramsText && (paramsText.includes('Steps:') || paramsText.includes('Negative prompt:'))) {
    ai.detected = true;
    ai.generator = 'Stable Diffusion (WebUI / A1111)';
    ai.raw = paramsText.slice(0, 4000);

    const negIdx = paramsText.indexOf('Negative prompt:');
    const stepsIdx = paramsText.indexOf('Steps:');
    if (negIdx !== -1) {
      ai.prompt = paramsText.slice(0, negIdx).trim();
      ai.negativePrompt = (stepsIdx > negIdx ? paramsText.slice(negIdx + 16, stepsIdx) : paramsText.slice(negIdx + 16)).trim();
    } else if (stepsIdx !== -1) {
      ai.prompt = paramsText.slice(0, stepsIdx).trim();
    }

    const tail = stepsIdx !== -1 ? paramsText.slice(stepsIdx) : paramsText;
    ai.steps = tail.match(/Steps:\s*([^,\n]+)/)?.[1]?.trim() || null;
    ai.sampler = tail.match(/Sampler:\s*([^,\n]+)/)?.[1]?.trim() || null;
    ai.cfgScale = tail.match(/CFG scale:\s*([^,\n]+)/)?.[1]?.trim() || null;
    ai.seed = tail.match(/Seed:\s*([^,\n]+)/)?.[1]?.trim() || null;
    ai.model = tail.match(/Model:\s*([^,\n]+)/)?.[1]?.trim() || null;
    return ai;
  }

  // NovelAI
  if (textChunks.Software === 'NovelAI' || (textChunks.Source && textChunks.Source.includes('NovelAI'))) {
    ai.detected = true;
    ai.generator = `NovelAI${textChunks.Source ? ` (${textChunks.Source})` : ''}`;
    ai.prompt = textChunks.Description || null;
    if (textChunks.Comment) {
      try {
        const c = JSON.parse(textChunks.Comment);
        ai.prompt = ai.prompt || c.prompt || null;
        ai.negativePrompt = c.uc || null;
        ai.steps = c.steps != null ? String(c.steps) : null;
        ai.sampler = c.sampler || null;
        ai.seed = c.seed != null ? String(c.seed) : null;
        ai.cfgScale = c.scale != null ? String(c.scale) : null;
        ai.raw = textChunks.Comment.slice(0, 4000);
      } catch {
        ai.raw = textChunks.Comment.slice(0, 4000);
      }
    }
    return ai;
  }

  // ComfyUI
  if (textChunks.prompt || textChunks.workflow) {
    const rawPrompt = textChunks.prompt || textChunks.workflow;
    if (rawPrompt.trim().startsWith('{')) {
      ai.detected = true;
      ai.generator = 'ComfyUI';
      ai.raw = rawPrompt.slice(0, 4000);
      try {
        const parsed = JSON.parse(rawPrompt);
        const texts = [];
        for (const node of Object.values(parsed)) {
          if (node && typeof node === 'object' && node.inputs) {
            if (typeof node.inputs.text === 'string' && node.inputs.text.trim()) {
              texts.push(node.inputs.text.trim());
            }
            if (typeof node.inputs.ckpt_name === 'string') {
              ai.model = ai.model || node.inputs.ckpt_name;
            }
            if (node.inputs.seed != null && !ai.seed) ai.seed = String(node.inputs.seed);
            if (node.inputs.steps != null && !ai.steps) ai.steps = String(node.inputs.steps);
            if (node.inputs.sampler_name && !ai.sampler) ai.sampler = String(node.inputs.sampler_name);
          }
        }
        if (texts.length) ai.prompt = texts[0];
        if (texts.length > 1) ai.negativePrompt = texts[1];
      } catch {
        // leave raw
      }
      return ai;
    }
  }

  return ai;
}

export function inspectImageBuffer(buffer, filename = 'image', providedMime = null) {
  const mimeType = detectImageMime(buffer) || providedMime || 'application/octet-stream';
  const md5 = crypto.createHash('md5').update(buffer).digest('hex');
  const sha1 = crypto.createHash('sha1').update(buffer).digest('hex');
  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');

  let width = null;
  let height = null;
  let textChunks = {};
  let exifHints = {};
  let comments = [];

  if (mimeType === 'image/png') {
    const png = parsePngInfo(buffer);
    width = png.width;
    height = png.height;
    textChunks = png.textChunks;
  } else if (mimeType === 'image/jpeg') {
    const jpg = parseJpegInfo(buffer);
    width = jpg.width;
    height = jpg.height;
    exifHints = jpg.exifHints;
    comments = jpg.comments;
  } else if (mimeType === 'image/gif') {
    ({ width, height } = parseGifInfo(buffer));
  } else if (mimeType === 'image/webp') {
    ({ width, height } = parseWebpInfo(buffer));
  }

  let aspectRatio = null;
  if (width && height) {
    const d = gcd(width, height);
    aspectRatio = `${Math.round(width / d)}:${Math.round(height / d)}`;
  }

  const aiMetadata = parseAiGenerationInfo(textChunks, exifHints, comments);

  const extraFields = {};
  for (const [k, v] of Object.entries(textChunks)) {
    if (!['parameters', 'prompt', 'workflow', 'Comment'].includes(k)) {
      extraFields[k] = v.slice(0, 400);
    }
  }
  for (const [k, v] of Object.entries(exifHints)) {
    if (k !== 'UserComment') extraFields[k] = v;
  }

  return {
    filename,
    mimeType,
    sizeBytes: buffer.length,
    width,
    height,
    aspectRatio,
    hashes: { md5, sha1, sha256 },
    aiMetadata,
    extraFields,
  };
}
