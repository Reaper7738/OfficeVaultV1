/**
 * app.js
 * Main UI Controller for OfficeVault AI (CIDCO Marketing Commercial).
 * Handles Ctrl+V clipboard image capture, drag-and-drop scans, "Save as Finalized Reference"
 * continuous learning workflow, chat sessions, .docx template downloads, and UI bindings.
 */

(function () {
  'use strict';

  const SESSIONS_STORAGE_KEY = 'officevault_chat_sessions_v1';

  const state = {
    sessions: [],
    activeSessionId: null,
    pendingAttachments: [], // [{ name, mimeType, base64, previewUrl, extractedText }]
    isGenerating: false,
    isIndexPaused: false
  };

  // DOM Helpers
  const $ = (id) => document.getElementById(id);

  function showToast(message, type = 'success') {
    const container = $('toastContainer');
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.textContent = message;
    container.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      setTimeout(() => el.remove(), 250);
    }, 3600);
  }

  function loadSessions() {
    try {
      const raw = localStorage.getItem(SESSIONS_STORAGE_KEY);
      state.sessions = raw ? JSON.parse(raw) : [];
    } catch (_) {
      state.sessions = [];
    }
    if (state.sessions.length === 0) {
      createNewSession(false);
    } else {
      state.activeSessionId = state.sessions[0].id;
    }
  }

  function saveSessions() {
    // Persist text + metadata (strip large base64 blobs from localStorage quota)
    const sanitized = state.sessions.map((sess) => ({
      ...sess,
      messages: sess.messages.map((m) => ({
        ...m,
        images: (m.images || []).map((img) => ({ name: img.name, mimeType: img.mimeType }))
      }))
    }));
    try {
      localStorage.setItem(SESSIONS_STORAGE_KEY, JSON.stringify(sanitized.slice(0, 30)));
    } catch (_) {}
  }

  function getActiveSession() {
    return state.sessions.find((s) => s.id === state.activeSessionId) || state.sessions[0];
  }

  function createNewSession(render = true) {
    const sess = {
      id: 'sess_' + Date.now(),
      title: 'New CIDCO Noting / Draft',
      updatedAt: new Date().toISOString(),
      messages: []
    };
    state.sessions.unshift(sess);
    state.activeSessionId = sess.id;
    saveSessions();
    if (render) {
      renderSidebarHistory();
      renderMessages();
    }
  }

  function renderSidebarHistory() {
    const list = $('chatHistoryList');
    list.innerHTML = '';

    for (const sess of state.sessions) {
      const item = document.createElement('div');
      item.className = `history-item ${sess.id === state.activeSessionId ? 'active' : ''}`;

      const titleSpan = document.createElement('span');
      titleSpan.className = 'history-title';
      titleSpan.textContent = sess.title;

      const delBtn = document.createElement('button');
      delBtn.className = 'history-del';
      delBtn.textContent = '✕';
      delBtn.title = 'Delete Session';
      delBtn.onclick = (e) => {
        e.stopPropagation();
        state.sessions = state.sessions.filter((s) => s.id !== sess.id);
        if (state.sessions.length === 0) createNewSession(false);
        else if (state.activeSessionId === sess.id) state.activeSessionId = state.sessions[0].id;
        saveSessions();
        renderSidebarHistory();
        renderMessages();
      };

      item.appendChild(titleSpan);
      item.appendChild(delBtn);
      item.onclick = () => {
        state.activeSessionId = sess.id;
        renderSidebarHistory();
        renderMessages();
      };

      list.appendChild(item);
    }
  }

  function renderMessages() {
    const container = $('messagesContainer');
    const session = getActiveSession();

    // Clear existing message rows while keeping welcomeScreen node
    Array.from(container.querySelectorAll('.msg-row')).forEach((el) => el.remove());

    if (!session || session.messages.length === 0) {
      $('welcomeScreen').classList.remove('hidden');
      return;
    }

    $('welcomeScreen').classList.add('hidden');

    for (const msg of session.messages) {
      const row = buildMessageRowElement(msg);
      container.appendChild(row);
    }

    container.scrollTop = container.scrollHeight;
  }

  function buildMessageRowElement(msg) {
    const row = document.createElement('div');
    row.className = `msg-row ${msg.role}`;

    const meta = document.createElement('div');
    meta.className = 'msg-meta';
    meta.textContent =
      msg.role === 'user'
        ? `Officer • ${new Date(msg.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
        : `OfficeVault AI (${msg.model || 'CIDCO Rulebook'}) • ${new Date(msg.timestamp).toLocaleTimeString([], {
            hour: '2-digit',
            minute: '2-digit'
          })}`;
    row.appendChild(meta);

    const bubble = document.createElement('div');
    bubble.className = 'msg-bubble';

    if (msg.images && msg.images.length > 0) {
      const attWrap = document.createElement('div');
      attWrap.className = 'msg-attachments';
      for (const img of msg.images) {
        if (img.previewUrl) {
          const imgEl = document.createElement('img');
          imgEl.src = img.previewUrl;
          imgEl.alt = img.name || 'Noting Image';
          imgEl.className = 'msg-thumb';
          attWrap.appendChild(imgEl);
        } else {
          const chip = document.createElement('span');
          chip.className = 'precedent-pill';
          chip.textContent = `📎 ${img.name || 'Attached Scan'}`;
          attWrap.appendChild(chip);
        }
      }
      bubble.appendChild(attWrap);
    }

    const contentDiv = document.createElement('div');
    contentDiv.className = msg.role === 'assistant' ? 'markdown-body' : '';
    if (msg.role === 'assistant' && typeof marked !== 'undefined') {
      contentDiv.innerHTML = marked.parse(msg.text || '');
    } else {
      contentDiv.textContent = msg.text || '';
    }
    bubble.appendChild(contentDiv);

    // Retrieved Precedents Drawer on Assistant Drafts
    if (msg.role === 'assistant' && Array.isArray(msg.precedents) && msg.precedents.length > 0) {
      const precBox = document.createElement('div');
      precBox.className = 'precedents-box';

      const precHead = document.createElement('div');
      precHead.className = 'precedents-header';
      precHead.textContent = `RETRIEVED CIDCO PRECEDENTS (${msg.precedents.length} MATCHED):`;
      precBox.appendChild(precHead);

      const precList = document.createElement('div');
      precList.className = 'precedent-list';

      for (const p of msg.precedents) {
        const pill = document.createElement('span');
        pill.className = `precedent-pill ${p.sourceType === 'FINALIZED_VAULT' ? 'vault-hit' : ''}`;
        const icon =
          p.sourceType === 'FINALIZED_VAULT'
            ? '⭐'
            : p.ext === 'docx'
            ? '📘'
            : p.needsVision
            ? '👁️'
            : '📄';
        pill.textContent = `${icon} ${p.name}`;
        pill.title = p.path;
        precList.appendChild(pill);
      }

      precBox.appendChild(precList);
      bubble.appendChild(precBox);
    }

    // Action Bar (Copy Clean Text, Download .DOCX, Save as Finalized Reference)
    if (msg.role === 'assistant' && msg.text) {
      const actions = document.createElement('div');
      actions.className = 'msg-actions';

      const copyBtn = document.createElement('button');
      copyBtn.className = 'btn btn-secondary btn-xs';
      copyBtn.textContent = '📋 Copy Clean Text';
      copyBtn.onclick = async () => {
        const clean = window.OfficeDocxEngine.toCleanPlainText(msg.text);
        await navigator.clipboard.writeText(clean);
        showToast('Clean administrative text copied for e-Office / Word.');
      };

      const docxBtn = document.createElement('button');
      docxBtn.className = 'btn btn-secondary btn-xs';
      const matchedDocx = (msg.precedents || []).find(
        (p) => p.sourceType === 'LOCAL_ARCHIVE' && p.ext === 'docx'
      );
      docxBtn.textContent = matchedDocx
        ? '📘 Download .DOCX (Clone Precedent)'
        : '📄 Download Official .DOCX';
      docxBtn.onclick = () => handleExportDocx(msg.text, matchedDocx);

      const saveVaultBtn = document.createElement('button');
      saveVaultBtn.className = 'btn btn-primary btn-xs';
      saveVaultBtn.textContent = '⭐ Save as Finalized Reference';
      saveVaultBtn.onclick = () => handleSaveAsFinalizedReference(msg.text, 'Assistant Draft');

      actions.appendChild(copyBtn);
      actions.appendChild(docxBtn);
      actions.appendChild(saveVaultBtn);
      bubble.appendChild(actions);
    } else if (msg.role === 'user' && msg.text && msg.text.length > 40) {
      const actions = document.createElement('div');
      actions.className = 'msg-actions';
      const saveUserVaultBtn = document.createElement('button');
      saveUserVaultBtn.className = 'btn btn-ghost btn-xs';
      saveUserVaultBtn.textContent = '⭐ Save Pasted Note to Finalized Vault';
      saveUserVaultBtn.onclick = () => handleSaveAsFinalizedReference(msg.text, 'User Pasted Finalized Note');
      actions.appendChild(saveUserVaultBtn);
      bubble.appendChild(actions);
    }

    row.appendChild(bubble);
    return row;
  }

  async function handleExportDocx(draftedText, matchedDocxPrecedent) {
    try {
      let blob;
      if (matchedDocxPrecedent && window.OfficeRagEngine.dirHandle) {
        const fileObj = await window.OfficeRagEngine.getFileObjectByPath(matchedDocxPrecedent.path);
        const buf = await fileObj.arrayBuffer();
        blob = await window.OfficeDocxEngine.cloneAndFillDocx(buf, draftedText);
        showToast(`Cloned formatting from ${matchedDocxPrecedent.name}`);
      } else {
        blob = await window.OfficeDocxEngine.buildFallbackCidcoDocx(draftedText);
        showToast('Generated official CIDCO .DOCX document.');
      }
      const stamp = new Date().toISOString().slice(0, 10);
      window.OfficeDocxEngine.triggerBlobDownload(blob, `CIDCO_MM_Commercial_${stamp}.docx`);
    } catch (err) {
      showToast(`DOCX Export Error: ${err.message}`, 'error');
    }
  }

  async function handleSaveAsFinalizedReference(content, sourceLabel) {
    try {
      const entry = await window.OfficeCidcoBrain.saveFinalizedReference({
        content,
        sourceFileName: sourceLabel
      });
      showToast(`Saved "${entry.title}" to Finalized Reference Vault.`);

      // Trigger silent background rule extraction via gemini-3.5-flash-lite
      const apiKey = window.OfficeCryptoVault.getApiKey();
      if (apiKey) {
        const learned = await window.OfficeCidcoBrain.extractAmendmentsSilently(
          content,
          apiKey,
          entry.title
        );
        if (learned.length > 0) {
          showToast(`Learned ${learned.length} new CIDCO rule(s) in background.`);
        }
      }
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  /**
   * Processes images/scans/PDFs/DOCX added via Ctrl+V paste, drag-drop, or file input
   */
  async function ingestFiles(fileList) {
    for (const file of Array.from(fileList)) {
      const ext = file.name.split('.').pop().toLowerCase();

      if (file.type.startsWith('image/') || ['jpg', 'jpeg', 'png', 'webp', 'tif', 'tiff'].includes(ext)) {
        const dataUrl = await fileToDownscaledJpegDataUrl(file);
        state.pendingAttachments.push({
          name: file.name || `Noting_Scan_${Date.now()}.jpg`,
          mimeType: 'image/jpeg',
          base64: dataUrl.split(',')[1],
          previewUrl: dataUrl,
          extractedText: ''
        });
      } else if (ext === 'pdf' && typeof pdfjsLib !== 'undefined') {
        const buf = await file.arrayBuffer();
        const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(buf) }).promise;
        const page = await pdf.getPage(1);
        const viewport = page.getViewport({ scale: 1.5 });
        const canvas = document.createElement('canvas');
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
        const dataUrl = canvas.toDataURL('image/jpeg', 0.85);

        const tc = await page.getTextContent();
        const txt = tc.items.map((i) => i.str).join(' ').trim();

        state.pendingAttachments.push({
          name: file.name,
          mimeType: 'image/jpeg',
          base64: dataUrl.split(',')[1],
          previewUrl: dataUrl,
          extractedText: txt
        });
      } else if (ext === 'docx') {
        state.pendingAttachments.push({
          name: file.name,
          mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          base64: null,
          previewUrl: null,
          extractedText: `[Attached DOCX File: ${file.name}]`
        });
      }
    }
    renderAttachmentPreviewBar();
  }

  async function fileToDownscaledJpegDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const img = new Image();
        img.onload = () => {
          const maxDim = 1800;
          let w = img.width;
          let h = img.height;
          if (w > maxDim || h > maxDim) {
            const ratio = Math.min(maxDim / w, maxDim / h);
            w = Math.round(w * ratio);
            h = Math.round(h * ratio);
          }
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          canvas.getContext('2d').drawImage(img, 0, 0, w, h);
          resolve(canvas.toDataURL('image/jpeg', 0.85));
        };
        img.onerror = reject;
        img.src = reader.result;
      };
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  }

  function renderAttachmentPreviewBar() {
    const bar = $('attachmentPreviewBar');
    bar.innerHTML = '';
    if (state.pendingAttachments.length === 0) {
      bar.classList.add('hidden');
      return;
    }

    bar.classList.remove('hidden');
    state.pendingAttachments.forEach((att, idx) => {
      const chip = document.createElement('div');
      chip.className = 'attach-chip';
      if (att.previewUrl) {
        const img = document.createElement('img');
        img.src = att.previewUrl;
        chip.appendChild(img);
      }
      const lbl = document.createElement('span');
      lbl.textContent = att.name;
      const rm = document.createElement('button');
      rm.className = 'attach-remove';
      rm.textContent = '✕';
      rm.onclick = () => {
        state.pendingAttachments.splice(idx, 1);
        renderAttachmentPreviewBar();
      };
      chip.appendChild(lbl);
      chip.appendChild(rm);
      bar.appendChild(chip);
    });
  }

  async function handleSendPrompt() {
    if (state.isGenerating) return;
    if (!window.OfficeCryptoVault.isUnlocked) {
      openPinModal();
      return;
    }

    const inputEl = $('promptInput');
    const rawPrompt = inputEl.value.trim();
    const attachments = [...state.pendingAttachments];

    if (!rawPrompt && attachments.length === 0) return;

    const effectivePrompt =
      rawPrompt ||
      'Examine this attached CIDCO noting/correspondence image (English/Marathi/Hindi), extract the File Number, Subject, Reference, C/ and N/ page references, and last officer remarks, and draft the exact next chronological noting or correspondence.';

    const session = getActiveSession();
    if (session.messages.length === 0) {
      session.title = effectivePrompt.slice(0, 44) + (effectivePrompt.length > 44 ? '...' : '');
      renderSidebarHistory();
    }

    const userMsg = {
      role: 'user',
      text: effectivePrompt,
      images: attachments.map((a) => ({
        name: a.name,
        mimeType: a.mimeType,
        previewUrl: a.previewUrl
      })),
      timestamp: new Date().toISOString()
    };

    session.messages.push(userMsg);
    inputEl.value = '';
    inputEl.style.height = 'auto';
    state.pendingAttachments = [];
    renderAttachmentPreviewBar();
    renderMessages();

    // Check if user explicitly said "for future reference" -> auto-save to Finalized Vault
    const isSaveReferenceIntent = /\b(for future reference|save as finalized|save to vault)\b/i.test(
      effectivePrompt
    );
    if (isSaveReferenceIntent && effectivePrompt.length > 60) {
      handleSaveAsFinalizedReference(effectivePrompt, 'Chat Finalized Reference');
    }

    // Show typing indicator
    state.isGenerating = true;
    $('sendBtn').disabled = true;
    const container = $('messagesContainer');
    const typingRow = document.createElement('div');
    typingRow.className = 'msg-row assistant';
    typingRow.id = 'typingIndicatorRow';
    typingRow.innerHTML = `<div class="msg-bubble"><span class="typing-dots">Retrieving CIDCO precedents &amp; enforcing 12-point QC</span></div>`;
    container.appendChild(typingRow);
    container.scrollTop = container.scrollHeight;

    try {
      const apiKey = window.OfficeCryptoVault.getApiKey();
      const model = $('modelSelect').value;

      // 1. Retrieve Top 7 Precedents (Finalized Vault + Local Archive)
      const candidates = window.OfficeRagEngine.retrieveCandidates(
        effectivePrompt,
        window.OfficeCidcoBrain.finalizedReferences,
        7
      );

      // 2. Tier 3 On-Demand Vision: Render scanned PDFs/images among top candidates
      const visionAttachments = [];
      for (const cand of candidates.slice(0, 3)) {
        if (cand.needsVision) {
          const rendered = await window.OfficeRagEngine.renderCandidateToVisionImages(cand, 2);
          visionAttachments.push(...rendered);
        }
      }

      // 3. Apply Local PII Masking Shield if enabled
      const { maskedText, tokenMap } = window.OfficeCryptoVault.maskText(effectivePrompt);

      // 4. Generate Draft via Gemini REST API
      const rawDraft = await window.OfficeRagEngine.generateCidcoDraft({
        apiKey,
        model,
        systemInstruction: window.OfficeCidcoBrain.buildSystemPrompt(),
        conversationHistory: session.messages.slice(0, -1),
        userPrompt: maskedText,
        userImages: attachments.filter((a) => a.base64),
        retrievedCandidates: candidates,
        visionAttachments
      });

      // 5. Unmask PII locally
      const finalDraft = window.OfficeCryptoVault.unmaskText(rawDraft, tokenMap);

      typingRow.remove();

      session.messages.push({
        role: 'assistant',
        text: finalDraft,
        model,
        precedents: candidates,
        timestamp: new Date().toISOString()
      });

      saveSessions();
      renderMessages();

      // If user corrected a previous assistant draft in chat, extract rule silently
      if (
        session.messages.length >= 3 &&
        /\b(instead|always use|do not use|correct|change to|replace with|should be)\b/i.test(
          effectivePrompt
        )
      ) {
        window.OfficeCidcoBrain.extractAmendmentsSilently(
          `User Correction Instruction: ${effectivePrompt}`,
          apiKey,
          'Draft Correction'
        );
      }
    } catch (err) {
      typingRow.remove();
      session.messages.push({
        role: 'assistant',
        text: `⚠️ **Drafting Error:** ${err.message}`,
        model: $('modelSelect').value,
        timestamp: new Date().toISOString()
      });
      saveSessions();
      renderMessages();
    } finally {
      state.isGenerating = false;
      $('sendBtn').disabled = false;
    }
  }

  /* ==================== PIN LOCK & MODALS ==================== */

  function openPinModal() {
    const hasVault = window.OfficeCryptoVault.hasExistingVault();
    $('pinModalTitle').textContent = hasVault
      ? 'Unlock OfficeVault AI'
      : 'Initialize Master Session PIN';
    $('pinModalSubtitle').textContent = hasVault
      ? 'Enter your 4–6 digit Session PIN to decrypt your local API key.'
      : 'Create a 4–6 digit PIN to encrypt your Gemini API key locally with Web Crypto AES-GCM.';
    $('pinSetupFields').classList.toggle('hidden', hasVault);
    $('pinSubmitBtn').textContent = hasVault ? 'Unlock Vault' : 'Create Vault & Unlock';
    $('pinInput').value = '';
    $('pinConfirmInput').value = '';
    $('pinError').classList.add('hidden');
    $('pinModal').classList.remove('hidden');
    setTimeout(() => $('pinInput').focus(), 50);
  }

  function renderVaultInspector() {
    const refs = window.OfficeCidcoBrain.finalizedReferences;
    const amds = window.OfficeCidcoBrain.learnedAmendments;

    $('tabFinalizedCount').textContent = refs.length;
    $('tabAmendmentsCount').textContent = amds.length;
    $('rulebookPreview').textContent = window.OfficeCidcoBrain.getRulebookText();

    const finList = $('finalizedList');
    finList.innerHTML = refs.length
      ? ''
      : '<p class="muted-text">No finalized references saved yet. Click "⭐ Save as Finalized Reference" on any draft or say "for future reference" in chat.</p>';

    for (const r of refs) {
      const card = document.createElement('div');
      card.className = 'vault-item-card';
      card.innerHTML = `
        <div class="vault-item-head">
          <span class="vault-item-title">⭐ ${r.title} <small class="muted-text">(${r.category} • ${r.language})</small></span>
          <button type="button" class="btn btn-danger-soft btn-xs" data-del-ref="${r.id}">Delete</button>
        </div>
        <div class="vault-item-body">${r.content.slice(0, 450)}${r.content.length > 450 ? '...' : ''}</div>
      `;
      card.querySelector('[data-del-ref]').onclick = async () => {
        await window.OfficeCidcoBrain.deleteFinalizedReference(r.id);
        renderVaultInspector();
      };
      finList.appendChild(card);
    }

    const amdList = $('amendmentsList');
    amdList.innerHTML = amds.length
      ? ''
      : '<p class="muted-text">No dynamic rules learned yet. They are extracted automatically when you save finalized notes or correct drafts.</p>';

    for (const a of amds) {
      const card = document.createElement('div');
      card.className = 'vault-item-card';
      card.innerHTML = `
        <div class="vault-item-head">
          <span class="vault-item-title">[${a.ruleType}]</span>
          <button type="button" class="btn btn-danger-soft btn-xs" data-del-amd="${a.id}">Remove</button>
        </div>
        <div class="vault-item-body">${a.ruleText}</div>
      `;
      card.querySelector('[data-del-amd]').onclick = async () => {
        await window.OfficeCidcoBrain.deleteLearnedAmendment(a.id);
        renderVaultInspector();
      };
      amdList.appendChild(card);
    }
  }

  /* ==================== WORKER & ARCHIVE UI UPDATES ==================== */

  function handleWorkerMessage(msg) {
    if (msg.type === 'TIER1_PROGRESS') {
      $('indexProgressLabel').textContent = `Tier 1 Scan: ${msg.totalDiscovered.toLocaleString()} files found...`;
      renderCategoryChips(msg.categoryCounts);
    } else if (msg.type === 'TIER1_COMPLETE') {
      $('indexProgressLabel').textContent = `Tier 1 Done (${msg.totalDiscovered.toLocaleString()} files) • Indexing text...`;
      renderCategoryChips(msg.categoryCounts);
    } else if (msg.type === 'TIER2_BATCH') {
      const pct = msg.totalFiles > 0 ? Math.round((msg.processedCount / msg.totalFiles) * 100) : 100;
      $('indexProgressLabel').textContent = `Indexed ${msg.processedCount.toLocaleString()} / ${msg.totalFiles.toLocaleString()} files`;
      $('indexPercentLabel').textContent = `${pct}%`;
      $('indexProgressBar').style.width = `${pct}%`;
    } else if (msg.type === 'TIER2_COMPLETE') {
      $('indexProgressLabel').textContent = `Indexed ${msg.processedCount.toLocaleString()} / ${msg.totalFiles.toLocaleString()} files (Ready)`;
      $('indexPercentLabel').textContent = '100%';
      $('indexProgressBar').style.width = '100%';
    }
  }

  function renderCategoryChips(counts) {
    const wrap = $('categoryChips');
    wrap.innerHTML = '';
    for (const [cat, count] of Object.entries(counts || {})) {
      const chip = document.createElement('span');
      chip.className = 'cat-chip';
      chip.textContent = `${cat}: ${count}`;
      wrap.appendChild(chip);
    }
  }

  function setArchiveConnectedUI(folderName) {
    $('archiveModeBadge').textContent = 'Connected';
    $('archiveModeBadge').className = 'status-pill pill-connected';
    $('archiveDisconnectedBox').classList.add('hidden');
    $('archiveConnectedBox').classList.remove('hidden');
    $('connectedFolderName').textContent = folderName;
    $('connectedFolderName').title = folderName;
  }

  /* ==================== EVENT BINDINGS & INIT ==================== */

  async function initApp() {
    await window.OfficeCidcoBrain.init();
    window.OfficeCidcoBrain.setOnChangeCallback(({ finalizedCount, amendmentsCount }) => {
      $('vaultCountBadge').textContent = finalizedCount;
      $('amendmentCountBadge').textContent = amendmentsCount;
    });
    $('vaultCountBadge').textContent = window.OfficeCidcoBrain.finalizedReferences.length;
    $('amendmentCountBadge').textContent = window.OfficeCidcoBrain.learnedAmendments.length;

    window.OfficeCryptoVault.setOnLockCallback(() => {
      $('settingsApiKey').value = '';
      openPinModal();
      showToast('Session Vault Locked.', 'error');
    });

    window.OfficeRagEngine.setWorkerEventHandler(handleWorkerMessage);

    // Check if a previously connected FileSystemDirectoryHandle exists in IndexedDB
    const savedHandle = await window.OfficeRagEngine.loadSavedDirectoryHandle();
    if (savedHandle) {
      $('reconnectFolderBtn').classList.remove('hidden');
      $('reconnectFolderBtn').textContent = `↻ Reconnect "${savedHandle.name}"`;
    }

    // Hydrate any previously indexed local records
    const cachedCount = await window.OfficeRagEngine.hydrateSearchIndexFromIndexedDb();
    if (cachedCount > 0) {
      $('indexProgressLabel').textContent = `${cachedCount.toLocaleString()} cached files ready`;
    }

    // Sync PII Toggle UI
    const piiOn = window.OfficeCryptoVault.isPiiShieldEnabled();
    $('piiToggleBtn').classList.toggle('active', piiOn);
    $('piiStatusText').textContent = piiOn ? 'ON' : 'OFF';

    loadSessions();
    renderSidebarHistory();
    renderMessages();
    openPinModal();

    // PIN Form Submit
    $('pinForm').onsubmit = async (e) => {
      e.preventDefault();
      const pin = $('pinInput').value.trim();
      const errBox = $('pinError');
      errBox.classList.add('hidden');

      try {
        if (window.OfficeCryptoVault.hasExistingVault()) {
          await window.OfficeCryptoVault.unlockVault(pin);
        } else {
          const confirmPin = $('pinConfirmInput').value.trim();
          if (pin !== confirmPin) {
            throw new Error('PIN confirmation does not match.');
          }
          const initialKey = $('initialApiKeyInput').value.trim();
          await window.OfficeCryptoVault.setupNewVault(pin, initialKey);
        }
        $('pinModal').classList.add('hidden');
        showToast('Vault unlocked.');
      } catch (err) {
        errBox.textContent = err.message;
        errBox.classList.remove('hidden');
      }
    };

    // Global Ctrl+V Clipboard Image Paste Handler (WhatsApp Web / Snipping Tool)
    window.addEventListener('paste', async (e) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      const imageFiles = [];
      for (const item of items) {
        if (item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (file) imageFiles.push(file);
        }
      }
      if (imageFiles.length > 0) {
        e.preventDefault();
        await ingestFiles(imageFiles);
        showToast(`Pasted ${imageFiles.length} noting image(s) from clipboard.`);
      }
    });

    // Global Drag & Drop Support
    let dragCounter = 0;
    window.addEventListener('dragenter', (e) => {
      e.preventDefault();
      dragCounter++;
      $('dropOverlay').classList.remove('hidden');
    });
    window.addEventListener('dragleave', (e) => {
      e.preventDefault();
      dragCounter--;
      if (dragCounter <= 0) {
        dragCounter = 0;
        $('dropOverlay').classList.add('hidden');
      }
    });
    window.addEventListener('dragover', (e) => e.preventDefault());
    window.addEventListener('drop', async (e) => {
      e.preventDefault();
      dragCounter = 0;
      $('dropOverlay').classList.add('hidden');
      if (e.dataTransfer?.files?.length) {
        await ingestFiles(e.dataTransfer.files);
      }
    });

    // File Input Button
    $('fileInput').onchange = async (e) => {
      if (e.target.files?.length) {
        await ingestFiles(e.target.files);
        e.target.value = '';
      }
    };

    // Send & Enter Key
    $('sendBtn').onclick = handleSendPrompt;
    $('promptInput').onkeydown = (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        handleSendPrompt();
      }
    };
    $('promptInput').oninput = function () {
      this.style.height = 'auto';
      this.style.height = Math.min(this.scrollHeight, 180) + 'px';
    };

    // Starter Prompt Cards
    document.querySelectorAll('.starter-card').forEach((btn) => {
      btn.onclick = () => {
        $('promptInput').value = btn.getAttribute('data-prompt') || '';
        $('promptInput').focus();
      };
    });

    // Sidebar & Topbar Controls
    $('toggleSidebarBtn').onclick = () => $('sidebar').classList.toggle('collapsed');
    $('newChatBtn').onclick = () => createNewSession(true);
    $('lockVaultBtn').onclick = () => window.OfficeCryptoVault.lockVault();

    $('piiToggleBtn').onclick = () => {
      const next = !window.OfficeCryptoVault.isPiiShieldEnabled();
      window.OfficeCryptoVault.setPiiShieldEnabled(next);
      $('piiToggleBtn').classList.toggle('active', next);
      $('piiStatusText').textContent = next ? 'ON' : 'OFF';
      showToast(`Local PII Masking Shield turned ${next ? 'ON' : 'OFF'}.`);
    };

    // Connect / Reconnect Local Folder
    const handleConnectFolder = async () => {
      try {
        const handle = await window.OfficeRagEngine.connectNewFolder();
        setArchiveConnectedUI(handle.name);
        showToast(`Connected to "${handle.name}". Tier 1 scan started.`);
      } catch (err) {
        showToast(err.message, 'error');
      }
    };
    $('connectFolderBtn').onclick = handleConnectFolder;
    $('changeFolderBtn').onclick = handleConnectFolder;

    $('reconnectFolderBtn').onclick = async () => {
      try {
        const handle = await window.OfficeRagEngine.reconnectSavedFolder();
        setArchiveConnectedUI(handle.name);
        showToast(`Reconnected "${handle.name}" in 1 click.`);
      } catch (err) {
        showToast(err.message, 'error');
      }
    };

    // Indexer Pause / Resume & Priority Folder
    $('pauseResumeIndexBtn').onclick = () => {
      state.isIndexPaused = !state.isIndexPaused;
      if (state.isIndexPaused) {
        window.OfficeRagEngine.pauseIndexing();
        $('pauseResumeIndexBtn').textContent = '▶ Resume';
      } else {
        window.OfficeRagEngine.resumeIndexing();
        $('pauseResumeIndexBtn').textContent = '⏸ Pause';
      }
    };

    $('pickPrioritySubfolderBtn').onclick = () => {
      const current = $('settingsPriorityFolder').value;
      const chosen = prompt(
        'Enter subfolder path/keyword to prioritize during background indexing (e.g., Commercial/2025 or Board Notes):',
        current
      );
      if (chosen !== null) {
        $('settingsPriorityFolder').value = chosen;
        window.OfficeRagEngine.setPriorityFolder(chosen);
        showToast(chosen ? `Prioritizing subfolder: ${chosen}` : 'Priority filter cleared.');
      }
    };

    // Settings Modal
    $('openSettingsBtn').onclick = () => {
      $('settingsApiKey').value = window.OfficeCryptoVault.getApiKey();
      $('settingsAutoLock').value = String(window.OfficeCryptoVault.prefs.autoLockMinutes || 15);
      $('settingsCustomPii').value = window.OfficeCryptoVault.getCustomPiiTerms().join(', ');
      $('settingsModal').classList.remove('hidden');
    };

    $('saveSettingsBtn').onclick = async () => {
      try {
        await window.OfficeCryptoVault.setApiKey($('settingsApiKey').value);
        window.OfficeCryptoVault.setAutoLockMinutes($('settingsAutoLock').value);
        const terms = $('settingsCustomPii')
          .value.split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        window.OfficeCryptoVault.setCustomPiiTerms(terms);
        window.OfficeRagEngine.setPriorityFolder($('settingsPriorityFolder').value);
        $('settingsModal').classList.add('hidden');
        showToast('Encrypted settings saved.');
      } catch (err) {
        showToast(err.message, 'error');
      }
    };

    $('applyPriorityFolderBtn').onclick = () => {
      const val = $('settingsPriorityFolder').value;
      window.OfficeRagEngine.setPriorityFolder(val);
      showToast('Priority folder updated.');
    };

    // Export / Import Brain JSON
    $('exportBrainBtn').onclick = () => {
      const jsonStr = window.OfficeCidcoBrain.exportBrainToJson();
      const blob = new Blob([jsonStr], { type: 'application/json' });
      const dateStr = new Date().toISOString().slice(0, 10);
      window.OfficeDocxEngine.triggerBlobDownload(blob, `CIDCO_OfficeVault_Brain_${dateStr}.json`);
      showToast('Brain JSON exported for Multi-PC sync.');
    };

    $('importBrainInput').onchange = async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        const res = await window.OfficeCidcoBrain.importBrainFromJson(text);
        showToast(`Imported ${res.importedRefs} reference(s) & ${res.importedRules} rule(s).`);
      } catch (err) {
        showToast(`Import Failed: ${err.message}`, 'error');
      }
      e.target.value = '';
    };

    // Vault & Rulebook Inspector Modal
    $('openVaultBtn').onclick = () => {
      renderVaultInspector();
      $('vaultModal').classList.remove('hidden');
    };

    document.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.onclick = () => {
        document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
        document.querySelectorAll('.tab-panel').forEach((p) => p.classList.add('hidden'));
        btn.classList.add('active');
        $(btn.getAttribute('data-tab')).classList.remove('hidden');
      };
    });

    $('addManualReferenceBtn').onclick = () => $('manualRefForm').classList.remove('hidden');
    $('cancelManualRefBtn').onclick = () => $('manualRefForm').classList.add('hidden');
    $('saveManualRefBtn').onclick = async () => {
      try {
        await window.OfficeCidcoBrain.saveFinalizedReference({
          title: $('manualRefTitle').value,
          category: $('manualRefCategory').value,
          content: $('manualRefContent').value,
          sourceFileName: 'Manual Entry'
        });
        $('manualRefTitle').value = '';
        $('manualRefContent').value = '';
        $('manualRefForm').classList.add('hidden');
        renderVaultInspector();
        showToast('Saved finalized CIDCO template to Vault.');
      } catch (err) {
        showToast(err.message, 'error');
      }
    };

    // Close Modal Buttons
    document.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.onclick = () => {
        const targetId = btn.getAttribute('data-close-modal');
        $(targetId).classList.add('hidden');
      };
    });
  }

  window.addEventListener('DOMContentLoaded', initApp);
})();
