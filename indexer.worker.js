/**
 * indexer.worker.js
 * Dedicated Web Worker for 3-Tier Lazy & Incremental Local RAG Pipeline (55,753+ files / 93.5 GB):
 * - Tier 1: Fast recursive directory tree scan, metadata capture & CIDCO category auto-tagging
 * - Tier 2: Resumable batch-of-20 text extraction for .docx, text-layer .pdf, and .xlsx/.csv
 */

/* eslint-disable no-restricted-globals */

const INDEX_DB_NAME = 'OfficeVaultArchiveIndexDB';
const INDEX_DB_VERSION = 1;
const STORE_FILES = 'files';

let libsLoaded = { mammoth: false, pdfjs: false, xlsx: false };

try {
  importScripts('https://cdn.jsdelivr.net/npm/mammoth@1.8.0/mammoth.browser.min.js');
  libsLoaded.mammoth = typeof mammoth !== 'undefined';
} catch (_) {}

try {
  importScripts('https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.min.js');
  if (typeof pdfjsLib !== 'undefined') {
    pdfjsLib.GlobalWorkerOptions.workerSrc =
      'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js';
    libsLoaded.pdfjs = true;
  }
} catch (_) {}

try {
  importScripts('https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js');
  libsLoaded.xlsx = typeof XLSX !== 'undefined';
} catch (_) {}

let db = null;
let rootDirHandle = null;
let isPaused = false;
let isRunningTier2 = false;
let priorityPrefix = '';
let stopRequested = false;

function openIndexDb() {
  if (db) return Promise.resolve(db);
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(INDEX_DB_NAME, INDEX_DB_VERSION);
    req.onupgradeneeded = (e) => {
      const database = e.target.result;
      if (!database.objectStoreNames.contains(STORE_FILES)) {
        const store = database.createObjectStore(STORE_FILES, { keyPath: 'path' });
        store.createIndex('category', 'category', { unique: false });
        store.createIndex('indexed', 'indexed', { unique: false });
      }
    };
    req.onsuccess = (e) => {
      db = e.target.result;
      resolve(db);
    };
    req.onerror = (e) => reject(e.target.error);
  });
}

function classifyCidcoCategory(path, fileName) {
  const combined = `${path} ${fileName}`;
  const lower = combined.toLowerCase();

  if (/[\u0900-\u097F]/.test(combined) || /(tippani|tipani|marathi|hindi)/.test(lower)) {
    return 'Marathi/Hindi Notings';
  }
  if (/(board|br[\s_-]?\d+|agenda|resolution)/.test(lower)) {
    return 'Board Notes';
  }
  if (/(approval|sanction|jmd|vcmd|\bmd\b)/.test(lower)) {
    return 'Approvals';
  }
  if (/(letter|corrigend|loa\b|allotment|offer)/.test(lower)) {
    return 'Letters & Corrigenda';
  }
  if (/(account|refund|emd|planning|udcpr|fsi|legal|writ|high court|waluj|building permission|\bcc\b|\boc\b)/.test(lower)) {
    return 'Accounts / Planning / Legal';
  }
  if (/(agreement|lease|\brti\b|right to information)/.test(lower)) {
    return 'Agreements & RTI';
  }
  return 'Office Notings';
}

function getExtension(name) {
  const idx = name.lastIndexOf('.');
  return idx >= 0 ? name.slice(idx + 1).toLowerCase() : '';
}

function isExtractableTextExt(ext) {
  return ['docx', 'pdf', 'xlsx', 'xls', 'csv', 'txt'].includes(ext);
}

function isImageOrScanExt(ext) {
  return ['jpg', 'jpeg', 'png', 'tif', 'tiff', 'webp'].includes(ext);
}

async function putBatch(records) {
  if (!records.length) return;
  const database = await openIndexDb();
  return new Promise((resolve, reject) => {
    const tx = database.transaction(STORE_FILES, 'readwrite');
    const store = tx.objectStore(STORE_FILES);
    for (const rec of records) {
      store.put(rec);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function getAllFileRecords() {
  const database = await openIndexDb();
  return new Promise((resolve, reject) => {
    const tx = database.transaction(STORE_FILES, 'readonly');
    const store = tx.objectStore(STORE_FILES);
    const req = store.getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}

async function getExistingRecordMap() {
  const all = await getAllFileRecords();
  const map = new Map();
  for (const r of all) {
    map.set(r.path, r);
  }
  return map;
}

/**
 * Tier 1: Fast directory tree walk + metadata + CIDCO category tagging
 */
async function runTier1Scan(dirHandle) {
  rootDirHandle = dirHandle;
  stopRequested = false;
  const existingMap = await getExistingRecordMap();

  const categoryCounts = {};
  let totalDiscovered = 0;
  let batch = [];

  async function walk(handle, currentPath) {
    if (stopRequested) return;
    try {
      for await (const [name, entry] of handle.entries()) {
        if (stopRequested) return;
        if (name.startsWith('.') || name.startsWith('~$')) continue;

        const relPath = currentPath ? `${currentPath}/${name}` : name;

        if (entry.kind === 'directory') {
          await walk(entry, relPath);
        } else if (entry.kind === 'file') {
          const ext = getExtension(name);
          const supported = isExtractableTextExt(ext) || isImageOrScanExt(ext) || ext === 'doc';
          if (!supported) continue;

          totalDiscovered++;
          const category = classifyCidcoCategory(relPath, name);
          categoryCounts[category] = (categoryCounts[category] || 0) + 1;

          const prev = existingMap.get(relPath);
          let size = prev ? prev.size : 0;
          let lastModified = prev ? prev.lastModified : 0;

          if (!prev) {
            try {
              const fileObj = await entry.getFile();
              size = fileObj.size;
              lastModified = fileObj.lastModified;
            } catch (_) {}
          }

          const record = {
            path: relPath,
            name,
            parentFolder: currentPath || '/',
            ext,
            size,
            lastModified,
            category,
            isImage: isImageOrScanExt(ext),
            extractable: isExtractableTextExt(ext),
            indexed: prev && prev.lastModified === lastModified ? Boolean(prev.indexed) : false,
            needsVision: prev ? Boolean(prev.needsVision) : isImageOrScanExt(ext),
            text: prev && prev.lastModified === lastModified ? prev.text || '' : ''
          };

          batch.push(record);
          if (batch.length >= 400) {
            await putBatch(batch);
            batch = [];
            self.postMessage({
              type: 'TIER1_PROGRESS',
              totalDiscovered,
              categoryCounts
            });
          }
        }
      }
    } catch (_) {
      // Skip locked/system subfolders gracefully
    }
  }

  await walk(dirHandle, '');
  if (batch.length > 0) {
    await putBatch(batch);
  }

  self.postMessage({
    type: 'TIER1_COMPLETE',
    totalDiscovered,
    categoryCounts
  });
}

async function resolveFileFromPath(relPath) {
  const parts = relPath.split('/').filter(Boolean);
  let curr = rootDirHandle;
  for (let i = 0; i < parts.length - 1; i++) {
    curr = await curr.getDirectoryHandle(parts[i]);
  }
  const fileHandle = await curr.getFileHandle(parts[parts.length - 1]);
  return fileHandle.getFile();
}

async function extractTextFromFile(file, ext) {
  if (ext === 'txt' || ext === 'csv') {
    const raw = await file.text();
    return { text: raw.slice(0, 12000), needsVision: false };
  }

  if (ext === 'docx' && libsLoaded.mammoth) {
    const buf = await file.arrayBuffer();
    const res = await mammoth.extractRawText({ arrayBuffer: buf });
    const txt = (res.value || '').trim();
    return { text: txt.slice(0, 12000), needsVision: txt.length < 20 };
  }

  if (ext === 'pdf' && libsLoaded.pdfjs) {
    const buf = await file.arrayBuffer();
    const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(buf) });
    const pdf = await loadingTask.promise;
    const maxPages = Math.min(pdf.numPages, 8);
    let combined = '';
    for (let p = 1; p <= maxPages; p++) {
      const page = await pdf.getPage(p);
      const tc = await page.getTextContent();
      const pageStr = tc.items.map((item) => item.str).join(' ');
      combined += pageStr + '\n';
    }
    const clean = combined.trim();
    // Scanned PDF detection: < 45 chars extracted across pages -> flag for Tier 3 On-Demand Vision
    const isScanned = clean.length < 45;
    return { text: clean.slice(0, 12000), needsVision: isScanned };
  }

  if ((ext === 'xlsx' || ext === 'xls') && libsLoaded.xlsx) {
    const buf = await file.arrayBuffer();
    const wb = XLSX.read(buf, { type: 'array' });
    let sheetText = '';
    for (const sheetName of wb.SheetNames.slice(0, 4)) {
      const sheet = wb.Sheets[sheetName];
      sheetText += `[Sheet: ${sheetName}]\n` + XLSX.utils.sheet_to_txt(sheet) + '\n';
    }
    return { text: sheetText.trim().slice(0, 12000), needsVision: false };
  }

  return { text: '', needsVision: ext === 'pdf' };
}

/**
 * Tier 2: Resumable Background Batch Extractor (20 files per batch)
 */
async function runTier2BatchLoop() {
  if (isRunningTier2 || !rootDirHandle) return;
  isRunningTier2 = true;

  try {
    const allRecords = await getAllFileRecords();
    const totalFiles = allRecords.length;
    let processedCount = allRecords.filter((r) => r.indexed || !r.extractable).length;

    let queue = allRecords.filter((r) => r.extractable && !r.indexed);

    // Prioritize matching subfolder if user set a priority folder
    if (priorityPrefix) {
      const prefLower = priorityPrefix.toLowerCase();
      queue.sort((a, b) => {
        const aMatch = a.path.toLowerCase().includes(prefLower) ? 0 : 1;
        const bMatch = b.path.toLowerCase().includes(prefLower) ? 0 : 1;
        return aMatch - bMatch;
      });
    }

    const BATCH_SIZE = 20;

    for (let i = 0; i < queue.length; i += BATCH_SIZE) {
      if (stopRequested) break;
      while (isPaused && !stopRequested) {
        await new Promise((r) => setTimeout(r, 350));
      }
      if (stopRequested) break;

      const slice = queue.slice(i, i + BATCH_SIZE);
      const updatedBatch = [];
      const searchDocs = [];

      for (const rec of slice) {
        try {
          const fileObj = await resolveFileFromPath(rec.path);
          const { text, needsVision } = await extractTextFromFile(fileObj, rec.ext);
          rec.text = text;
          rec.needsVision = needsVision;
          rec.indexed = true;
        } catch (_) {
          rec.indexed = true;
        }
        processedCount++;
        updatedBatch.push(rec);
        searchDocs.push({
          path: rec.path,
          name: rec.name,
          parentFolder: rec.parentFolder,
          category: rec.category,
          ext: rec.ext,
          needsVision: rec.needsVision,
          text: rec.text
        });
      }

      await putBatch(updatedBatch);

      self.postMessage({
        type: 'TIER2_BATCH',
        processedCount,
        totalFiles,
        searchDocs
      });

      // Yield briefly to keep workstation I/O responsive
      await new Promise((r) => setTimeout(r, 30));
    }

    self.postMessage({
      type: 'TIER2_COMPLETE',
      processedCount,
      totalFiles
    });
  } finally {
    isRunningTier2 = false;
  }
}

self.onmessage = async (e) => {
  const msg = e.data || {};
  if (msg.type === 'START_INDEXING' && msg.dirHandle) {
    isPaused = false;
    await runTier1Scan(msg.dirHandle);
    await runTier2BatchLoop();
  } else if (msg.type === 'PAUSE') {
    isPaused = true;
    self.postMessage({ type: 'PAUSED' });
  } else if (msg.type === 'RESUME') {
    isPaused = false;
    self.postMessage({ type: 'RESUMED' });
    if (!isRunningTier2 && rootDirHandle) {
      await runTier2BatchLoop();
    }
  } else if (msg.type === 'SET_PRIORITY') {
    priorityPrefix = (msg.prefix || '').trim();
  } else if (msg.type === 'STOP') {
    stopRequested = true;
  }
};
