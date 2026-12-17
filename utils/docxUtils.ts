import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
import JSZip from 'jszip';
import { extractTextFromPdfBytes } from '@/utils/pdfUtils';

function decodeXmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, num) => String.fromCharCode(Number(num)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}

function extractTextFromDocumentXml(xml: string): string {
  // Paragrafları (<w:p ...>...</w:p>) ayır, içindeki <w:t> ve <w:br/> etiketlerini düz metne çevir
  const paragraphs: string[] = [];
  const pRegex = /<w:p\b[^>]*>([\s\S]*?)<\/w:p>/g;
  let pMatch: RegExpExecArray | null;

  while ((pMatch = pRegex.exec(xml)) !== null) {
    const pContent = pMatch[1]
      .replace(/<w:tab\b[^>]*\/>/g, ' ')
      .replace(/<w:br\b[^>]*\/>/g, '\n')
      .replace(/<w:cr\b[^>]*\/>/g, '\n');

    const tRegex = /<w:t\b[^>]*>([\s\S]*?)<\/w:t>/g;
    let tMatch: RegExpExecArray | null;
    let line = '';
    while ((tMatch = tRegex.exec(pContent)) !== null) {
      line += decodeXmlEntities(tMatch[1]);
    }
    const cleaned = line.replace(/[ \t]+/g, ' ').trim();
    if (cleaned) {
      paragraphs.push(cleaned);
    }
  }

  return paragraphs.join('\n\n');
}

async function readUriAsText(uri: string): Promise<string> {
  try {
    return await FileSystem.readAsStringAsync(uri, { encoding: 'utf8' });
  } catch {
    try {
      const tmpUri = `${FileSystem.cacheDirectory}reader_tmp_${Date.now()}.txt`;
      await FileSystem.copyAsync({ from: uri, to: tmpUri });
      const txt = await FileSystem.readAsStringAsync(tmpUri, { encoding: 'utf8' });
      await FileSystem.deleteAsync(tmpUri, { idempotent: true }).catch(() => {});
      return txt;
    } catch {
      const res = await fetch(uri);
      if (!res.ok) throw new Error('Dosya okunamadı.');
      return await res.text();
    }
  }
}

async function loadDocxZip(uri: string): Promise<JSZip> {
  try {
    const base64 = await FileSystem.readAsStringAsync(uri, { encoding: 'base64' });
    return await JSZip.loadAsync(base64, { base64: true });
  } catch {
    try {
      const tmpUri = `${FileSystem.cacheDirectory}reader_tmp_${Date.now()}.docx`;
      await FileSystem.copyAsync({ from: uri, to: tmpUri });
      const base64 = await FileSystem.readAsStringAsync(tmpUri, { encoding: 'base64' });
      await FileSystem.deleteAsync(tmpUri, { idempotent: true }).catch(() => {});
      return await JSZip.loadAsync(base64, { base64: true });
    } catch {
      const res = await fetch(uri);
      if (!res.ok) throw new Error('Word dosyası okunamadı.');
      const buf = await res.arrayBuffer();
      return await JSZip.loadAsync(buf);
    }
  }
}

function base64ToUint8Array(base64: string): Uint8Array {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const clean = base64.replace(/[^A-Za-z0-9+/=]/g, '');
  let len = (clean.length * 3) / 4;
  if (clean.endsWith('==')) len -= 2;
  else if (clean.endsWith('=')) len -= 1;
  const bytes = new Uint8Array(len);
  let p = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const e1 = chars.indexOf(clean[i]);
    const e2 = chars.indexOf(clean[i + 1]);
    const e3 = chars.indexOf(clean[i + 2]);
    const e4 = chars.indexOf(clean[i + 3]);
    bytes[p++] = (e1 << 2) | (e2 >> 4);
    if (e3 !== -1 && clean[i + 2] !== '=') bytes[p++] = ((e2 & 15) << 4) | (e3 >> 2);
    if (e4 !== -1 && clean[i + 3] !== '=') bytes[p++] = ((e3 & 3) << 6) | e4;
  }
  return bytes;
}

async function readUriAsBytes(uri: string): Promise<Uint8Array> {
  try {
    const base64 = await FileSystem.readAsStringAsync(uri, { encoding: 'base64' });
    return base64ToUint8Array(base64);
  } catch {
    try {
      const tmpUri = `${FileSystem.cacheDirectory}reader_tmp_${Date.now()}.pdf`;
      await FileSystem.copyAsync({ from: uri, to: tmpUri });
      const base64 = await FileSystem.readAsStringAsync(tmpUri, { encoding: 'base64' });
      await FileSystem.deleteAsync(tmpUri, { idempotent: true }).catch(() => {});
      return base64ToUint8Array(base64);
    } catch {
      const res = await fetch(uri);
      if (!res.ok) throw new Error('PDF dosyası okunamadı.');
      return new Uint8Array(await res.arrayBuffer());
    }
  }
}

export async function pickAndParseDocument(): Promise<{ fileName: string; text: string } | null> {
  const result = await DocumentPicker.getDocumentAsync({
    type: [
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/pdf',
      'text/plain',
    ],
    copyToCacheDirectory: true,
  });

  if (result.canceled || !result.assets || result.assets.length === 0) {
    return null;
  }

  const asset = result.assets[0];
  const fileName = asset.name || 'belge.docx';
  const lower = fileName.toLowerCase();

  if (lower.endsWith('.txt')) {
    const text = await readUriAsText(asset.uri);
    return { fileName, text: text.trim() };
  }

  if (lower.endsWith('.pdf')) {
    const bytes = await readUriAsBytes(asset.uri);
    const text = extractTextFromPdfBytes(bytes);
    return { fileName, text };
  }

  if (lower.endsWith('.doc')) {
    throw new Error('Eski .doc formatı desteklenmiyor. Lütfen dosyayı .docx veya .txt olarak kaydedip yükleyin.');
  }

  const zip = await loadDocxZip(asset.uri);
  const docFile = zip.file('word/document.xml');
  if (!docFile) {
    throw new Error('Word belgesi okunamadı (word/document.xml bulunamadı).');
  }

  const xml = await docFile.async('string');
  const text = extractTextFromDocumentXml(xml);
  if (!text.trim()) {
    throw new Error('Belge içinde okunabilir metin bulunamadı.');
  }
  return { fileName, text };
}

export function paginateText(text: string, charsPerPage = 1150): string[] {
  const clean = text.replace(/\r\n/g, '\n').trim();
  if (!clean) return [''];

  const paragraphs = clean.split(/\n{2,}/);
  const pages: string[] = [];
  let current = '';

  const pushCurrent = () => {
    if (current.trim()) {
      pages.push(current.trim());
      current = '';
    }
  };

  for (const para of paragraphs) {
    const trimmedPara = para.trim();
    if (!trimmedPara) continue;

    if (trimmedPara.length > charsPerPage) {
      // Çok uzun paragrafı kelime sınırlarından böl
      const words = trimmedPara.split(/\s+/);
      for (const w of words) {
        if ((current + ' ' + w).length > charsPerPage && current.trim()) {
          pushCurrent();
        }
        current = current ? `${current} ${w}` : w;
      }
      current += '\n\n';
      continue;
    }

    if ((current + '\n\n' + trimmedPara).length > charsPerPage && current.trim()) {
      pushCurrent();
    }
    current = current ? `${current}\n\n${trimmedPara}` : trimmedPara;
  }

  pushCurrent();
  return pages.length > 0 ? pages : [''];
}
