/**
 * rag-engine.js
 * 3-Tier Local RAG Retrieval Engine, Persisted FileSystemDirectoryHandle Manager,
 * Cross-Lingual (English / Marathi / Hindi) Query Expander,
 * Tier 3 On-Demand <canvas> Vision Renderer, and Stateless Gemini REST Client.
 */

(function (global) {
  'use strict';

  const HANDLE_DB_NAME = 'OfficeVaultHandleDB';
  const HANDLE_STORE = 'handles';
  const INDEX_DB_NAME = 'OfficeVaultArchiveIndexDB';
  const INDEX_STORE = 'files';

  // Bilingual / Trilingual CIDCO Administrative Synonym Dictionary
  const TRILINGUAL_SYNONYMS = {
    noting: ['tippani', 'tipani', 'note sheet', 'टिप्पणी', 'नस्ती', 'शेरा'],
    tippani: ['noting', 'note sheet', 'टिप्पणी', 'नस्ती'],
    refund: ['area decrease refund amount', 'emd refund', 'परतावा', 'वापसी'],
    plot: ['bhukhand', 'भूखंड', 'प्लॉट', 'sector'],
    lease: ['agreement to lease', 'nmdlr', 'भाडेपट्टा', 'करारनामा'],
    approval: ['sanction', 'jmd', 'vcmd', 'मंजूरी', 'मान्यता'],
    corrigendum: ['corrigenda', 'typographical error', 'शुद्धीपत्र'],
    board: ['board note', 'board resolution', 'br', 'संचालक मंडळ', 'ठराव'],
    accounts: ['finance', 'cao', 'ao finance', 'mts-i', 'लेखा विभाग'],
    planning: ['demarcation', 'superimposition', 'udcpr', 'fsi', 'नियोजन विभाग'],
    letter: ['correspondence', 'patra', 'पत्र', 'ज्ञापन'],
    rti: ['right to information', 'माहितीचा अधिकार'],
    encroachment: ['unauthorized', 'अतिक्रमण'],
    transfer: ['assignment', 'हस्तांतरण']
  };

  class LocalRagEngine {
    constructor() {
      this.dirHandle = null;
      this.worker = null;
      this.miniSearch = null;
      this.metadataCache = [];
      this.onWorkerEvent = null;
      this._initMiniSearch();
    }

    _initMiniSearch() {
      if (typeof MiniSearch !== 'undefined') {
        this.miniSearch = new MiniSearch({
          idField: 'path',
          fields: ['name', 'parentFolder', 'category', 'text'],
          storeFields: ['path', 'name', 'parentFolder', 'category', 'ext', 'needsVision', 'text'],
          searchOptions: {
            boost: { name: 3, parentFolder: 2, category: 1.5, text: 1 },
            fuzzy: 0.2,
            prefix: true
          }
        });
      }
    }

    setWorkerEventHandler(fn) {
      this.onWorkerEvent = fn;
    }

    async _openHandleDb() {
      return new Promise((resolve, reject) => {
        const req = indexedDB.open(HANDLE_DB_NAME, 1);
        req.onupgradeneeded = (e) => {
          const db = e.target.result;
          if (!db.objectStoreNames.contains(HANDLE_STORE)) {
            db.createObjectStore(HANDLE_STORE);
          }
        };
        req.onsuccess = (e) => resolve(e.target.result);
        req.onerror = (e) => reject(e.target.error);
      });
    }

    async saveDirectoryHandle(handle) {
      const db = await this._openHandleDb();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(HANDLE_STORE, 'readwrite');
        tx.objectStore(HANDLE_STORE).put(handle, 'root_office_dir');
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    }

    async loadSavedDirectoryHandle() {
      try {
        const db = await this._openHandleDb();
        return await new Promise((resolve, reject) => {
          const tx = db.transaction(HANDLE_STORE, 'readonly');
          const req = tx.objectStore(HANDLE_STORE).get('root_office_dir');
          req.onsuccess = () => resolve(req.result || null);
          req.onerror = () => reject(req.error);
        });
      } catch (_) {
        return null;
      }
    }

    async hydrateSearchIndexFromIndexedDb() {
      try {
        const db = await new Promise((resolve, reject) => {
          const req = indexedDB.open(INDEX_DB_NAME, 1);
          req.onupgradeneeded = (e) => {
            const database = e.target.result;
            if (!database.objectStoreNames.contains(INDEX_STORE)) {
              database.createObjectStore(INDEX_STORE, { keyPath: 'path' });
            }
          };
          req.onsuccess = (e) => resolve(e.target.result);
          req.onerror = (e) => reject(e.target.error);
        });

        const records = await new Promise((resolve, reject) => {
          const tx = db.transaction(INDEX_STORE, 'readonly');
          const req = tx.objectStore(INDEX_STORE).getAll();
          req.onsuccess = () => resolve(req.result || []);
          req.onerror = () => reject(req.error);
        });

        this.metadataCache = records;
        if (this.miniSearch && records.length > 0) {
          this._initMiniSearch();
          this.miniSearch.addAll(records);
        }
        return records.length;
      } catch (_) {
        return 0;
      }
    }

    async connectNewFolder() {
      if (!window.showDirectoryPicker) {
        throw new Error(
          'Your browser does not support File System Access API. Please use Google Chrome or Microsoft Edge.'
        );
      }
      const handle = await window.showDirectoryPicker({ mode: 'read' });
      this.dirHandle = handle;
      await this.saveDirectoryHandle(handle);
      this.startBackgroundIndexing(handle);
      return handle;
    }

    async reconnectSavedFolder() {
      const handle = await this.loadSavedDirectoryHandle();
      if (!handle) {
        throw new Error('No previously connected folder found.');
      }
      const perm = await handle.requestPermission({ mode: 'read' });
      if (perm !== 'granted') {
        throw new Error('Read permission was not granted for the local office folder.');
      }
      this.dirHandle = handle;
      await this.hydrateSearchIndexFromIndexedDb();
      this.startBackgroundIndexing(handle);
      return handle;
    }

    startBackgroundIndexing(handle) {
      if (this.worker) {
        this.worker.terminate();
      }
      this.worker = new Worker('./indexer.worker.js');
      this.worker.onmessage = async (e) => {
        const msg = e.data || {};
        if (msg.type === 'TIER1_COMPLETE') {
          await this.hydrateSearchIndexFromIndexedDb();
        } else if (msg.type === 'TIER2_BATCH' && Array.isArray(msg.searchDocs)) {
          if (this.miniSearch) {
            for (const doc of msg.searchDocs) {
              try {
                if (this.miniSearch.has(doc.path)) {
                  this.miniSearch.replace(doc);
                } else {
                  this.miniSearch.add(doc);
                }
              } catch (_) {}
            }
          }
        }
        if (typeof this.onWorkerEvent === 'function') {
          this.onWorkerEvent(msg);
        }
      };

      this.worker.postMessage({ type: 'START_INDEXING', dirHandle: handle });
    }

    pauseIndexing() {
      if (this.worker) this.worker.postMessage({ type: 'PAUSE' });
    }

    resumeIndexing() {
      if (this.worker) this.worker.postMessage({ type: 'RESUME' });
    }

    setPriorityFolder(prefix) {
      if (this.worker) this.worker.postMessage({ type: 'SET_PRIORITY', prefix });
    }

    expandCrossLingualQuery(rawQuery) {
      const tokens = (rawQuery || '')
        .toLowerCase()
        .split(/[\s,.;:!?()/\\-]+/)
        .filter((t) => t.length > 1);

      const expanded = new Set(tokens);
      for (const tok of tokens) {
        if (TRILINGUAL_SYNONYMS[tok]) {
          TRILINGUAL_SYNONYMS[tok].forEach((syn) => expanded.add(syn));
        }
      }
      return Array.from(expanded).join(' ');
    }

    /**
     * Retrieves Top 6-8 Precedents combining:
     * 1. High-Priority Finalized Reference Vault (2.5x weighted)
     * 2. Local Archive Hybrid Search (MiniSearch BM25 + Tier 1 Path/Filename/Category Fallback)
     */
    retrieveCandidates(queryText, finalizedVaultList = [], limit = 7) {
      const expandedQuery = this.expandCrossLingualQuery(queryText);
      const queryTerms = expandedQuery.split(/\s+/).filter(Boolean);
      const results = [];

      // 1. Score Finalized Reference Vault (Highest Weight)
      for (const ref of finalizedVaultList) {
        const hay = `${ref.title} ${ref.category} ${ref.content}`.toLowerCase();
        let hits = 0;
        for (const term of queryTerms) {
          if (hay.includes(term)) hits++;
        }
        // Always include top vault items if query is broad or has matches
        const baseScore = hits > 0 ? hits * 4.5 + 5 : 1.5;
        results.push({
          sourceType: 'FINALIZED_VAULT',
          path: `Finalized Vault / ${ref.category} / ${ref.title}`,
          name: ref.title,
          category: ref.category,
          ext: 'vault',
          score: baseScore,
          needsVision: false,
          text: ref.content
        });
      }

      // 2. Search Local Archive via MiniSearch
      const seenPaths = new Set();
      if (this.miniSearch && expandedQuery.trim()) {
        try {
          const hits = this.miniSearch.search(expandedQuery).slice(0, 14);
          for (const h of hits) {
            seenPaths.add(h.path);
            results.push({
              sourceType: 'LOCAL_ARCHIVE',
              path: h.path,
              name: h.name,
              category: h.category,
              ext: h.ext,
              score: h.score,
              needsVision: Boolean(h.needsVision),
              text: h.text || ''
            });
          }
        } catch (_) {}
      }

      // 3. Tier 1 Metadata Fallback (ensures un-extracted scans/folders still match by name/path)
      if (this.metadataCache.length > 0 && queryTerms.length > 0) {
        for (const rec of this.metadataCache) {
          if (seenPaths.has(rec.path)) continue;
          const metaHay = `${rec.path} ${rec.category}`.toLowerCase();
          let metaHits = 0;
          for (const term of queryTerms) {
            if (term.length > 2 && metaHay.includes(term)) metaHits++;
          }
          if (metaHits >= 2) {
            seenPaths.add(rec.path);
            results.push({
              sourceType: 'LOCAL_ARCHIVE',
              path: rec.path,
              name: rec.name,
              category: rec.category,
              ext: rec.ext,
              score: metaHits * 1.4,
              needsVision: Boolean(rec.needsVision),
              text: rec.text || ''
            });
          }
          if (results.length > 28) break;
        }
      }

      results.sort((a, b) => b.score - a.score);
      return results.slice(0, limit);
    }

    async getFileObjectByPath(relPath) {
      if (!this.dirHandle) return null;
      const parts = relPath.split('/').filter(Boolean);
      let curr = this.dirHandle;
      for (let i = 0; i < parts.length - 1; i++) {
        curr = await curr.getDirectoryHandle(parts[i]);
      }
      const fh = await curr.getFileHandle(parts[parts.length - 1]);
      return fh.getFile();
    }

    /**
     * Tier 3 On-Demand Multimodal Vision Renderer:
     * Renders first 1-3 pages of scanned PDFs or raw scanned images onto an offscreen <canvas>
     * at JPEG 0.85 quality at query time (never pre-OCRs 93.5 GB upfront).
     */
    async renderCandidateToVisionImages(candidate, maxPages = 2) {
      if (!this.dirHandle || candidate.sourceType !== 'LOCAL_ARCHIVE') return [];
      try {
        const fileObj = await this.getFileObjectByPath(candidate.path);
        if (!fileObj) return [];

        if (candidate.ext === 'pdf' && typeof pdfjsLib !== 'undefined') {
          const buf = await fileObj.arrayBuffer();
          const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(buf) }).promise;
          const pageCount = Math.min(pdf.numPages, maxPages);
          const images = [];

          for (let p = 1; p <= pageCount; p++) {
            const page = await pdf.getPage(p);
            const viewport = page.getViewport({ scale: 1.5 });
            const canvas = document.createElement('canvas');
            canvas.width = viewport.width;
            canvas.height = viewport.height;
            const ctx = canvas.getContext('2d');
            await page.render({ canvasContext: ctx, viewport }).promise;
            const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
            images.push({
              mimeType: 'image/jpeg',
              base64: dataUrl.split(',')[1],
              label: `${candidate.name} (Page ${p})`
            });
          }
          return images;
        }

        if (['jpg', 'jpeg', 'png', 'webp'].includes(candidate.ext)) {
          const bitmap = await createImageBitmap(fileObj);
          const maxDim = 1800;
          let w = bitmap.width;
          let h = bitmap.height;
          if (w > maxDim || h > maxDim) {
            const ratio = Math.min(maxDim / w, maxDim / h);
            w = Math.round(w * ratio);
            h = Math.round(h * ratio);
          }
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(bitmap, 0, 0, w, h);
          const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
          return [
            {
              mimeType: 'image/jpeg',
              base64: dataUrl.split(',')[1],
              label: candidate.name
            }
          ];
        }
      } catch (_) {}
      return [];
    }

    /**
     * Calls Gemini REST API directly from the browser (stateless, zero caching).
     */
    async generateCidcoDraft({
      apiKey,
      model = 'gemini-3.8-flash',
      systemInstruction,
      conversationHistory = [],
      userPrompt,
      userImages = [],
      retrievedCandidates = [],
      visionAttachments = []
    }) {
      if (!apiKey) {
        throw new Error('Gemini API Key is missing. Open Settings (⚙️) to add your Paid Tier API key.');
      }

      // Build Retrieved Precedents Context Block
      let ragContextBlock = '';
      if (retrievedCandidates.length > 0) {
        ragContextBlock += `\n\n=== RETRIEVED CIDCO PRECEDENTS & FINALIZED VAULT MATCHES ===\n`;
        retrievedCandidates.forEach((cand, idx) => {
          const tag =
            cand.sourceType === 'FINALIZED_VAULT'
              ? 'FINALIZED REFERENCE VAULT (HIGHEST PRIORITY)'
              : `LOCAL ARCHIVE [${cand.category}]`;
          ragContextBlock += `\n--- Precedent #${idx + 1}: ${cand.path} (${tag}) ---\n`;
          if (cand.text && cand.text.trim().length > 0) {
            ragContextBlock += cand.text.slice(0, 4500) + '\n';
          } else {
            ragContextBlock += `[Scanned/Visual Document — inspect attached visual page image if provided]\n`;
          }
        });
      }

      const contents = [];

      // Include recent turns for conversational continuity
      for (const turn of conversationHistory.slice(-6)) {
        contents.push({
          role: turn.role === 'assistant' ? 'model' : 'user',
          parts: [{ text: turn.text }]
        });
      }

      // Current turn multimodal parts
      const currentParts = [];

      for (const img of userImages) {
        currentParts.push({
          inlineData: {
            mimeType: img.mimeType || 'image/jpeg',
            data: img.base64
          }
        });
      }

      for (const vImg of visionAttachments) {
        currentParts.push({
          text: `[Retrieved Archive Visual Precedent: ${vImg.label}]`
        });
        currentParts.push({
          inlineData: {
            mimeType: vImg.mimeType,
            data: vImg.base64
          }
        });
      }

      const combinedUserText = `${userPrompt}${ragContextBlock}\n\n[Instruction: Apply the CIDCO Marketing (Commercial) Rulebook and perform the silent 12-point QC check before outputting the final draft.]`;
      currentParts.push({ text: combinedUserText });

      contents.push({
        role: 'user',
        parts: currentParts
      });

      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        model
      )}:generateContent?key=${encodeURIComponent(apiKey)}`;

      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: {
            parts: [{ text: systemInstruction }]
          },
          contents,
          generationConfig: {
            temperature: 0.2,
            topP: 0.9,
            maxOutputTokens: 8192
          }
        })
      });

      if (!response.ok) {
        const errBody = await response.text();
        throw new Error(`Gemini API Error (${response.status}): ${errBody.slice(0, 260)}`);
      }

      const data = await response.json();
      const outputText =
        data?.candidates?.[0]?.content?.parts
          ?.map((p) => p.text || '')
          .join('')
          .trim() || '';

      if (!outputText) {
        throw new Error('Gemini returned an empty response. Please verify your API key and input.');
      }

      return outputText;
    }
  }

  global.OfficeRagEngine = new LocalRagEngine();
})(window);
