// Pure-JS PDF text extractor using pako (no native modules or Node fs required)
// eslint-disable-next-line @typescript-eslint/no-require-imports
const pako = require('pako');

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
  let out = '';
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch !== '\\') {
      out += ch;
      continue;
    }
    i++;
    if (i >= raw.length) break;
    const esc = raw[i];
    if (esc === 'n') out += '\n';
    else if (esc === 'r') out += '\r';
    else if (esc === 't') out += '\t';
    else if (esc === 'b') out += '\b';
    else if (esc === 'f') out += '\f';
    else if (esc === '(' || esc === ')' || esc === '\\') out += esc;
    else if (esc === '\r' || esc === '\n') {
      if (esc === '\r' && raw[i + 1] === '\n') i++;
    } else if (esc >= '0' && esc <= '7') {
      let oct = esc;
      for (let k = 0; k < 2 && i + 1 < raw.length && raw[i + 1] >= '0' && raw[i + 1] <= '7'; k++) {
        i++;
        oct += raw[i];
      }
      out += String.fromCharCode(parseInt(oct, 8));
    } else {
      out += esc;
    }
  }
  return out;
}

function parseHexToUnicode(hexRaw: string, cmap: Map<number, string>): string {
  const hex = hexRaw.replace(/\s+/g, '');
  if (!hex) return '';

  // UTF-16BE BOM
  if (hex.toUpperCase().startsWith('FEFF')) {
    let out = '';
    for (let i = 4; i + 3 < hex.length; i += 4) {
      const code = parseInt(hex.slice(i, i + 4), 16);
      if (!Number.isNaN(code) && code > 0) out += String.fromCharCode(code);
    }
    return out;
  }

  // Try 2-byte codes if cmap has >255 keys or length is multiple of 4 and cmap matches
  if (cmap.size > 0) {
    if (hex.length >= 4 && hex.length % 4 === 0) {
      let matchedAll4 = true;
      let out4 = '';
      for (let i = 0; i < hex.length; i += 4) {
        const code = parseInt(hex.slice(i, i + 4), 16);
        const mapped = cmap.get(code);
        if (mapped !== undefined) {
          out4 += mapped;
        } else {
          matchedAll4 = false;
          break;
        }
      }
      if (matchedAll4 && out4) return out4;
    }

    if (hex.length % 2 === 0) {
      let out2 = '';
      let anyMapped = false;
      for (let i = 0; i < hex.length; i += 2) {
        const code = parseInt(hex.slice(i, i + 2), 16);
        const mapped = cmap.get(code);
        if (mapped !== undefined) {
          out2 += mapped;
          anyMapped = true;
        } else if (code >= 32) {
          out2 += String.fromCharCode(code);
        }
      }
      if (anyMapped) return out2;
    }
  }

  let out = '';
  for (let i = 0; i + 1 < hex.length; i += 2) {
    const code = parseInt(hex.slice(i, i + 2), 16);
    if (code >= 32 || code === 10 || code === 13 || code === 9) {
      out += String.fromCharCode(code);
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

function parseToUnicodeCMap(text: string, cmap: Map<number, string>) {
  const bfcharRegex = /beginbfchar([\s\S]*?)endbfchar/g;
  let m: RegExpExecArray | null;
  while ((m = bfcharRegex.exec(text)) !== null) {
    const pairRegex = /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g;
    let p: RegExpExecArray | null;
    while ((p = pairRegex.exec(m[1])) !== null) {
      const src = parseInt(p[1], 16);
      const dst = hexToUtf16String(p[2]);
      if (!Number.isNaN(src) && dst) cmap.set(src, dst);
    }
  }

  const bfrangeRegex = /beginbfrange([\s\S]*?)endbfrange/g;
  while ((m = bfrangeRegex.exec(text)) !== null) {
    const rangeRegex = /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g;
    let r: RegExpExecArray | null;
    while ((r = rangeRegex.exec(m[1])) !== null) {
      const start = parseInt(r[1], 16);
      const end = parseInt(r[2], 16);
      let dstStart = parseInt(r[3], 16);
      if (Number.isNaN(start) || Number.isNaN(end) || Number.isNaN(dstStart) || end - start > 512) continue;
      for (let code = start; code <= end; code++) {
        cmap.set(code, String.fromCharCode(dstStart));
        dstStart++;
      }
    }
  }
}

function extractTextFromContentStream(streamText: string, cmap: Map<number, string>): string {
  const blocks: string[] = [];
  const btRegex = /BT([\s\S]*?)ET/g;
  let btMatch: RegExpExecArray | null;

  while ((btMatch = btRegex.exec(streamText)) !== null) {
    const body = btMatch[1];
    let blockOut = '';
    let i = 0;

    while (i < body.length) {
      const ch = body[i];

      if (ch === '(') {
        // Parse literal string (...)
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
        const lit = body.slice(i + 1, j - 1);
        blockOut += decodePdfLiteralString(lit);
        i = j;
        continue;
      }

      if (ch === '<' && body[i + 1] !== '<') {
        const end = body.indexOf('>', i + 1);
        if (end !== -1) {
          const hex = body.slice(i + 1, end);
          blockOut += parseHexToUnicode(hex, cmap);
          i = end + 1;
          continue;
        }
      }

      if (ch === '[') {
        // Parse TJ array [...]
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
              arrayText += parseHexToUnicode(body.slice(j + 1, end), cmap);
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
            if (!Number.isNaN(kern) && kern < -180 && !arrayText.endsWith(' ')) {
              arrayText += ' ';
            }
            j = k;
          } else {
            j++;
          }
        }
        blockOut += arrayText;
        i = j + 1;
        continue;
      }

      // Check line-break operators (T*, Td, TD)
      if (ch === 'T' && (body[i + 1] === '*' || body[i + 1] === 'd' || body[i + 1] === 'D')) {
        if (blockOut && !blockOut.endsWith('\n') && !blockOut.endsWith(' ')) {
          blockOut += '\n';
        }
        i += 2;
        continue;
      }

      i++;
    }

    const cleaned = blockOut.replace(/[ \t]+/g, ' ').trim();
    if (cleaned) blocks.push(cleaned);
  }

  return blocks.join('\n');
}

export function extractTextFromPdfBytes(bytes: Uint8Array): string {
  const latin1 = bytesToLatin1(bytes);
  const decompressedStreams: string[] = [];
  const cmap = new Map<number, string>();

  const streamRegex = /stream\r?\n([\s\S]*?)endstream/g;
  let match: RegExpExecArray | null;

  while ((match = streamRegex.exec(latin1)) !== null) {
    const headerStart = Math.max(0, match.index - 350);
    const header = latin1.slice(headerStart, match.index);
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
      parseToUnicodeCMap(decoded, cmap);
    } else if (decoded.includes('BT') && decoded.includes('ET')) {
      decompressedStreams.push(decoded);
    }
  }

  const pageTexts: string[] = [];
  for (const s of decompressedStreams) {
    const txt = extractTextFromContentStream(s, cmap);
    if (txt.trim()) pageTexts.push(txt.trim());
  }

  const combined = pageTexts
    .join('\n\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  if (!combined) {
    throw new Error(
      'Bu PDF dosyasında seçilebilir metin bulunamadı (taranmış görüntü PDF veya desteklenmeyen şifreleme olabilir).'
    );
  }

  return combined;
}
