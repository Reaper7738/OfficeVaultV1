/**
 * indexer.worker.js
 * Crash-Free Metadata + Compact Header Indexer (Update 3):
 * - Scans filenames, folder paths, sizes, dates, and categories across 40,000+ files
 * - Extracts concise headerSnippet (first 1,800 chars) for small .docx, .xlsx, .xls, .csv, .txt (< 1.5 MB)
 * - Leaves PDFs to the RAM-safe main-thread idle enrichment queue (1 file at a time)
 * - Non-destructive merge: skips files already cached with matching size & lastModified
 */

'use strict';

try {
  importScripts('https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.2/jszip.min.js');
} catch (_) {}

try {
  importScripts('https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js');
} catch (_) {}

const SUPPORTED_EXTS = new Set([
  'pdf',
  'docx',
  'doc',
  'xlsx',
  'xls',
  'csv',
  'txt',
  'jpg',
  'jpeg',
  'png',
  'webp',
  'tif',
  'tiff'
]);

const MAX_HEADER_FILE_BYTES = 1500000;
const MAX_HEADER_CHARS = 1800;

let isPaused = false;
let abortFlag = false;

function classifyFileCategory(pathLower) {
  if (/\b(board|agenda|resolution|\bbr\b)\b/.test(pathLower)) return 'Board Notes';
  if (/\b(jmd|vc|md|approval)\b/.test(pathLower)) return 'JMD / VC Notes';
  if (/\b(account|accounts|refund|emd|planning|demarcation|legal|writ|wp|affidavit)\b/.test(pathLower)) {
    return 'Accounts / Planning / Legal';
  }
  if (/\b(letter|corrigendum|notice|loa|allotment|reply)\b/.test(pathLower)) {
    return 'Letters & Corrigenda';
  }
  return 'Office Notings';
}

async function extractDocxHeader(fileObj) {
  if (typeof JSZip === 'undefined' || fileObj.size > MAX_HEADER_FILE_BYTES) return '';
  try {
    const zip = await JSZip.loadAsync(await fileObj.arrayBuffer());
    const docXml = zip.file('word/document.xml');
    if (!docXml) return '';
    const rawXml = await docXml.async('string');
    const text = rawXml
      .replace(/<w:p[^>]*>/g, '\n')
      .replace(/<[^>]+>/g, ' ')
      .replace(/[ \t]+/g, ' ')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    return text.slice(0, MAX_HEADER_CHARS);
  } catch (_) {
    return '';
  }
}

async function extractSpreadsheetHeader(fileObj, ext) {
  if (fileObj.size > MAX_HEADER_FILE_BYTES) return '';
  try {
    if (ext === 'csv' && typeof XLSX === 'undefined') {
      return (await fileObj.text()).slice(0, MAX_HEADER_CHARS);
    }
    if (typeof XLSX === 'undefined') return '';
    const buf = await fileObj.arrayBuffer();
    const wb = XLSX.read(buf, { type: 'array', sheetRows: 45 });
    const chunks = [];
    const sheetNames = wb.SheetNames.slice(0, 2);
    for (const sName of sheetNames) {
      const sheet = wb.Sheets[sName];
      const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });
      const text = rows
        .map((r) => r.map((c) => String(c || '').trim()).filter(Boolean).join(' | '))
        .filter(Boolean)
        .join('\n');
      if (text) chunks.push(`[${sName}]\n${text}`);
    }
    return chunks.join('\n').slice(0, MAX_HEADER_CHARS);
  } catch (_) {
    return '';
  }
}

async function extractTextHeader(fileObj) {
  if (fileObj.size > 500000) return '';
  try {
    return (await fileObj.text()).slice(0, MAX_HEADER_CHARS);
  } catch (_) {
    return '';
  }
}

async function waitIfPaused() {
  while (isPaused && !abortFlag) {
    await new Promise((r) => setTimeout(r, 250));
  }
}

self.onmessage = async (event) => {
  const msg = event.data || {};

  if (msg.type === 'PAUSE') {
    isPaused = true;
    return;
  }
  if (msg.type === 'RESUME') {
    isPaused = false;
    return;
  }
  if (msg.type === 'ABORT') {
    abortFlag = true;
    return;
  }

  if (msg.type === 'START_SCAN') {
    isPaused = false;
    abortFlag = false;

    const rootHandle = msg.dirHandle;
    const existingSigMap = msg.existingSigMap || {};
    const priorityFilter = (msg.priorityFolder || '').toLowerCase().trim();

    const discoveredEntries = [];
    const categoryCounts = {};

    async function walkDirectory(dirHandle, prefixPath) {
      if (abortFlag) return;
      await waitIfPaused();

      try {
        for await (const [name, handle] of dirHandle.entries()) {
          if (abortFlag) return;
          if (name.startsWith('.') || name.startsWith('~$')) continue;

          const relPath = prefixPath ? `${prefixPath}/${name}` : name;

          if (handle.kind === 'directory') {
            await walkDirectory(handle, relPath);
          } else if (handle.kind === 'file') {
            const dotIdx = name.lastIndexOf('.');
            const ext = dotIdx > 0 ? name.slice(dotIdx + 1).toLowerCase() : '';
            if (!SUPPORTED_EXTS.has(ext)) continue;

            const cat = classifyFileCategory(relPath.toLowerCase());
            categoryCounts[cat] = (categoryCounts[cat] || 0) + 1;

            discoveredEntries.push({
              path: relPath,
              name,
              folder: prefixPath,
              ext,
              category: cat,
              handle
            });

            if (discoveredEntries.length % 500 === 0) {
              self.postMessage({
                type: 'TIER1_PROGRESS',
                totalDiscovered: discoveredEntries.length,
                categoryCounts
              });
            }
          }
        }
      } catch (_) {}
    }

    await walkDirectory(rootHandle, '');
    if (abortFlag) return;

    self.postMessage({
      type: 'TIER1_COMPLETE',
      totalDiscovered: discoveredEntries.length,
      categoryCounts
    });

    if (priorityFilter) {
      discoveredEntries.sort((a, b) => {
        const aHit = a.path.toLowerCase().includes(priorityFilter) ? 0 : 1;
        const bHit = b.path.toLowerCase().includes(priorityFilter) ? 0 : 1;
        return aHit - bHit;
      });
    }

    const BATCH_SIZE = 250;
    let batch = [];
    let processedCount = 0;

    for (const item of discoveredEntries) {
      if (abortFlag) return;
      await waitIfPaused();

      try {
        const fileObj = await item.handle.getFile();
        const sig = `${fileObj.size}_${fileObj.lastModified}`;

        if (existingSigMap[item.path] === sig) {
          processedCount++;
          if (processedCount % BATCH_SIZE === 0) {
            self.postMessage({
              type: 'TIER2_BATCH',
              records: [],
              processedCount,
              totalFiles: discoveredEntries.length
            });
          }
          continue;
        }

        let headerSnippet = '';
        if (item.ext === 'docx') {
          headerSnippet = await extractDocxHeader(fileObj);
        } else if (item.ext === 'xlsx' || item.ext === 'xls' || item.ext === 'csv') {
          headerSnippet = await extractSpreadsheetHeader(fileObj, item.ext);
        } else if (item.ext === 'txt') {
          headerSnippet = await extractTextHeader(fileObj);
        }

        batch.push({
          path: item.path,
          name: item.name,
          folder: item.folder,
          ext: item.ext,
          category: item.category,
          size: fileObj.size,
          lastModified: fileObj.lastModified,
          headerSnippet,
          pdfChecked: item.ext !== 'pdf'
        });
      } catch (_) {}

      processedCount++;

      if (batch.length >= BATCH_SIZE || processedCount % BATCH_SIZE === 0) {
        self.postMessage({
          type: 'TIER2_BATCH',
          records: batch,
          processedCount,
          totalFiles: discoveredEntries.length
        });
        batch = [];
      }
    }

    if (batch.length > 0) {
      self.postMessage({
        type: 'TIER2_BATCH',
        records: batch,
        processedCount,
        totalFiles: discoveredEntries.length
      });
      batch = [];
    }

    self.postMessage({
      type: 'TIER2_COMPLETE',
      processedCount,
      totalFiles: discoveredEntries.length
    });
  }
};
