// Pure-JS PDF text extractor using pako (no native modules or Node fs required)
// eslint-disable-next-line @typescript-eslint/no-require-imports
const pako = require('pako');

interface ParsedCMap {
  map: Map<number, string>;
  twoByte: boolean;
}

// MacRoman / PDF common single-byte mappings (e.g. dotlessi 0xF5 -> ı, dashes/quotes 0xD0-0xD5)
const MAC_ROMAN_EXTRA: Record<number, string> = {
  0xd0: '–',
  0xd1: '—',
  0xd2: '“',
  0xd3: '”',
  0xd4: '‘',
  0xd5: '’',
  0xd7: '◊',
  0xd8: 'ÿ',
  0xd9: 'Ÿ',
  0xf5: 'ı',
};

function bytesToLatin1(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let out = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    out += String.fromCharCode(...sub);
  }
  return out;
}

function decodePdfLiteralString(raw: string): string {
  const bytes: number[] = [];
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch !== '\\') {
      bytes.push(ch.charCodeAt(0) & 0xff);
      continue;
    }
    i++;
    if (i >= raw.length) break;
    const esc = raw[i];
    if (esc === 'n') bytes.push(10);
    else if (esc === 'r') bytes.push(13);
    else if (esc === 't') bytes.push(9);
    else if (esc === 'b') bytes.push(8);
    else if (esc === 'f') bytes.push(12);
    else if (esc === '(' || esc === ')' || esc === '\\') bytes.push(esc.charCodeAt(0));
    else if (esc === '\r' || esc === '\n') {
      if (esc === '\r' && raw[i + 1] === '\n') i++;
    } else if (esc >= '0' && esc <= '7') {
      let oct = esc;
      for (let k = 0; k < 2 && i + 1 < raw.length && raw[i + 1] >= '0' && raw[i + 1] <= '7'; k++) {
        i++;
        oct += raw[i];
      }
      bytes.push(parseInt(oct, 8) & 0xff);
    } else {
      bytes.push(esc.charCodeAt(0) & 0xff);
    }
  }

  // UTF-16BE BOM (\xFE\xFF)
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    let out = '';
    for (let i = 2; i + 1 < bytes.length; i += 2) {
      const code = (bytes[i] << 8) | bytes[i + 1];
      if (code > 0) out += String.fromCharCode(code);
    }
    return out;
  }

  // Raw UTF-16BE without BOM
  if (bytes.length >= 4 && bytes.length % 2 === 0 && bytes[0] === 0 && bytes[2] === 0) {
    let out = '';
    for (let i = 0; i + 1 < bytes.length; i += 2) {
      const code = (bytes[i] << 8) | bytes[i + 1];
      if (code > 0) out += String.fromCharCode(code);
    }
    return out;
  }

  // Try UTF-8 only if high-bytes form valid multi-byte UTF-8
  const hasHighByte = bytes.some((b) => b >= 0x80);
  if (hasHighByte && typeof TextDecoder !== 'undefined') {
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(bytes));
    } catch {
      // Fall through to single-byte PDF/MacRoman/WinAnsi decoding
    }
  }

  let out = '';
  for (const b of bytes) {
    if (MAC_ROMAN_EXTRA[b] !== undefined) {
      out += MAC_ROMAN_EXTRA[b];
    } else if (b >= 32 || b === 10 || b === 13 || b === 9) {
      out += String.fromCharCode(b);
    }
  }
  return out;
}

function hexToUtf16String(hex: string): string {
  const clean = hex.replace(/\s+/g, '');
  if (clean.length <= 2) {
    const code = parseInt(clean, 16);
    return Number.isNaN(code) ? '' : String.fromCharCode(code);
  }
  let out = '';
  for (let i = 0; i + 3 < clean.length; i += 4) {
    const code = parseInt(clean.slice(i, i + 4), 16);
    if (!Number.isNaN(code) && code > 0) out += String.fromCharCode(code);
  }
  return out || String.fromCharCode(parseInt(clean, 16) || 0);
}

function parseToUnicodeCMap(text: string): ParsedCMap {
  const map = new Map<number, string>();
  let twoByte = false;

  const bfcharRegex = /beginbfchar([\s\S]*?)endbfchar/g;
  let m: RegExpExecArray | null;
  while ((m = bfcharRegex.exec(text)) !== null) {
    const pairRegex = /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g;
    let p: RegExpExecArray | null;
    while ((p = pairRegex.exec(m[1])) !== null) {
      if (p[1].length >= 4) twoByte = true;
      const src = parseInt(p[1], 16);
      const dst = hexToUtf16String(p[2]);
      if (!Number.isNaN(src) && dst) map.set(src, dst);
    }
  }

  const bfrangeRegex = /beginbfrange([\s\S]*?)endbfrange/g;
  while ((m = bfrangeRegex.exec(text)) !== null) {
    const rangeRegex = /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g;
    let r: RegExpExecArray | null;
    while ((r = rangeRegex.exec(m[1])) !== null) {
      if (r[1].length >= 4) twoByte = true;
      const start = parseInt(r[1], 16);
      const end = parseInt(r[2], 16);
      let dstStart = parseInt(r[3], 16);
      if (Number.isNaN(start) || Number.isNaN(end) || Number.isNaN(dstStart) || end - start > 1024) continue;
      for (let code = start; code <= end; code++) {
        map.set(code, String.fromCharCode(dstStart));
        dstStart++;
      }
    }

    const arrRegex = /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*\[([\s\S]*?)\]/g;
    let a: RegExpExecArray | null;
    while ((a = arrRegex.exec(m[1])) !== null) {
      if (a[1].length >= 4) twoByte = true;
      const start = parseInt(a[1], 16);
      const end = parseInt(a[2], 16);
      if (Number.isNaN(start) || Number.isNaN(end) || end - start > 1024) continue;
      const itemRegex = /<([0-9a-fA-F]+)>/g;
      let it: RegExpExecArray | null;
      let code = start;
      while ((it = itemRegex.exec(a[3])) !== null && code <= end) {
        const dst = hexToUtf16String(it[1]);
        if (dst) map.set(code, dst);
        code++;
      }
    }
  }

  return { map, twoByte };
}

function parseHexToUnicode(hexRaw: string, cmaps: ParsedCMap[]): string {
  const hex = hexRaw.replace(/\s+/g, '');
  if (!hex) return '';

  if (hex.toUpperCase().startsWith('FEFF')) {
    let out = '';
    for (let i = 4; i + 3 < hex.length; i += 4) {
      const code = parseInt(hex.slice(i, i + 4), 16);
      if (!Number.isNaN(code) && code > 0) out += String.fromCharCode(code);
    }
    return out;
  }

  let bestText = '';
  let bestHits = 0;

  for (const cmap of cmaps) {
    if (cmap.map.size === 0) continue;
    const step = cmap.twoByte && hex.length % 4 === 0 ? 4 : 2;
    if (hex.length % step !== 0) continue;

    let out = '';
    let hits = 0;
    for (let i = 0; i < hex.length; i += step) {
      const code = parseInt(hex.slice(i, i + step), 16);
      const mapped = cmap.map.get(code);
      if (mapped !== undefined) {
        out += mapped;
        hits++;
      } else if (code >= 32 && code < 127) {
        out += String.fromCharCode(code);
      }
    }
    if (hits > bestHits) {
      bestHits = hits;
      bestText = out;
    }
  }

  if (bestHits > 0) return bestText;

  let out = '';
  for (let i = 0; i + 1 < hex.length; i += 2) {
    const code = parseInt(hex.slice(i, i + 2), 16);
    if (MAC_ROMAN_EXTRA[code] !== undefined) {
      out += MAC_ROMAN_EXTRA[code];
    } else if (code >= 32 || code === 10 || code === 13 || code === 9) {
      out += String.fromCharCode(code);
    }
  }
  return out;
}

function isReadableTextBlock(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  let goodChars = 0;
  let weirdChars = 0;
  for (let i = 0; i < trimmed.length; i++) {
    const code = trimmed.charCodeAt(i);
    const ch = trimmed[i];
    if (
      (code >= 32 && code <= 126) ||
      'çÇğĞıİöÖşŞüÜâÂîÎûÛ–—“”‘’•…'.includes(ch) ||
      code === 10 ||
      code === 13 ||
      code === 9
    ) {
      goodChars++;
    } else {
      weirdChars++;
    }
  }
  // Reject binary/garbage streams with high ratio of control or non-text characters
  return goodChars > 0 && weirdChars / (goodChars + weirdChars) < 0.2;
}

function extractTextFromContentStream(streamText: string, cmaps: ParsedCMap[]): string {
  const blocks: string[] = [];
  const btRegex = /\bBT\b([\s\S]*?)\bET\b/g;
  let btMatch: RegExpExecArray | null;

  while ((btMatch = btRegex.exec(streamText)) !== null) {
    const body = btMatch[1];
    if (!/\bT[jJ]\b/.test(body) && !/['"]/.test(body)) continue;

    let blockOut = '';
    let i = 0;
    let lastY: number | null = null;
    const recentNumbers: number[] = [];

    const appendBreakIfNeeded = (isNewLine: boolean) => {
      if (!blockOut) return;
      if (isNewLine) {
        if (!blockOut.endsWith('\n')) blockOut += '\n';
      } else {
        if (!blockOut.endsWith(' ') && !blockOut.endsWith('\n')) blockOut += ' ';
      }
    };

    while (i < body.length) {
      const ch = body[i];

      if (ch === '(') {
        let depth = 1;
        let j = i + 1;
        while (j < body.length && depth > 0) {
          if (body[j] === '\\') {
            j += 2;
            continue;
          }
          if (body[j] === '(') depth++;
          else if (body[j] === ')') depth--;
          j++;
        }
        blockOut += decodePdfLiteralString(body.slice(i + 1, j - 1));
        recentNumbers.length = 0;
        i = j;
        continue;
      }

      if (ch === '<' && body[i + 1] !== '<') {
        const end = body.indexOf('>', i + 1);
        if (end !== -1) {
          blockOut += parseHexToUnicode(body.slice(i + 1, end), cmaps);
          recentNumbers.length = 0;
          i = end + 1;
          continue;
        }
      }

      if (ch === '[') {
        let j = i + 1;
        let arrayText = '';
        while (j < body.length && body[j] !== ']') {
          if (body[j] === '(') {
            let depth = 1;
            let k = j + 1;
            while (k < body.length && depth > 0) {
              if (body[k] === '\\') {
                k += 2;
                continue;
              }
              if (body[k] === '(') depth++;
              else if (body[k] === ')') depth--;
              k++;
            }
            arrayText += decodePdfLiteralString(body.slice(j + 1, k - 1));
            j = k;
          } else if (body[j] === '<') {
            const end = body.indexOf('>', j + 1);
            if (end !== -1) {
              arrayText += parseHexToUnicode(body.slice(j + 1, end), cmaps);
              j = end + 1;
            } else {
              j++;
            }
          } else if (body[j] === '-' || (body[j] >= '0' && body[j] <= '9')) {
            let k = j;
            while (k < body.length && (body[k] === '-' || body[k] === '.' || (body[k] >= '0' && body[k] <= '9'))) {
              k++;
            }
            const kern = parseFloat(body.slice(j, k));
            if (!Number.isNaN(kern) && kern < -260 && !arrayText.endsWith(' ')) {
              arrayText += ' ';
            }
            j = k;
          } else {
            j++;
          }
        }
        blockOut += arrayText;
        recentNumbers.length = 0;
        i = j + 1;
        continue;
      }

      if (ch === '-' || ch === '.' || (ch >= '0' && ch <= '9')) {
        let k = i;
        while (k < body.length && (body[k] === '-' || body[k] === '.' || (body[k] >= '0' && body[k] <= '9'))) {
          k++;
        }
        const num = parseFloat(body.slice(i, k));
        if (!Number.isNaN(num)) {
          recentNumbers.push(num);
          if (recentNumbers.length > 6) recentNumbers.shift();
        }
        i = k;
        continue;
      }

      if (ch === 'T' && body[i + 1] === '*') {
        appendBreakIfNeeded(true);
        recentNumbers.length = 0;
        i += 2;
        continue;
      }

      if (ch === 'T' && (body[i + 1] === 'd' || body[i + 1] === 'D')) {
        const ty = recentNumbers.length >= 1 ? recentNumbers[recentNumbers.length - 1] : 0;
        const tx = recentNumbers.length >= 2 ? recentNumbers[recentNumbers.length - 2] : 0;
        if (Math.abs(ty) > 2) {
          appendBreakIfNeeded(true);
        } else if (Math.abs(tx) > 2) {
          appendBreakIfNeeded(false);
        }
        recentNumbers.length = 0;
        i += 2;
        continue;
      }

      if (ch === 'T' && body[i + 1] === 'm') {
        if (recentNumbers.length >= 6) {
          const y = recentNumbers[recentNumbers.length - 1];
          if (lastY !== null && Math.abs(y - lastY) > 2) {
            appendBreakIfNeeded(true);
          } else if (lastY !== null) {
            appendBreakIfNeeded(false);
          }
          lastY = y;
        }
        recentNumbers.length = 0;
        i += 2;
        continue;
      }

      i++;
    }

    const cleaned = blockOut
      .split('\n')
      .map((l) => l.replace(/[ \t]+/g, ' ').trim())
      .filter(Boolean)
      .join('\n');
    if (isReadableTextBlock(cleaned)) {
      blocks.push(cleaned);
    }
  }

  return blocks.join('\n\n');
}

function reflowPdfParagraphs(rawText: string): string {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.replace(/[ \t]+/g, ' ').trim())
    .filter(Boolean);

  if (lines.length === 0) return '';

  const paragraphs: string[] = [];
  let current = lines[0];

  for (let i = 1; i < lines.length; i++) {
    const next = lines[i];
    const endsWithHyphen = /[a-zA-ZçÇğĞıİöÖşŞüÜ]-$/.test(current) && /^[a-zçğıöşü]/.test(next);
    const endsWithSentencePunct = /[.!?…]["”’')\]]*$/.test(current);
    const startsNewDialogue = /^["“‘'-]/.test(next);

    if (endsWithHyphen) {
      current = current.slice(0, -1) + next;
    } else if (!endsWithSentencePunct && !startsNewDialogue) {
      // Mid-sentence wrap in PDF: keep in same paragraph
      current += ' ' + next;
    } else if (endsWithSentencePunct && /^[a-zçğıöşü]/.test(next)) {
      current += ' ' + next;
    } else {
      paragraphs.push(current);
      current = next;
    }
  }

  if (current) paragraphs.push(current);
  return paragraphs.join('\n\n');
}

export function extractTextFromPdfBytes(bytes: Uint8Array): string {
  const latin1 = bytesToLatin1(bytes);
  const decompressedStreams: string[] = [];
  const cmaps: ParsedCMap[] = [];

  const streamRegex = /stream[ \t]*\r?\n([\s\S]*?)endstream/g;
  let match: RegExpExecArray | null;

  while ((match = streamRegex.exec(latin1)) !== null) {
    const headerStart = Math.max(0, match.index - 450);
    const header = latin1.slice(headerStart, match.index);

    // Skip binary non-content streams (images, embedded fonts, object streams)
    if (
      /\/Subtype\s*\/Image\b|\/DCTDecode\b|\/JPXDecode\b|\/JBIG2Decode\b|\/CCITTFaxDecode\b|\/Length1\b|\/Type1C\b|\/CIDFontType0C\b|\/ObjStm\b/.test(
        header
      )
    ) {
      continue;
    }

    const isFlate = /\/FlateDecode\b/.test(header);
    const contentOffset = match.index + match[0].indexOf(match[1]);
    const rawSlice = bytes.subarray(contentOffset, contentOffset + match[1].length);

    let decoded = '';
    if (isFlate) {
      try {
        const inflated: Uint8Array = pako.inflate(rawSlice);
        decoded = bytesToLatin1(inflated);
      } catch {
        try {
          const inflatedRaw: Uint8Array = pako.inflateRaw(rawSlice);
          decoded = bytesToLatin1(inflatedRaw);
        } catch {
          continue;
        }
      }
    } else {
      decoded = match[1];
    }

    if (decoded.includes('beginbfchar') || decoded.includes('beginbfrange')) {
      cmaps.push(parseToUnicodeCMap(decoded));
    } else if (/\bBT\b/.test(decoded) && /\bET\b/.test(decoded) && /\bT[jJ]\b/.test(decoded)) {
      decompressedStreams.push(decoded);
    }
  }

  const pageTexts: string[] = [];
  for (const s of decompressedStreams) {
    const txt = extractTextFromContentStream(s, cmaps);
    if (txt.trim()) pageTexts.push(txt.trim());
  }

  const combined = reflowPdfParagraphs(pageTexts.join('\n'));

  if (!combined) {
    throw new Error(
      'Bu PDF dosyasında seçilebilir metin bulunamadı (taranmış görüntü PDF veya desteklenmeyen şifreleme olabilir).'
    );
  }

  return combined;
}
