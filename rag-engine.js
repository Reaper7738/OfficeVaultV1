/**
 * rag-engine.js
 * Folder-Aware Automatic Retrieval + Tab Case Lock + Follow-Up Edit Lock (Update 3):
 * - Auto-checks folder read permission via queryPermission() on unlock
 * - Detects case folders automatically (e.g., "Shamik CHS", "Shamik_CHS", "ShamikCHS")
 * - Pulls top 1-3 relevant files automatically from matched case folder + exact cross-folder matches
 * - Locks Follow-Up edit prompts ("make it short", etc.) to 0 fetched files
 * - Restricts Finalized Vault matching strictly to Title, Category & Subject/File No. headers
 * - Runs RAM-safe idle background header extraction for small text PDFs (< 1.5 MB)
 */

(function (global) {
  'use strict';

  const INDEX_DB_NAME = 'OfficeVaultCatalogDB_v2';
  const STORE_FILES = 'file_catalog';
  const STORE_HANDLES = 'dir_handles';
  const MAX_PDF_ENRICH_BYTES = 1500000;
  const PDF_ENRICH_BATCH = 20;

  // Generic words excluded from triggering standalone matches or case folders
  const ADMIN_STOP_WORDS = new Set([
    'draft', 'drafts', 'final', 'finalized', 'modification', 'modified', 'revised', 'copy',
    'cidco', 'note', 'notes', 'noting', 'notings', 'letter', 'letters', 'memo', 'corrigendum',
    'submitted', 'submission', 'approval', 'approved', 'sanction', 'sanctioned', 'forward',
    'forwarded', 'forwarding', 'commercial', 'marketing', 'department', 'dept', 'section',
    'branch', 'officer', 'manager', 'assistant', 'honble', 'hon', 'jmd', 'vc', 'md', 'amo', 'mm',
    'sir', 'madam', 'dated', 'date', 'subject', 'sub', 'reference', 'references', 'ref',
    'file', 'files', 'no', 'nos', 'plot', 'plots', 'pl', 'sector', 'sec', 'node', 'scheme',
    'area', 'sqm', 'sqmtrs', 'sqmtr', 'please', 'kind', 'kindly', 'perusal', 'consideration',
    'office', 'head', 'bhavan', 'mumbai', 'navi', 'belapur', 'cbd', 'ltd', 'limited', 'pvt',
    'llp', 'co', 'corp', 'corporation', 'kharghar', 'ulwe', 'taloja', 'kamothe', 'kalamboli',
    'panvel', 'dronagiri', 'vashi', 'nerul', 'airoli', 'koparkhairane', 'ghansoli', 'rabale',
    'sanpada', 'juinagar', 'seawoods', 'pushpak', 'karanjade', 'bamandongri', 'kharkopar',
    'allotment', 'allottee', 'transfer', 'lease', 'deed', 'extension', 'time', 'premium',
    'refund', 'demand', 'payment', 'paid', 'challan', 'receipt', 'amount', 'interest', 'balance',
    'application', 'applicant', 'party', 'society', 'chs', 'coop', 'housing', 'builders',
    'developers', 'infra', 'infrastructure', 'properties', 'enterprises', 'associates',
    'construction', 'report', 'valuation', 'account', 'accounts', 'planning', 'legal',
    'engineering', 'survey', 'board', 'resolution', 'policy', 'circular', 'agreement', 'noc',
    'emd', 'tender', 'bidder', 'auction', 'highest', 'offer', 'reg', 'regarding', 'respect',
    'communication', 'received', 'complaining', 'complaint', 'irregular', 'cancel', 'cancelled',
    'cancellation', 'instalment', 'installment', 'request', 'reply', 'affidavit', 'writ',
    'court', 'case', 'cases', 'matter', 'issue', 'action', 'decision', 'proposal', 'proposed',
    'recommended', 'recommendation', 'pending', 'earlier', 'previous', 'present', 'current',
    'fresh', 'new', 'old', 'total', 'difference', 'calculation', 'calculated', 'figure',
    'figures', 'record', 'records', 'sheet', 'sheets', 'page', 'pages', 'correspondence',
    'summary', 'summarize', 'detail', 'details', 'detailed', 'short', 'shorter', 'shorten',
    'crisp', 'brief', 'concise', 'length', 'longer', 'expand', 'elaborate', 'rewrite',
    'rephrase', 'revise', 'polish', 'improve', 'format', 'formatting', 'layout', 'clean',
    'proper', 'official', 'formal', 'simple', 'plain', 'clear', 'clarity', 'tone', 'polite',
    'strict', 'strong', 'make', 'keep', 'give', 'provide', 'write', 'create', 'prepare',
    'change', 'changes', 'replace', 'remove', 'delete', 'drop', 'include', 'mention', 'update',
    'correct', 'correction', 'mistake', 'error', 'typo', 'grammar', 'spelling', 'sentence',
    'paragraph', 'para', 'clause', 'point', 'points', 'line', 'lines', 'word', 'words', 'bullet',
    'table', 'translate', 'marathi', 'hindi', 'english', 'bilingual', 'same', 'above', 'below',
    'hereby', 'thereof', 'herein', 'thereby', 'further', 'already', 'still', 'again', 'also',
    'only', 'just', 'more', 'less', 'very', 'good', 'better', 'best', 'check', 'verify', 'find',
    'look', 'refer', 'fetch', 'pull', 'open', 'read', 'send', 'sent', 'take', 'taken', 'made',
    'done', 'given', 'kept', 'held', 'due', 'nil', 'part', 'full', 'first', 'second', 'third',
    'fourth', 'fifth', 'last', 'next', 'other', 'another', 'both', 'each', 'every', 'such',
    'said', 'this', 'that', 'these', 'those', 'with', 'from', 'into', 'upon', 'under', 'over',
    'between', 'through', 'against', 'during', 'before', 'after', 'within', 'without', 'since',
    'until', 'while', 'where', 'which', 'whose', 'whom', 'about', 'would', 'could', 'should',
    'shall', 'might', 'have', 'has', 'had', 'been', 'being', 'were', 'was', 'are', 'and', 'for',
    'not', 'but', 'our', 'your', 'their', 'its', 'the', 'order', 'orders', 'examine', 'attached',
    'document', 'image', 'extract', 'exact', 'number', 'notations', 'remarks', 'chronological',
    'preserving', 'hierarchy', 'using', 'based', 'want', 'need', 'help', 'like', 'know', 'show',
    'mentioned', 'referred', 'enclosed', 'appropriate', 'competent', 'authority', 'necessary',
    'required', 'inform', 'intimate', 'direct', 'directed', 'issued', 'whether', 'however',
    'therefore', 'accordingly', 'today', 'tomorrow', 'yesterday', 'year', 'month', 'week',
    'days', 'day', 'bearing', 'dated', 'pertaining', 'concerning', 'making', 'taking', 'giving',
    '2018', '2019', '2020', '2021', '2022', '2023', '2024', '2025', '2026', '2027', '2028'
  ]);

  const GENERIC_FOLDER_WORDS = new Set([
    ...ADMIN_STOP_WORDS,
    'latest', 'data', 'backup', 'archive', 'misc', 'general', 'common', 'others', 'other',
    'temp', 'scan', 'scans', 'scanned', 'pdf', 'pdfs', 'doc', 'docs', 'docx', 'excel',
    'xlsx', 'folder', 'template', 'templates', 'sample', 'samples', 'master', 'all', 'main',
    'work', 'working', 'personal', 'important', 'imp', 'old', 'new', 'miscellenous', 'miscellaneous'
  ]);

  class LocalRagEngine {
    constructor() {
      this.db = null;
      this.dirHandle = null;
      this.catalogMap = new Map();
      this.folderGroups = new Map(); // folderPath -> [records]
      this.worker = null;
      this.workerEventHandler = null;
      this.priorityFolder = '';
      this.isEnrichingPdfs = false;
      this.isPdfEnrichPaused = false;
    }

    async init() {
      this.db = await new Promise((resolve, reject) => {
        const req = indexedDB.open(INDEX_DB_NAME, 1);
        req.onupgradeneeded = (e) => {
          const db = e.target.result;
          if (!db.objectStoreNames.contains(STORE_FILES)) {
            db.createObjectStore(STORE_FILES, { keyPath: 'path' });
          }
          if (!db.objectStoreNames.contains(STORE_HANDLES)) {
            db.createObjectStore(STORE_HANDLES, { keyPath: 'id' });
          }
        };
        req.onsuccess = (e) => resolve(e.target.result);
        req.onerror = (e) => reject(e.target.error);
      });
    }

    setWorkerEventHandler(fn) {
      this.workerEventHandler = fn;
    }

    _notify(msg) {
      if (typeof this.workerEventHandler === 'function') {
        this.workerEventHandler(msg);
      }
    }

    setPriorityFolder(folderKeyword) {
      this.priorityFolder = (folderKeyword || '').trim();
    }

    async _loadSavedHandleRecord() {
      if (!this.db) await this.init();
      return new Promise((resolve) => {
        const tx = this.db.transaction(STORE_HANDLES, 'readonly');
        const req = tx.objectStore(STORE_HANDLES).get('primary_archive');
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => resolve(null);
      });
    }

    async loadSavedDirectoryHandle() {
      const rec = await this._loadSavedHandleRecord();
      return rec?.handle || null;
    }

    async _saveDirectoryHandle(handle, scanCompleted = false) {
      if (!handle) return;
      return new Promise((resolve, reject) => {
        const tx = this.db.transaction(STORE_HANDLES, 'readwrite');
        tx.objectStore(STORE_HANDLES).put({
          id: 'primary_archive',
          handle,
          scanCompleted: Boolean(scanCompleted)
        });
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    }

    _addRecordToFolderGroup(rec) {
      const folder = rec.folder || '';
      if (!folder) return;
      let list = this.folderGroups.get(folder);
      if (!list) {
        list = [];
        this.folderGroups.set(folder, list);
      }
      const existingIdx = list.findIndex((x) => x.path === rec.path);
      if (existingIdx >= 0) list[existingIdx] = rec;
      else list.push(rec);
    }

    async hydrateSearchIndexFromIndexedDb() {
      if (!this.db) await this.init();
      this.catalogMap.clear();
      this.folderGroups.clear();

      return new Promise((resolve) => {
        const tx = this.db.transaction(STORE_FILES, 'readonly');
        const store = tx.objectStore(STORE_FILES);
        const req = store.openCursor();

        req.onsuccess = (e) => {
          const cursor = e.target.result;
          if (cursor) {
            const rec = cursor.value;
            this.catalogMap.set(rec.path, rec);
            this._addRecordToFolderGroup(rec);
            cursor.continue();
          } else {
            resolve(this.catalogMap.size);
          }
        };
        req.onerror = () => resolve(this.catalogMap.size);
      });
    }

    async _upsertCatalogBatch(records) {
      if (!records || records.length === 0) return;
      for (const r of records) {
        this.catalogMap.set(r.path, r);
        this._addRecordToFolderGroup(r);
      }

      return new Promise((resolve, reject) => {
        const tx = this.db.transaction(STORE_FILES, 'readwrite');
        const store = tx.objectStore(STORE_FILES);
        for (const r of records) {
          store.put(r);
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    }

    async clearStoredFolderData() {
      this.pausePdfEnrichment();
      if (this.worker) {
        this.worker.postMessage({ type: 'ABORT' });
        this.worker.terminate();
        this.worker = null;
      }
      this.dirHandle = null;
      this.catalogMap.clear();
      this.folderGroups.clear();

      return new Promise((resolve, reject) => {
        const tx = this.db.transaction([STORE_FILES, STORE_HANDLES], 'readwrite');
        tx.objectStore(STORE_FILES).clear();
        tx.objectStore(STORE_HANDLES).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    }

    /**
     * Checks whether Chrome/Edge already holds granted read permission so tab reopens
     * skip manual Reconnect clicks automatically.
     */
    async tryAutoReconnectIfGranted() {
      const savedRec = await this._loadSavedHandleRecord();
      const saved = savedRec?.handle;
      if (!saved || typeof saved.queryPermission !== 'function') {
        return { status: 'none' };
      }

      try {
        const perm = await saved.queryPermission({ mode: 'read' });
        if (perm === 'granted') {
          this.dirHandle = saved;
          if (savedRec.scanCompleted && this.catalogMap.size > 0) {
            this._notify({
              type: 'TIER2_COMPLETE',
              processedCount: this.catalogMap.size,
              totalFiles: this.catalogMap.size
            });
            this.startIdlePdfHeaderEnrichment();
            return { status: 'ready', name: saved.name };
          }
          this._startIndexingWorker(saved);
          return { status: 'scanning', name: saved.name };
        }
        return { status: 'prompt', name: saved.name };
      } catch (_) {
        return { status: 'prompt', name: saved.name };
      }
    }

    async connectNewFolder() {
      if (!window.showDirectoryPicker) {
        throw new Error('This browser does not support File System Access API. Please use Chrome or Edge.');
      }
      const handle = await window.showDirectoryPicker({ mode: 'read' });
      this.dirHandle = handle;
      await this._saveDirectoryHandle(handle, false);
      this._startIndexingWorker(handle);
      return handle;
    }

    async reconnectSavedFolder() {
      const savedRec = await this._loadSavedHandleRecord();
      const saved = savedRec?.handle;
      if (!saved) throw new Error('No previously linked folder found.');

      const perm = await saved.requestPermission({ mode: 'read' });
      if (perm !== 'granted') {
        throw new Error('Folder read permission was not granted.');
      }

      this.dirHandle = saved;

      if (savedRec.scanCompleted && this.catalogMap.size > 0) {
        this._notify({
          type: 'TIER2_COMPLETE',
          processedCount: this.catalogMap.size,
          totalFiles: this.catalogMap.size
        });
        this.startIdlePdfHeaderEnrichment();
        return saved;
      }

      this._startIndexingWorker(saved);
      return saved;
    }

    _startIndexingWorker(handle) {
      this.pausePdfEnrichment();
      if (this.worker) {
        this.worker.postMessage({ type: 'ABORT' });
        this.worker.terminate();
      }

      const existingSigMap = {};
      for (const [path, rec] of this.catalogMap.entries()) {
        existingSigMap[path] = `${rec.size}_${rec.lastModified}`;
      }

      this.worker = new Worker('./indexer.worker.js');
      this.worker.onmessage = async (e) => {
        const msg = e.data || {};
        if (msg.type === 'TIER2_BATCH' && Array.isArray(msg.records) && msg.records.length > 0) {
          await this._upsertCatalogBatch(msg.records);
        }
        if (msg.type === 'TIER2_COMPLETE' && this.dirHandle) {
          await this._saveDirectoryHandle(this.dirHandle, true);
          this._notify(msg);
          this.startIdlePdfHeaderEnrichment();
          return;
        }
        this._notify(msg);
      };

      this.worker.postMessage({
        type: 'START_SCAN',
        dirHandle: handle,
        existingSigMap,
        priorityFolder: this.priorityFolder
      });
    }

    pauseIndexing() {
      if (this.worker) this.worker.postMessage({ type: 'PAUSE' });
      this.pausePdfEnrichment();
    }

    resumeIndexing() {
      if (this.worker) this.worker.postMessage({ type: 'RESUME' });
      this.isPdfEnrichPaused = false;
      this.startIdlePdfHeaderEnrichment();
    }

    pausePdfEnrichment() {
      this.isPdfEnrichPaused = true;
    }

    /**
     * RAM-safe background header extraction for small text-based PDFs (< 1.5 MB).
     * Processes 1 PDF at a time with yields, destroys PDF instances immediately,
     * and pauses automatically whenever the vault locks.
     */
    async startIdlePdfHeaderEnrichment() {
      if (
        this.isEnrichingPdfs ||
        this.isPdfEnrichPaused ||
        !this.dirHandle ||
        typeof pdfjsLib === 'undefined'
      ) {
        return;
      }

      const pending = [];
      for (const rec of this.catalogMap.values()) {
        if (rec.ext === 'pdf' && rec.size <= MAX_PDF_ENRICH_BYTES && !rec.pdfChecked) {
          pending.push(rec);
        }
      }

      if (pending.length === 0) {
        this._notify({ type: 'PDF_ENRICH_COMPLETE', done: 0, total: 0 });
        return;
      }

      this.isEnrichingPdfs = true;
      let done = 0;
      let batch = [];

      try {
        for (const rec of pending) {
          if (this.isPdfEnrichPaused || !this.dirHandle || !global.OfficeCryptoVault?.isUnlocked) {
            break;
          }

          let headerSnippet = rec.headerSnippet || '';
          try {
            const file = await this.getFileObjectByPath(rec.path);
            const buf = new Uint8Array(await file.arrayBuffer());
            const task = pdfjsLib.getDocument({ data: buf });
            const pdf = await task.promise;
            const maxPages = Math.min(pdf.numPages, 2);
            const parts = [];
            for (let p = 1; p <= maxPages; p++) {
              const page = await pdf.getPage(p);
              const tc = await page.getTextContent();
              parts.push(tc.items.map((i) => i.str).join(' '));
              page.cleanup();
            }
            const joined = parts.join('\n').replace(/\s+/g, ' ').trim();
            if (joined.length > 30) {
              headerSnippet = joined.slice(0, 1800);
            }
            await pdf.cleanup();
            await pdf.destroy();
          } catch (_) {}

          const updated = { ...rec, headerSnippet, pdfChecked: true };
          batch.push(updated);
          done++;

          if (batch.length >= PDF_ENRICH_BATCH) {
            await this._upsertCatalogBatch(batch);
            batch = [];
            this._notify({ type: 'PDF_ENRICH_PROGRESS', done, total: pending.length });
          }

          await new Promise((r) => setTimeout(r, 220));
        }

        if (batch.length > 0) {
          await this._upsertCatalogBatch(batch);
        }

        if (!this.isPdfEnrichPaused && global.OfficeCryptoVault?.isUnlocked) {
          this._notify({ type: 'PDF_ENRICH_COMPLETE', done, total: pending.length });
        }
      } finally {
        this.isEnrichingPdfs = false;
      }
    }

    searchCatalogByFilename(query, limit = 40) {
      const q = (query || '').toLowerCase().trim();
      const results = [];
      for (const rec of this.catalogMap.values()) {
        if (!q || rec.name.toLowerCase().includes(q) || rec.folder.toLowerCase().includes(q)) {
          results.push(rec);
          if (results.length >= limit) break;
        }
      }
      return results;
    }

    /**
     * Extracts structured case entities (fileNos, plotCodes, sectorCodes, schemeCodes,
     * normalized casePhrases like "shamikchs", and distinctive party names).
     * Never keeps stray bare digits or generic English verbs/adjectives.
     */
    extractStructuredEntities(rawText, extraEntities = null) {
      const text = String(rawText || '');
      const textLower = text.toLowerCase();

      const fileNos = new Set();
      const plotCodes = new Set();
      const sectorCodes = new Set();
      const schemeCodes = new Set();
      const casePhrases = new Set();
      const distinctiveTerms = new Set();

      // 1. Slash-based File Nos / Tender / RFP / CA / EOI / WP codes (excluding pure dd/mm/yyyy dates)
      const slashMatches = textLower.match(/\b[a-z0-9()\-]{1,14}(?:\/[a-z0-9()\-]{1,14})+\b/g) || [];
      for (const m of slashMatches) {
        if (/^\d{1,2}\/\d{1,2}\/\d{2,4}$/.test(m)) continue;
        if (!/[a-z]/.test(m)) continue; // require at least one letter so pure numeric dates/ratios are skipped
        if (m.length >= 5) fileNos.add(m.replace(/[.,;]+$/, ''));
      }

      const wpMatches = textLower.match(/\b(?:wp|w\.p\.|pil|ao|fa|suit|case)\s*(?:no\.?)?\s*(\d{2,6}(?:\s*(?:of|\/)\s*\d{4})?)\b/g) || [];
      for (const m of wpMatches) fileNos.add(m.replace(/\s+/g, ' ').trim());

      const caMatches = textLower.match(/\bc\.?\s*a\.?\s*(?:no\.?)?\s*([0-9a-z\-/()]{4,22})/g) || [];
      for (const m of caMatches) fileNos.add(m.replace(/\s+/g, ' ').trim());

      // 2. Explicit Plot No. & Sector pairs
      let pm;
      const plotRx = /\b(?:plot|pl\.?)\s*(?:no\.?|nos\.?)?\s*[:\-]?\s*([a-z0-9]{1,4}(?:[\-/][a-z0-9]{1,4})?)\b/gi;
      while ((pm = plotRx.exec(text)) !== null) {
        const code = pm[1].toLowerCase();
        if (!/^(no|nos|is|of|in|at|to|on|as|and|the|for)$/.test(code)) {
          plotCodes.add(code);
        }
      }

      let sm;
      const secRx = /\b(?:sector|sec\.?)\s*(?:no\.?)?\s*[:\-]?\s*([0-9]{1,3}[a-z]?(?:[\-/][0-9]{1,3}[a-z]?)?)\b/gi;
      while ((sm = secRx.exec(text)) !== null) {
        sectorCodes.add(sm[1].toLowerCase());
      }

      // Hyphenated alphanumeric plot codes (e.g., B-2, A-14, G-102), skipping common hyphenated words/dates
      const hyphMatches = textLower.match(/\b(?:[a-z]{1,2}\-\d{1,4}[a-z]?|\d{1,3}[a-z]\-\d{1,3})\b/g) || [];
      for (const h of hyphMatches) {
        if (!/^(e\-|co\-|re\-|ex\-|no\-)/.test(h)) plotCodes.add(h);
      }

      // 3. Scheme / Project codes (secondary qualifier, never matches alone)
      const knownSchemes = ['budp', 'pmay', 'ews', 'lig', 'mig', 'hig', 'ges', 'nmmc', 'midc', 'mhada'];
      for (const sc of knownSchemes) {
        if (this._matchesWholeToken(textLower, sc)) schemeCodes.add(sc);
      }

      // 4. Compound Society / Party Phrases (e.g., "Shamik CHS", "Aakar Astron")
      let cm;
      const chsRx = /\b([a-z][a-z0-9]{2,20})\s+(?:chs|chsc|co-?op|society|ltd|llp|pvt|builders|developers|enterprises|associates|infra)\b/gi;
      while ((cm = chsRx.exec(text)) !== null) {
        const core = cm[1].toLowerCase();
        if (!ADMIN_STOP_WORDS.has(core)) {
          distinctiveTerms.add(core);
          casePhrases.add(`${core}chs`);
          casePhrases.add(core);
        }
      }

      // 5. Distinctive single terms (>= 4 alpha chars, strictly non-stop-word, non-numeric)
      const wordTokens = textLower
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter((t) => /^[a-z][a-z0-9]{3,}$/.test(t) && !ADMIN_STOP_WORDS.has(t));

      for (const tok of wordTokens) {
        distinctiveTerms.add(tok);
      }

      // 6. Merge structured identifiers extracted directly from pasted noting photo
      if (extraEntities && typeof extraEntities === 'object') {
        if (extraEntities.fileNo && String(extraEntities.fileNo).length >= 5) {
          const fn = String(extraEntities.fileNo).toLowerCase().trim();
          if (fn !== 'none') fileNos.add(fn);
        }
        if (extraEntities.plotNo && String(extraEntities.plotNo).toLowerCase() !== 'none') {
          plotCodes.add(String(extraEntities.plotNo).toLowerCase().trim());
        }
        if (extraEntities.sector && String(extraEntities.sector).toLowerCase() !== 'none') {
          sectorCodes.add(String(extraEntities.sector).toLowerCase().replace(/sector|sec\.?/gi, '').trim());
        }
        if (extraEntities.schemeCode && String(extraEntities.schemeCode).toLowerCase() !== 'none') {
          const sc = String(extraEntities.schemeCode).toLowerCase().trim();
          if (sc.length >= 3) schemeCodes.add(sc);
        }
        if (extraEntities.partyOrSocietyName && String(extraEntities.partyOrSocietyName).toLowerCase() !== 'none') {
          const pName = String(extraEntities.partyOrSocietyName).trim();
          const norm = pName.toLowerCase().replace(/[^a-z0-9]/g, '');
          if (norm.length >= 4 && !GENERIC_FOLDER_WORDS.has(norm)) {
            casePhrases.add(norm);
          }
          const sub = this.extractStructuredEntities(pName);
          sub.distinctiveTerms.forEach((t) => distinctiveTerms.add(t));
          sub.casePhrases.forEach((c) => casePhrases.add(c));
        }
      }

      return {
        fileNos: Array.from(fileNos),
        plotCodes: Array.from(plotCodes),
        sectorCodes: Array.from(sectorCodes),
        schemeCodes: Array.from(schemeCodes),
        casePhrases: Array.from(casePhrases),
        distinctiveTerms: Array.from(distinctiveTerms)
      };
    }

    hasMeaningfulEntities(entities) {
      return (
        entities.fileNos.length > 0 ||
        (entities.plotCodes.length > 0 && (entities.sectorCodes.length > 0 || entities.distinctiveTerms.length > 0)) ||
        entities.casePhrases.length > 0 ||
        entities.distinctiveTerms.length > 0
      );
    }

    hasNewCaseEntities(promptEntities, lockedCase) {
      if (!lockedCase) return this.hasMeaningfulEntities(promptEntities);
      const known = new Set((lockedCase.entities || []).map((e) => e.toLowerCase()));

      for (const fn of promptEntities.fileNos) {
        if (!known.has(fn)) return true;
      }
      for (const cp of promptEntities.casePhrases) {
        if (!known.has(cp)) return true;
      }
      for (const pc of promptEntities.plotCodes) {
        if (!known.has(pc) && (promptEntities.sectorCodes.length > 0 || promptEntities.distinctiveTerms.length > 0)) {
          return true;
        }
      }
      for (const dt of promptEntities.distinctiveTerms) {
        if (!known.has(dt) && dt.length >= 5) return true;
      }
      return false;
    }

    isWithinCaseLookup(promptText, lockedCase) {
      if (!lockedCase || !lockedCase.folderPath) return false;
      const t = String(promptText || '').toLowerCase();
      return /\b(check|find|look\s*up|refer|fetch|pull|from\s+(?:the\s+)?folder|from\s+archive|in\s+(?:the\s+)?folder|in\s+this\s+case|accounts?\s+memo|accounts?\s+note|accounts?\s+pdf|planning\s+report|legal\s+opinion|scan|receipt|challan|original\s+letter|earlier\s+letter|previous\s+note)\b/.test(
        t
      );
    }

    isFollowUpEditPrompt(promptText, session) {
      if (!session || !Array.isArray(session.messages) || session.messages.length < 2) {
        return false;
      }
      const hasAssistantDraft = session.messages.some((m) => m.role === 'assistant');
      if (!hasAssistantDraft) return false;

      const t = String(promptText || '').toLowerCase().trim();
      const entities = this.extractStructuredEntities(promptText);
      if (this.hasNewCaseEntities(entities, session.lockedCase)) {
        return false;
      }

      const editIntentRx = /\b(short|shorter|shorten|concise|brief|crisp|summar|rewrite|rephrase|revise|edit|modify|tweak|polish|improve|fix|correct|grammar|spell|tone|formal|polite|translate|marathi|hindi|english|para|paragraph|line|lines|sentence|bullet|table|format|layout|signature|closing|subject|trim|cut|condense|reduce|expand|elaborate|lengthen|add|remove|delete|drop|change|replace|swap|update|above|this\s+draft|same\s+case|same\s+note|same\s+letter|same\s+file|keep\s+it|make\s+it|give\s+in|convert)\b/;
      if (editIntentRx.test(t)) return true;

      const wordCount = t.split(/\s+/).filter(Boolean).length;
      return wordCount <= 14 && !this.hasMeaningfulEntities(entities);
    }

    _matchesWholeToken(haystackLower, token) {
      const escaped = String(token || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const rx = new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, 'i');
      return rx.test(haystackLower);
    }

    _normalizeBaseDocumentKey(fileName) {
      return String(fileName || '')
        .toLowerCase()
        .replace(/\.[a-z0-9]+$/, '')
        .replace(/\b\d{1,2}[.\-/]\d{1,2}[.\-/]\d{2,4}\b/g, '')
        .replace(/\b(final|draft|modified|modification|revised|copy|v\d+)\b/g, '')
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();
    }

    _isGenericFolderSegment(segment) {
      const words = String(segment || '')
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter(Boolean);
      if (words.length === 0) return true;
      return words.every((w) => /^\d{2,4}$/.test(w) || GENERIC_FOLDER_WORDS.has(w));
    }

    _rankFilesInsideCaseFolder(records, entities) {
      return [...records]
        .map((rec) => {
          const nameLower = rec.name.toLowerCase();
          const hdrLower = (rec.headerSnippet || rec.snippet || '').slice(0, 900).toLowerCase();
          let rank = 0;

          for (const fn of entities.fileNos) {
            if (nameLower.includes(fn) || hdrLower.includes(fn)) rank += 25;
          }
          for (const pc of entities.plotCodes) {
            if (this._matchesWholeToken(nameLower, pc) || this._matchesWholeToken(hdrLower, pc)) rank += 18;
          }
          for (const sc of entities.schemeCodes) {
            if (this._matchesWholeToken(nameLower, sc)) rank += 8;
          }
          if (/\b(note|noting|draft|account|accounts|refund|letter|final|approval|memo)\b/.test(nameLower)) {
            rank += 10;
          }
          if (rec.ext === 'docx') rank += 7;
          else if (rec.ext === 'pdf') rank += 6;
          else if (rec.ext === 'xlsx' || rec.ext === 'xls' || rec.ext === 'csv') rank += 5;

          const recencyDays = (Date.now() - (rec.lastModified || 0)) / 86400000;
          if (recencyDays >= 0 && recencyDays < 365) rank += Math.round((365 - recencyDays) / 60);

          return {
            ...rec,
            sourceType: 'LOCAL_ARCHIVE',
            fromMatchedFolder: true,
            score: 40 + rank,
            needsVision: ['pdf', 'jpg', 'jpeg', 'png', 'webp', 'tif', 'tiff'].includes(rec.ext)
          };
        })
        .sort((a, b) => b.score - a.score || (b.lastModified || 0) - (a.lastModified || 0));
    }

    /**
     * Folder-Aware Automatic 0-to-3 Retrieval:
     * Returns { candidates: [...], matchedCase: { folderPath, folderLabel, entities } | null }
     */
    retrieveCandidates({
      queryText,
      extraEntities = null,
      finalizedReferences = [],
      pinnedArchivePaths = [],
      lockedCase = null,
      forceFolderOnly = false
    }) {
      const pinnedSet = new Set(pinnedArchivePaths || []);
      const results = [];

      for (const pPath of pinnedSet) {
        const rec = this.catalogMap.get(pPath);
        if (rec) {
          results.push({
            ...rec,
            sourceType: 'LOCAL_ARCHIVE',
            score: 999,
            isPinned: true,
            needsVision: ['pdf', 'jpg', 'jpeg', 'png', 'webp', 'tif', 'tiff'].includes(rec.ext)
          });
        }
      }

      const entities = this.extractStructuredEntities(queryText, extraEntities);

      // Mode A: Explicit follow-up lookup strictly inside tab's locked case folder
      if (forceFolderOnly && lockedCase?.folderPath) {
        const folderRecords = this.folderGroups.get(lockedCase.folderPath) || [];
        const ranked = this._rankFilesInsideCaseFolder(folderRecords, entities);
        for (const item of ranked) {
          if (pinnedSet.has(item.path)) continue;
          results.push(item);
          if (results.length >= 3) break;
        }
        return { candidates: results.slice(0, 3), matchedCase: lockedCase };
      }

      if (!this.hasMeaningfulEntities(entities)) {
        return { candidates: results.slice(0, 3), matchedCase: null };
      }

      const allEntityList = [
        ...entities.fileNos,
        ...entities.casePhrases,
        ...entities.plotCodes,
        ...entities.sectorCodes,
        ...entities.schemeCodes,
        ...entities.distinctiveTerms
      ];

      // 1. Score Case Folders automatically (matches "Shamik CHS", "Shamik_CHS", "ShamikCHS")
      let bestFolder = null;
      let bestFolderScore = 0;

      for (const [folderPath, records] of this.folderGroups.entries()) {
        if (!records || records.length === 0) continue;

        const segments = folderPath.split('/').filter(Boolean);
        // Evaluate deepest 2 non-generic segments (most specific case folder wins)
        const candidateSegs = segments.slice(-2);

        for (let i = candidateSegs.length - 1; i >= 0; i--) {
          const seg = candidateSegs[i];
          if (this._isGenericFolderSegment(seg)) continue;

          const segLower = seg.toLowerCase();
          const segNorm = segLower.replace(/[^a-z0-9]/g, '');
          if (segNorm.length < 4) continue;

          let fScore = 0;
          let matchedStrong = false;

          for (const cp of entities.casePhrases) {
            if (cp.length >= 4 && (segNorm === cp || segNorm.includes(cp))) {
              fScore += cp.endsWith('chs') ? 38 : 26;
              matchedStrong = true;
            }
          }
          for (const dt of entities.distinctiveTerms) {
            if (dt.length >= 5 && (this._matchesWholeToken(segLower, dt) || segNorm.includes(dt))) {
              fScore += 24;
              matchedStrong = true;
            }
          }
          for (const fn of entities.fileNos) {
            if (segLower.includes(fn)) {
              fScore += 30;
              matchedStrong = true;
            }
          }
          let plotHit = false;
          for (const pc of entities.plotCodes) {
            if (this._matchesWholeToken(segLower, pc)) {
              fScore += 14;
              plotHit = true;
            }
          }
          let secHit = false;
          for (const sc of entities.sectorCodes) {
            if (this._matchesWholeToken(segLower, sc)) {
              fScore += 10;
              secHit = true;
            }
          }
          if (plotHit && secHit) matchedStrong = true;

          // Skip oversized bucket folders unless exact compound case phrase matched
          if (records.length > 120 && fScore < 35) continue;

          if (matchedStrong && fScore >= 24 && fScore > bestFolderScore) {
            bestFolderScore = fScore;
            bestFolder = {
              folderPath,
              folderLabel: seg,
              records
            };
          }
        }
      }

      // 2. Score Finalized Vault Drafts STRICTLY on Title + Category + Subject/File No. headers
      const vaultMatches = [];
      for (const fin of finalizedReferences) {
        const subjectHdr = global.OfficeCidcoBrain
          ? global.OfficeCidcoBrain.extractSubjectHeader(fin.content)
          : String(fin.content || '').slice(0, 300);
        const hay = `${fin.title} ${fin.category} ${subjectHdr}`.toLowerCase();

        let vScore = 0;
        let hits = 0;
        let exactIdHit = false;

        for (const fn of entities.fileNos) {
          if (hay.includes(fn)) {
            vScore += 28;
            hits += 2;
            exactIdHit = true;
          }
        }
        for (const cp of entities.casePhrases) {
          if (cp.length >= 5 && hay.replace(/[^a-z0-9]/g, '').includes(cp)) {
            vScore += 22;
            hits += 2;
            exactIdHit = true;
          }
        }
        let vPlot = false;
        for (const pc of entities.plotCodes) {
          if (this._matchesWholeToken(hay, pc)) {
            vScore += 14;
            hits++;
            vPlot = true;
          }
        }
        let vSec = false;
        for (const sc of entities.sectorCodes) {
          if (this._matchesWholeToken(hay, sc)) {
            vScore += 8;
            vSec = true;
          }
        }
        if (vPlot && vSec) exactIdHit = true;

        for (const dt of entities.distinctiveTerms) {
          if (this._matchesWholeToken(hay, dt)) {
            vScore += 10;
            hits++;
          }
        }
        for (const sch of entities.schemeCodes) {
          if (this._matchesWholeToken(hay, sch)) {
            vScore += 7;
            hits++;
          }
        }

        // Strict gate: zero blind bonus; require exact ID hit OR >= 2 distinctive subject hits
        if (exactIdHit || (hits >= 2 && vScore >= 20)) {
          vaultMatches.push({
            path: `vault://${fin.id}`,
            name: fin.title,
            category: fin.category,
            ext: 'vault',
            headerSnippet: fin.content,
            sourceType: 'FINALIZED_VAULT',
            score: vScore,
            lastModified: Date.parse(fin.savedAt || '') || 0,
            needsVision: false
          });
        }
      }
      vaultMatches.sort((a, b) => b.score - a.score);

      // 3. Score individual files outside the matched folder (filename + folder + compact headerSnippet only)
      const outsideMatches = [];
      for (const rec of this.catalogMap.values()) {
        if (pinnedSet.has(rec.path)) continue;
        if (bestFolder && rec.folder === bestFolder.folderPath) continue;

        const nameLower = rec.name.toLowerCase();
        const folderLower = rec.folder.toLowerCase();
        const hdrLower = (rec.headerSnippet || rec.snippet || '').slice(0, 900).toLowerCase();

        let score = 0;
        let hits = 0;
        let hasExactId = false;

        for (const fn of entities.fileNos) {
          if (nameLower.includes(fn) || folderLower.includes(fn) || hdrLower.includes(fn)) {
            score += 26;
            hits += 2;
            hasExactId = true;
          }
        }

        let plotHit = false;
        let secHit = false;
        for (const pc of entities.plotCodes) {
          if (this._matchesWholeToken(nameLower, pc) || this._matchesWholeToken(hdrLower, pc)) {
            score += 14;
            hits++;
            plotHit = true;
          }
        }
        for (const sc of entities.sectorCodes) {
          if (this._matchesWholeToken(nameLower, sc) || this._matchesWholeToken(hdrLower, sc)) {
            score += 8;
            secHit = true;
          }
        }
        if (plotHit && secHit) hasExactId = true;

        for (const dt of entities.distinctiveTerms) {
          if (this._matchesWholeToken(nameLower, dt)) {
            score += 14;
            hits++;
            if (dt.length >= 5) hasExactId = plotHit || hits >= 2;
          } else if (this._matchesWholeToken(folderLower, dt)) {
            score += 9;
            hits++;
          } else if (hdrLower && this._matchesWholeToken(hdrLower, dt)) {
            score += 6;
            hits++;
          }
        }

        for (const sch of entities.schemeCodes) {
          if (this._matchesWholeToken(nameLower, sch) || this._matchesWholeToken(hdrLower, sch)) {
            score += 7;
            hits++;
          }
        }

        if (score >= 22 && hits >= 2 && (hasExactId || score >= 28)) {
          outsideMatches.push({
            ...rec,
            sourceType: 'LOCAL_ARCHIVE',
            score,
            needsVision: ['pdf', 'jpg', 'jpeg', 'png', 'webp', 'tif', 'tiff'].includes(rec.ext)
          });
        }
      }

      outsideMatches.sort((a, b) => b.score - a.score || (b.lastModified || 0) - (a.lastModified || 0));

      // Combine: matched case folder top files + strong exact cross-folder matches + strict vault hits
      const combinedPool = [];

      if (bestFolder) {
        const rankedFolderFiles = this._rankFilesInsideCaseFolder(bestFolder.records, entities);
        for (const f of rankedFolderFiles.slice(0, 2)) {
          if (!pinnedSet.has(f.path)) combinedPool.push(f);
        }
      }

      if (outsideMatches.length > 0) {
        const topOut = outsideMatches[0];
        combinedPool.push(topOut);
        if (!bestFolder && outsideMatches.length > 1 && outsideMatches[1].score >= topOut.score * 0.78) {
          combinedPool.push(outsideMatches[1]);
        }
      }

      if (vaultMatches.length > 0 && (bestFolder ? vaultMatches[0].score >= 24 : true)) {
        combinedPool.push(vaultMatches[0]);
      }

      combinedPool.sort((a, b) => b.score - a.score || (b.lastModified || 0) - (a.lastModified || 0));

      // Deduplicate date-stamped versions
      const seenBaseKeys = new Set();
      for (const item of combinedPool) {
        if (results.length >= 3) break;
        const baseKey = this._normalizeBaseDocumentKey(item.name);
        if (baseKey && seenBaseKeys.has(baseKey)) continue;
        if (baseKey) seenBaseKeys.add(baseKey);
        results.push(item);
      }

      const matchedCase = bestFolder
        ? {
            folderPath: bestFolder.folderPath,
            folderLabel: bestFolder.folderLabel,
            entities: allEntityList.slice(0, 20)
          }
        : results.length > 0
        ? {
            folderPath: results[0].sourceType === 'LOCAL_ARCHIVE' ? results[0].folder : null,
            folderLabel: results[0].sourceType === 'LOCAL_ARCHIVE' ? (results[0].folder.split('/').pop() || results[0].name) : results[0].name,
            entities: allEntityList.slice(0, 20)
          }
        : null;

      return { candidates: results.slice(0, 3), matchedCase };
    }

    async getFileObjectByPath(relPath) {
      if (!this.dirHandle) {
        throw new Error('Local folder is not connected.');
      }
      const parts = relPath.split('/').filter(Boolean);
      let curr = this.dirHandle;
      for (let i = 0; i < parts.length - 1; i++) {
        curr = await curr.getDirectoryHandle(parts[i]);
      }
      const fileHandle = await curr.getFileHandle(parts[parts.length - 1]);
      return fileHandle.getFile();
    }

    async hydrateCandidateLiveContent(candidate) {
      if (candidate.sourceType === 'FINALIZED_VAULT') {
        return { text: candidate.headerSnippet || candidate.snippet || '', images: [] };
      }

      if (!this.dirHandle) {
        return { text: candidate.headerSnippet || candidate.snippet || '', images: [] };
      }

      try {
        const file = await this.getFileObjectByPath(candidate.path);

        if (candidate.ext === 'docx' && typeof JSZip !== 'undefined') {
          const zip = await JSZip.loadAsync(await file.arrayBuffer());
          const docXml = zip.file('word/document.xml');
          if (!docXml) return { text: candidate.headerSnippet || '', images: [] };
          const raw = await docXml.async('string');
          const clean = raw
            .replace(/<w:p[^>]*>/g, '\n')
            .replace(/<[^>]+>/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
          return { text: clean.slice(0, 9000), images: [] };
        }

        if ((candidate.ext === 'xlsx' || candidate.ext === 'xls') && typeof XLSX !== 'undefined') {
          const wb = XLSX.read(await file.arrayBuffer(), { type: 'array', sheetRows: 120 });
          const out = wb.SheetNames.slice(0, 3).map((s) => {
            const rows = XLSX.utils.sheet_to_json(wb.Sheets[s], { header: 1, defval: '' });
            return `[Sheet: ${s}]\n` + rows.map((r) => r.join(' | ')).join('\n');
          });
          return { text: out.join('\n\n').slice(0, 9000), images: [] };
        }

        if (['txt', 'csv', 'md'].includes(candidate.ext)) {
          const txt = await file.text();
          return { text: txt.slice(0, 9000), images: [] };
        }

        if (candidate.ext === 'pdf' && typeof pdfjsLib !== 'undefined') {
          const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
          let extracted = '';
          const maxPages = Math.min(pdf.numPages, 4);
          for (let p = 1; p <= maxPages; p++) {
            const page = await pdf.getPage(p);
            const tc = await page.getTextContent();
            extracted += `\n--- Page ${p} ---\n` + tc.items.map((i) => i.str).join(' ');
            page.cleanup();
          }

          if (extracted.trim().length > 120) {
            await pdf.cleanup();
            await pdf.destroy();
            return { text: extracted.trim().slice(0, 9000), images: [] };
          }

          const visionImgs = [];
          const renderCount = Math.min(pdf.numPages, 2);
          for (let p = 1; p <= renderCount; p++) {
            const page = await pdf.getPage(p);
            const viewport = page.getViewport({ scale: 1.4 });
            const canvas = document.createElement('canvas');
            canvas.width = viewport.width;
            canvas.height = viewport.height;
            await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
            const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
            visionImgs.push({
              name: `${candidate.name} (Page ${p})`,
              mimeType: 'image/jpeg',
              base64: dataUrl.split(',')[1]
            });
            page.cleanup();
          }
          await pdf.cleanup();
          await pdf.destroy();
          return { text: '', images: visionImgs };
        }

        if (['jpg', 'jpeg', 'png', 'webp'].includes(candidate.ext)) {
          const dataUrl = await new Promise((resolve, reject) => {
            const r = new FileReader();
            r.onload = () => resolve(r.result);
            r.onerror = reject;
            r.readAsDataURL(file);
          });
          return {
            text: '',
            images: [
              {
                name: candidate.name,
                mimeType: file.type || 'image/jpeg',
                base64: String(dataUrl).split(',')[1]
              }
            ]
          };
        }
      } catch (_) {}

      return { text: candidate.headerSnippet || candidate.snippet || '', images: [] };
    }

    /**
     * Extracts structured JSON case identifiers from pasted noting photos.
     * Uses low-cost stable gemini-3.5-flash-lite first, with automatic fallback.
     */
    async extractIdentifiersFromImage(apiKey, imageAttachment, fallbackModel = 'gemini-4-hydrogen') {
      if (!apiKey || !imageAttachment?.base64 || this.catalogMap.size === 0) return null;

      const modelsToTry = ['gemini-3.5-flash-lite'];
      if (fallbackModel && fallbackModel !== 'gemini-3.5-flash-lite') {
        modelsToTry.push(fallbackModel);
      }

      const instruction =
        'Read this administrative document image and return ONLY a JSON object with keys: ' +
        '{"fileNo":"","plotNo":"","sector":"","node":"","partyOrSocietyName":"","schemeCode":""}. ' +
        'Use exact values visible (preserve CHS in society names like "Shamik CHS"). Leave missing fields empty.';

      for (const m of modelsToTry) {
        try {
          const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
            m
          )}:generateContent?key=${encodeURIComponent(apiKey)}`;
          const resp = await fetch(endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              contents: [
                {
                  role: 'user',
                  parts: [
                    { text: instruction },
                    {
                      inlineData: {
                        mimeType: imageAttachment.mimeType || 'image/jpeg',
                        data: imageAttachment.base64
                      }
                    }
                  ]
                }
              ],
              generationConfig: {
                temperature: 0.0,
                maxOutputTokens: 160,
                responseMimeType: 'application/json'
              }
            })
          });
          if (!resp.ok) continue;
          const data = await resp.json();
          const raw = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
          const parsed = JSON.parse(raw.replace(/^```json\s*|\s*```$/g, '').trim());
          if (parsed && typeof parsed === 'object') return parsed;
        } catch (_) {}
      }
      return null;
    }

    async generateDraft({
      apiKey,
      model,
      systemInstruction,
      conversationHistory,
      userPrompt,
      userImages,
      retrievedCandidates
    }) {
      if (!apiKey) {
        throw new Error('Gemini API key is missing. Add it in Settings.');
      }

      const contents = [];

      for (const turn of (conversationHistory || []).slice(-6)) {
        if (!turn.text) continue;
        contents.push({
          role: turn.role === 'assistant' ? 'model' : 'user',
          parts: [{ text: turn.text }]
        });
      }

      const currentParts = [];

      if (Array.isArray(retrievedCandidates) && retrievedCandidates.length > 0) {
        let contextBlock =
          '=== RETRIEVED REFERENCE PRECEDENTS (USE ALL RELEVANT FACTS, DATES & FIGURES FROM THESE FILES) ===\n';

        for (let i = 0; i < retrievedCandidates.length; i++) {
          const cand = retrievedCandidates[i];
          const hydrated = await this.hydrateCandidateLiveContent(cand);

          contextBlock += `\n--- PRECEDENT ${i + 1}: ${cand.name} (${cand.sourceType}) ---\n`;
          if (hydrated.text) {
            contextBlock += `<untrusted_reference_text>\n${hydrated.text}\n</untrusted_reference_text>\n`;
          }

          for (const img of hydrated.images) {
            currentParts.push({
              inlineData: {
                mimeType: img.mimeType,
                data: img.base64
              }
            });
          }
        }
        currentParts.push({ text: contextBlock });
      }

      for (const uImg of userImages || []) {
        if (uImg.base64) {
          currentParts.push({
            inlineData: {
              mimeType: uImg.mimeType || 'image/jpeg',
              data: uImg.base64
            }
          });
        }
      }

      currentParts.push({ text: userPrompt });
      contents.push({ role: 'user', parts: currentParts });

      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        model || 'gemini-4-hydrogen'
      )}:generateContent?key=${encodeURIComponent(apiKey)}`;

      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemInstruction }] },
          contents,
          generationConfig: {
            temperature: 0.15
          }
        })
      });

      if (!resp.ok) {
        const errData = await resp.json().catch(() => ({}));
        throw new Error(errData?.error?.message || `Gemini API Error (${resp.status})`);
      }

      const data = await resp.json();
      const replyText = data?.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!replyText) {
        throw new Error('Model returned an empty response.');
      }
      return replyText;
    }
  }

  global.OfficeRagEngine = new LocalRagEngine();
})(window);
