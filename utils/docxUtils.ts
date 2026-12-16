import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
import JSZip from 'jszip';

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

export async function pickAndParseDocument(): Promise<{ fileName: string; text: string } | null> {
  const result = await DocumentPicker.getDocumentAsync({
    type: [
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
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
    const text = await FileSystem.readAsStringAsync(asset.uri, { encoding: 'utf8' });
    return { fileName, text: text.trim() };
  }

  if (lower.endsWith('.doc')) {
    throw new Error('Eski .doc formatı desteklenmiyor. Lütfen dosyayı .docx veya .txt olarak kaydedip yükleyin.');
  }

  const base64 = await FileSystem.readAsStringAsync(asset.uri, { encoding: 'base64' });
  const zip = await JSZip.loadAsync(base64, { base64: true });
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
