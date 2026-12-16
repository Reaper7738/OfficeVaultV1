/**
 * app.js
 * Main UI Controller for OfficeVault AI:
 * - Multi-tab workspace with "+ New Tab", auto-category routing, and in-chat 🔍 search
 * - Zero toggle buttons anywhere in the UI
 * - Quick-Label "⭐ Save as Finalized Draft" (0 API credits)
 * - Manual "🔍 Pick File" modal for local archive files
 * - Auto-sanitization of stray LaTeX spacing ($$\text{ }$$) + clean official document layout
 * - XSS-safe Markdown rendering and full encrypted session persistence
 */

(function () {
  'use strict';

  const state = {
    activeSessionId: null,
    activeCategoryFilter: 'ALL',
    searchQuery: '',
    pendingAttachments: [],
    pinnedArchiveFiles: [], // [{ path, name, ext, category }]
    quickSaveDraftSourceText: '',
    isGenerating: false,
    isIndexPaused: false
  };

  const $ = (id) => document.getElementById(id);

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  /**
   * Strips any stray LaTeX spacing artifacts (e.g., $$\text{ }$$) and normalizes
   * blank lines so screen output, clipboard copy, and .DOCX export stay clean.
   */
  function sanitizeOfficialDraftText(rawText) {
    if (!rawText) return '';
    return rawText
      .replace(/\$\$\s*\\text\{[^}]*\}\s*\$\$/g, '\n\n')
      .replace(/\$\$\s*\\quad\s*\$\$/g, '\n\n')
      .replace(/\$\$\s*\$\$/g, '\n\n')
      .replace(/\\text\{\s*\}/g, '')
      .replace(/\n{4,}/g, '\n\n\n')
      .trim();
  }

  function detectDocumentCategory(text) {
    const t = String(text || '').toLowerCase();
    if (/\b(board|agenda|resolution|\bbr\b)\b/.test(t)) return 'Board Notes';
    if (/\b(jmd|vc\s*&\s*md|vc\s+and\s+md|hon'ble\s+vc|hon'ble\s+jmd)\b/.test(t)) {
      return 'JMD / VC Notes';
    }
    if (/\b(account|accounts|refund|emd|planning|demarcation|superimposition|legal|writ|affidavit)\b/.test(t)) {
      return 'Accounts / Planning / Legal';
    }
    if (/\b(letter|corrigendum|yours faithfully|sir\/madam|to,)\b/.test(t)) {
      return 'Letters & Corrigenda';
    }
    return 'Office Notings';
  }

  /**
   * XSS-safe Markdown-to-HTML renderer with built-in fallback if external marked CDN is unavailable.
   */
  function renderSafeMarkdownHtml(cleanText) {
    const escaped = escapeHtml(cleanText);
    if (typeof marked !== 'undefined') {
      marked.setOptions({ breaks: true, gfm: true });
      return marked.parse(escaped);
    }

    return escaped
      .replace(/^### (.*)$/gm, '<h3>$1</h3>')
      .replace(/^## (.*)$/gm, '<h2>$1</h2>')
      .replace(/^# (.*)$/gm, '<h1>$1</h1>')
      .replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')
      .replace(/\*(.*?)\*/g, '<em>$1</em>')
      .replace(/&lt;br\s*\/?&gt;/gi, '<br>')
      .replace(/\n/g, '<br>');
  }

  function showToast(message, type = 'success') {
    const container = $('toastContainer');
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.textContent = message;
    container.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      setTimeout(() => el.remove(), 250);
    }, 3400);
  }

  function getSessions() {
    return window.OfficeCryptoVault.vaultData.sessions || [];
  }

  function getActiveSession() {
    const sessions = getSessions();
    return sessions.find((s) => s.id === state.activeSessionId) || sessions[0] || null;
  }

  async function createNewTab(render = true, initialCategory = 'Office Notings') {
    const sess = {
      id: 'tab_' + Date.now() + '_' + Math.random().toString(36).slice(2, 5),
      title: 'New Draft Tab',
      category: initialCategory,
      updatedAt: new Date().toISOString(),
      messages: []
    };
    window.OfficeCryptoVault.vaultData.sessions.unshift(sess);
    state.activeSessionId = sess.id;
    state.pinnedArchiveFiles = [];
    renderPinnedArchiveBar();
    await window.OfficeCryptoVault.persistVaultData();

    if (render) {
      renderWorkspaceTabsAndSidebar();
      renderMessages();
    }
    return sess;
  }

  function setCategoryFilter(category) {
    state.activeCategoryFilter = category;
    document.querySelectorAll('.cat-tab').forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-category') === category);
    });
    renderWorkspaceTabsAndSidebar();
  }

  function getFilteredSessions() {
    const q = state.searchQuery.toLowerCase().trim();
    return getSessions().filter((s) => {
      const catMatch =
        state.activeCategoryFilter === 'ALL' || s.category === state.activeCategoryFilter;
      if (!catMatch) return false;
      if (!q) return true;
      if ((s.title || '').toLowerCase().includes(q)) return true;
      return (s.messages || []).some((m) => (m.text || '').toLowerCase().includes(q));
    });
  }

  function renderWorkspaceTabsAndSidebar() {
    const tabsBar = $('workspaceTabsBar');
    const sideList = $('chatHistoryList');
    tabsBar.innerHTML = '';
    sideList.innerHTML = '';

    const visibleSessions = getFilteredSessions();

    for (const sess of visibleSessions) {
      // Top horizontal workspace tab
      const tab = document.createElement('div');
      tab.className = `ws-tab ${sess.id === state.activeSessionId ? 'active' : ''}`;
      tab.title = `${sess.title} [${sess.category}]`;

      const titleEl = document.createElement('span');
      titleEl.className = 'ws-tab-title';
      titleEl.textContent = sess.title;

      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'ws-tab-close';
      closeBtn.textContent = '✕';
      closeBtn.onclick = async (e) => {
        e.stopPropagation();
        await closeTabById(sess.id);
      };

      tab.appendChild(titleEl);
      tab.appendChild(closeBtn);
      tab.onclick = () => {
        state.activeSessionId = sess.id;
        renderWorkspaceTabsAndSidebar();
        renderMessages();
      };
      tabsBar.appendChild(tab);

      // Left sidebar session row
      const sideItem = document.createElement('div');
      sideItem.className = `history-item ${sess.id === state.activeSessionId ? 'active' : ''}`;

      const sideTitle = document.createElement('span');
      sideTitle.className = 'history-title';
      sideTitle.textContent = `${sess.title}`;

      const sideDel = document.createElement('button');
      sideDel.type = 'button';
      sideDel.className = 'history-del';
      sideDel.textContent = '✕';
      sideDel.onclick = async (e) => {
        e.stopPropagation();
        await closeTabById(sess.id);
      };

      sideItem.appendChild(sideTitle);
      sideItem.appendChild(sideDel);
      sideItem.onclick = () => {
        state.activeSessionId = sess.id;
        renderWorkspaceTabsAndSidebar();
        renderMessages();
      };
      sideList.appendChild(sideItem);
    }
  }

  async function closeTabById(id) {
    window.OfficeCryptoVault.vaultData.sessions = getSessions().filter((s) => s.id !== id);
    if (getSessions().length === 0) {
      await createNewTab(false);
    } else if (state.activeSessionId === id) {
      state.activeSessionId = getSessions()[0].id;
    }
    await window.OfficeCryptoVault.persistVaultData();
    renderWorkspaceTabsAndSidebar();
    renderMessages();
  }

  function renderMessages() {
    const container = $('messagesContainer');
    const session = getActiveSession();

    Array.from(container.querySelectorAll('.msg-row')).forEach((el) => el.remove());

    if (!session || session.messages.length === 0) {
      $('welcomeScreen').classList.remove('hidden');
      return;
    }

    $('welcomeScreen').classList.add('hidden');

    for (const msg of session.messages) {
      container.appendChild(buildMessageRowElement(msg));
    }

    container.scrollTop = container.scrollHeight;
  }

  function buildMessageRowElement(msg) {
    const row = document.createElement('div');
    row.className = `msg-row ${msg.role}`;

    const meta = document.createElement('div');
    meta.className = 'msg-meta';
    const timeStr = new Date(msg.timestamp).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit'
    });
    meta.textContent =
      msg.role === 'user'
        ? `Officer • ${timeStr}`
        : `OfficeVault AI (${msg.model || 'Encrypted Vault'}) • ${timeStr}`;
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

    const cleanedText =
      msg.role === 'assistant' ? sanitizeOfficialDraftText(msg.text || '') : msg.text || '';

    const contentDiv = document.createElement('div');
    if (msg.role === 'assistant') {
      contentDiv.className = 'official-sheet';
      contentDiv.innerHTML = renderSafeMarkdownHtml(cleanedText);

      contentDiv.querySelectorAll('br').forEach((br) => {
        const prev = br.previousSibling;
        if (prev && prev.nodeName === 'BR') {
          const spacer = document.createElement('div');
          spacer.className = 'sig-spacer';
          br.replaceWith(spacer);
        }
      });
    } else {
      contentDiv.textContent = cleanedText;
    }
    bubble.appendChild(contentDiv);

    if (msg.role === 'assistant' && Array.isArray(msg.precedents) && msg.precedents.length > 0) {
      const precBox = document.createElement('div');
      precBox.className = 'precedents-box';

      const precHead = document.createElement('div');
      precHead.className = 'precedents-header';
      precHead.textContent = `RETRIEVED HIGH-CONFIDENCE PRECEDENTS (${msg.precedents.length} MAX 3):`;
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

    if (cleanedText && cleanedText.length > 20) {
      const actions = document.createElement('div');
      actions.className = 'msg-actions';

      if (msg.role === 'assistant') {
        const copyBtn = document.createElement('button');
        copyBtn.type = 'button';
        copyBtn.className = 'btn btn-secondary btn-xs';
        copyBtn.textContent = '📋 Copy Clean Text';
        copyBtn.onclick = async () => {
          const cleanForWord = window.OfficeDocxEngine.toCleanPlainText(cleanedText);
          await navigator.clipboard.writeText(cleanForWord);
          showToast('Clean official text copied to clipboard.');
        };

        const docxBtn = document.createElement('button');
        docxBtn.type = 'button';
        docxBtn.className = 'btn btn-secondary btn-xs';
        const matchedDocx = (msg.precedents || []).find(
          (p) => p.sourceType === 'LOCAL_ARCHIVE' && p.ext === 'docx'
        );
        docxBtn.textContent = matchedDocx
          ? '📘 Download .DOCX (Clone Precedent)'
          : '📄 Download Official .DOCX';
        docxBtn.onclick = () => handleExportDocx(cleanedText, matchedDocx);

        actions.appendChild(copyBtn);
        actions.appendChild(docxBtn);
      }

      const saveDraftBtn = document.createElement('button');
      saveDraftBtn.type = 'button';
      saveDraftBtn.className = 'btn btn-primary btn-xs';
      saveDraftBtn.textContent = '⭐ Save as Finalized Draft';
      saveDraftBtn.onclick = () => openQuickSaveModal(cleanedText);
      actions.appendChild(saveDraftBtn);

      bubble.appendChild(actions);
    }

    row.appendChild(bubble);
    return row;
  }

  /**
   * Opens the Quick-Label Save as Finalized Draft modal (0 API credits).
   */
  function openQuickSaveModal(rawDraftText) {
    const clean = sanitizeOfficialDraftText(rawDraftText);
    if (!clean || clean.length < 15) {
      showToast('Paste or select a draft before saving to the Finalized Vault.', 'error');
      return;
    }

    state.quickSaveDraftSourceText = clean;
    $('quickSaveTitleInput').value = window.OfficeCidcoBrain.extractSuggestedTitle(clean);
    $('quickSaveCategorySelect').value = detectDocumentCategory(clean);
    $('quickSavePreviewText').textContent = clean.slice(0, 600) + (clean.length > 600 ? '...' : '');
    $('quickSaveModal').classList.remove('hidden');
    setTimeout(() => $('quickSaveTitleInput').focus(), 40);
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
        showToast('Generated official .DOCX document.');
      }
      const stamp = new Date().toISOString().slice(0, 10);
      window.OfficeDocxEngine.triggerBlobDownload(blob, `Official_Draft_${stamp}.docx`);
    } catch (err) {
      showToast(`DOCX Export Error: ${err.message}`, 'error');
    }
  }

  async function ingestFiles(fileList) {
    for (const file of Array.from(fileList)) {
      const ext = file.name.split('.').pop().toLowerCase();

      if (file.type.startsWith('image/') || ['jpg', 'jpeg', 'png', 'webp', 'tif', 'tiff'].includes(ext)) {
        const dataUrl = await fileToDownscaledJpegDataUrl(file);
        state.pendingAttachments.push({
          name: file.name || `Noting_Scan_${Date.now()}.jpg`,
          mimeType: 'image/jpeg',
          base64: dataUrl.split(',')[1],
          previewUrl: dataUrl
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

        state.pendingAttachments.push({
          name: file.name,
          mimeType: 'image/jpeg',
          base64: dataUrl.split(',')[1],
          previewUrl: dataUrl
        });
      } else if (ext === 'docx' && typeof JSZip !== 'undefined') {
        const zip = await JSZip.loadAsync(await file.arrayBuffer());
        const docXml = zip.file('word/document.xml');
        const txt = docXml
          ? (await docXml.async('string'))
              .replace(/<w:p[^>]*>/g, '\n')
              .replace(/<[^>]+>/g, ' ')
              .replace(/\s+/g, ' ')
              .trim()
          : '';
        state.pendingAttachments.push({
          name: file.name,
          mimeType: 'text/plain',
          base64: null,
          previewUrl: null,
          extractedText: txt.slice(0, 8000)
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
      rm.type = 'button';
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

  function renderPinnedArchiveBar() {
    const bar = $('pinnedArchiveBar');
    bar.innerHTML = '';
    if (state.pinnedArchiveFiles.length === 0) {
      bar.classList.add('hidden');
      return;
    }

    bar.classList.remove('hidden');
    state.pinnedArchiveFiles.forEach((item, idx) => {
      const chip = document.createElement('div');
      chip.className = 'attach-chip';
      const lbl = document.createElement('span');
      lbl.textContent = `📌 Pinned Archive: ${item.name}`;
      const rm = document.createElement('button');
      rm.type = 'button';
      rm.className = 'attach-remove';
      rm.textContent = '✕';
      rm.onclick = () => {
        state.pinnedArchiveFiles.splice(idx, 1);
        renderPinnedArchiveBar();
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
    const pinnedPaths = state.pinnedArchiveFiles.map((f) => f.path);

    if (!rawPrompt && attachments.length === 0 && pinnedPaths.length === 0) return;

    const effectivePrompt =
      rawPrompt ||
      'Examine the attached document/image, extract exact File Number, Subject, Reference, page notations, and last remarks, and draft the exact next chronological official note or letter.';

    let session = getActiveSession();
    if (!session) {
      session = await createNewTab(false);
    }

    // Auto-detect category and automatically switch the workspace into that sorted tab category
    const detectedCat = detectDocumentCategory(effectivePrompt);
    session.category = detectedCat;
    if (session.messages.length === 0) {
      session.title = effectivePrompt.slice(0, 42) + (effectivePrompt.length > 42 ? '...' : '');
    }
    setCategoryFilter(detectedCat);

    const attachedDocxText = attachments
      .filter((a) => a.extractedText)
      .map((a) => `\n[Attached File: ${a.name}]\n${a.extractedText}`)
      .join('\n');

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
    renderWorkspaceTabsAndSidebar();
    renderMessages();

    state.isGenerating = true;
    $('sendBtn').disabled = true;

    const container = $('messagesContainer');
    const typingRow = document.createElement('div');
    typingRow.className = 'msg-row assistant';
    typingRow.innerHTML = `<div class="msg-bubble"><span class="typing-dots">Checking encrypted vault &amp; matching precedents</span></div>`;
    container.appendChild(typingRow);
    container.scrollTop = container.scrollHeight;

    try {
      const apiKey = window.OfficeCryptoVault.getApiKey();
      const model = $('modelSelect').value;

      // If an image was pasted with a short prompt and archive is connected, extract plot/file IDs
      let retrievalQuery = effectivePrompt;
      const firstImage = attachments.find((a) => a.base64);
      if (firstImage && effectivePrompt.length < 140 && window.OfficeRagEngine.catalogMap.size > 0) {
        const extractedIds = await window.OfficeRagEngine.extractIdentifiersFromImage(
          apiKey,
          firstImage
        );
        if (extractedIds) {
          retrievalQuery = `${effectivePrompt} ${extractedIds}`;
        }
      }

      const candidates = window.OfficeRagEngine.retrieveCandidates(
        retrievalQuery,
        window.OfficeCidcoBrain.finalizedReferences,
        pinnedPaths
      );

      const combinedPrompt = attachedDocxText
        ? `${effectivePrompt}\n${attachedDocxText}`
        : effectivePrompt;

      const { maskedText, tokenMap } = window.OfficeCryptoVault.maskText(combinedPrompt);

      const rawDraft = await window.OfficeRagEngine.generateDraft({
        apiKey,
        model,
        systemInstruction: window.OfficeCidcoBrain.buildSystemPrompt(),
        conversationHistory: session.messages.slice(0, -1),
        userPrompt: maskedText,
        userImages: attachments.filter((a) => a.base64),
        retrievedCandidates: candidates
      });

      const unmaskedDraft = window.OfficeCryptoVault.unmaskText(rawDraft, tokenMap);
      const finalDraft = sanitizeOfficialDraftText(unmaskedDraft);

      // Update tab category from generated draft if clearer
      const refinedCat = detectDocumentCategory(finalDraft);
      if (refinedCat !== 'Office Notings' && session.category === 'Office Notings') {
        session.category = refinedCat;
        setCategoryFilter(refinedCat);
      }

      typingRow.remove();

      session.messages.push({
        role: 'assistant',
        text: finalDraft,
        model,
        precedents: candidates,
        timestamp: new Date().toISOString()
      });

      await window.OfficeCryptoVault.persistVaultData();
      renderWorkspaceTabsAndSidebar();
      renderMessages();
    } catch (err) {
      typingRow.remove();
      session.messages.push({
        role: 'assistant',
        text: `⚠️ **Drafting Error:** ${err.message}`,
        model: $('modelSelect').value,
        timestamp: new Date().toISOString()
      });
      await window.OfficeCryptoVault.persistVaultData();
      renderMessages();
    } finally {
      state.isGenerating = false;
      $('sendBtn').disabled = false;
    }
  }

  function openPinModal() {
    document.body.classList.add('vault-locked');
    const hasVault = window.OfficeCryptoVault.hasExistingVault();
    $('pinModalTitle').textContent = hasVault
      ? 'Unlock OfficeVault AI'
      : 'Create Master Session PIN';
    $('pinModalSubtitle').textContent = hasVault
      ? 'Enter your 4–6 digit PIN to decrypt your local vault.'
      : 'Set a 4–6 digit PIN to encrypt your API key, drafts, and rules with AES-256-GCM.';
    $('pinSetupFields').classList.toggle('hidden', hasVault);
    $('pinSubmitBtn').textContent = hasVault ? 'Unlock Encrypted Vault' : 'Create & Unlock Vault';
    $('pinInput').value = '';
    $('pinConfirmInput').value = '';
    $('pinError').classList.add('hidden');

    const lockSecs = window.OfficeCryptoVault.getLockoutRemainingSeconds();
    const lockBanner = $('pinLockoutTimer');
    if (lockSecs > 0) {
      lockBanner.textContent = `Vault temporarily locked due to failed attempts. Try again in ${lockSecs}s.`;
      lockBanner.classList.remove('hidden');
    } else {
      lockBanner.classList.add('hidden');
    }

    $('pinModal').classList.remove('hidden');
    setTimeout(() => $('pinInput').focus(), 40);
  }

  function renderVaultInspector() {
    const refs = window.OfficeCidcoBrain.finalizedReferences;
    const rules = window.OfficeCidcoBrain.customRules;

    $('tabFinalizedCount').textContent = refs.length;
    $('tabRulesCount').textContent = rules.length;
    $('formatGuidePreview').textContent = window.OfficeCidcoBrain.getRulebookText();

    const finList = $('finalizedList');
    finList.innerHTML = refs.length
      ? ''
      : '<p class="muted-text">No finalized drafts saved yet. Click "⭐ Save as Finalized Draft" in chat to store approved templates with 0 API credits.</p>';

    for (const r of refs) {
      const card = document.createElement('div');
      card.className = 'vault-item-card';
      card.innerHTML = `
        <div class="vault-item-head">
          <span class="vault-item-title">⭐ ${escapeHtml(r.title)} <small class="muted-text">(${escapeHtml(r.category)} • ${escapeHtml(r.language)})</small></span>
          <button type="button" class="btn btn-danger-soft btn-xs" data-del-ref="${escapeHtml(r.id)}">Delete</button>
        </div>
        <div class="vault-item-body">${escapeHtml(r.content.slice(0, 420))}${r.content.length > 420 ? '...' : ''}</div>
      `;
      card.querySelector('[data-del-ref]').onclick = async () => {
        await window.OfficeCidcoBrain.deleteFinalizedReference(r.id);
        renderVaultInspector();
      };
      finList.appendChild(card);
    }

    const rulesList = $('customRulesList');
    rulesList.innerHTML = rules.length
      ? ''
      : '<p class="muted-text">No custom rules or circulars added yet. Add your internal circulars, BR numbers, or designation instructions here—stored 100% locally in encrypted form.</p>';

    for (const rule of rules) {
      const card = document.createElement('div');
      card.className = 'vault-item-card';
      card.innerHTML = `
        <div class="vault-item-head">
          <span class="vault-item-title">[${escapeHtml(rule.ruleType)}]</span>
          <button type="button" class="btn btn-danger-soft btn-xs" data-del-rule="${escapeHtml(rule.id)}">Remove</button>
        </div>
        <div class="vault-item-body">${escapeHtml(rule.ruleText)}</div>
      `;
      card.querySelector('[data-del-rule]').onclick = async () => {
        await window.OfficeCidcoBrain.deleteCustomRule(rule.id);
        renderVaultInspector();
      };
      rulesList.appendChild(card);
    }
  }

  function renderArchivePickerList(query = '') {
    const list = $('archivePickerList');
    const stats = $('archivePickerStats');
    const total = window.OfficeRagEngine.catalogMap.size;

    if (total === 0) {
      stats.textContent = 'No local folder files indexed yet. Connect your local folder from the left sidebar.';
      list.innerHTML = '';
      return;
    }

    const matches = window.OfficeRagEngine.searchCatalogByFilename(query, 35);
    stats.textContent = `Showing ${matches.length} matching file(s) out of ${total.toLocaleString()} indexed files (max 3 can be pinned).`;
    list.innerHTML = '';

    for (const item of matches) {
      const row = document.createElement('div');
      row.className = 'picker-item';
      row.innerHTML = `
        <div style="min-width:0;">
          <div style="font-weight:600; font-size:13px; overflow:hidden; text-overflow:ellipsis;">${escapeHtml(item.name)}</div>
          <div class="muted-text" style="font-size:11px; overflow:hidden; text-overflow:ellipsis;">${escapeHtml(item.folder || 'Root')} • ${escapeHtml(item.category)}</div>
        </div>
        <button type="button" class="btn btn-primary btn-xs">Pin File</button>
      `;
      row.onclick = () => {
        if (state.pinnedArchiveFiles.some((p) => p.path === item.path)) {
          showToast('File already pinned.');
          return;
        }
        if (state.pinnedArchiveFiles.length >= 3) {
          showToast('Maximum 3 archive files can be pinned at once.', 'error');
          return;
        }
        state.pinnedArchiveFiles.push(item);
        renderPinnedArchiveBar();
        $('archivePickerModal').classList.add('hidden');
        showToast(`Pinned "${item.name}" to your prompt.`);
      };
      list.appendChild(row);
    }
  }

  function handleWorkerMessage(msg) {
    if (msg.type === 'TIER1_PROGRESS') {
      $('indexProgressLabel').textContent = `Scanning folder: ${msg.totalDiscovered.toLocaleString()} files...`;
      renderCategoryChips(msg.categoryCounts);
    } else if (msg.type === 'TIER1_COMPLETE') {
      $('indexProgressLabel').textContent = `Found ${msg.totalDiscovered.toLocaleString()} files • Syncing metadata...`;
      renderCategoryChips(msg.categoryCounts);
    } else if (msg.type === 'TIER2_BATCH') {
      const pct = msg.totalFiles > 0 ? Math.round((msg.processedCount / msg.totalFiles) * 100) : 100;
      $('indexProgressLabel').textContent = `Synced ${msg.processedCount.toLocaleString()} / ${msg.totalFiles.toLocaleString()}`;
      $('indexPercentLabel').textContent = `${pct}%`;
      $('indexProgressBar').style.width = `${pct}%`;
    } else if (msg.type === 'TIER2_COMPLETE') {
      $('indexProgressLabel').textContent = `Ready (${msg.totalFiles.toLocaleString()} files indexed)`;
      $('indexPercentLabel').textContent = '100%';
      $('indexProgressBar').style.width = '100%';
      showToast(`Metadata sync complete (${msg.totalFiles.toLocaleString()} files ready).`);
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

  async function initApp() {
    if (typeof pdfjsLib !== 'undefined') {
      pdfjsLib.GlobalWorkerOptions.workerSrc =
        'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
    }

    await window.OfficeCryptoVault.init();
    await window.OfficeRagEngine.init();

    window.OfficeCidcoBrain.setOnChangeCallback(({ finalizedCount, rulesCount }) => {
      $('vaultCountBadge').textContent = finalizedCount;
      $('ruleCountBadge').textContent = rulesCount;
    });

    window.OfficeCryptoVault.setOnLockCallback(() => {
      $('settingsApiKey').value = '';
      openPinModal();
    });

    window.OfficeRagEngine.setWorkerEventHandler(handleWorkerMessage);

    const savedHandle = await window.OfficeRagEngine.loadSavedDirectoryHandle();
    if (savedHandle) {
      $('reconnectFolderBtn').classList.remove('hidden');
      $('reconnectFolderBtn').textContent = `↻ Reconnect "${savedHandle.name}"`;
    }

    const cachedCount = await window.OfficeRagEngine.hydrateSearchIndexFromIndexedDb();
    if (cachedCount > 0) {
      $('indexProgressLabel').textContent = `${cachedCount.toLocaleString()} cached files ready`;
    }

    openPinModal();

    // PIN Unlock / Setup Handler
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

        document.body.classList.remove('vault-locked');
        $('pinModal').classList.add('hidden');

        $('vaultCountBadge').textContent = window.OfficeCidcoBrain.finalizedReferences.length;
        $('ruleCountBadge').textContent = window.OfficeCidcoBrain.customRules.length;

        if (getSessions().length === 0) {
          await createNewTab(false);
        } else {
          state.activeSessionId = getSessions()[0].id;
        }

        renderWorkspaceTabsAndSidebar();
        renderMessages();
        showToast('Encrypted vault unlocked.');
      } catch (err) {
        errBox.textContent = err.message;
        errBox.classList.remove('hidden');
      }
    };

    // Clipboard Image Paste (Ctrl+V)
    window.addEventListener('paste', async (e) => {
      if (!window.OfficeCryptoVault.isUnlocked) return;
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
        showToast(`Pasted ${imageFiles.length} scan image(s) from clipboard.`);
      }
    });

    // Drag & Drop File Upload
    let dragCounter = 0;
    window.addEventListener('dragenter', (e) => {
      if (!window.OfficeCryptoVault.isUnlocked) return;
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
      if (window.OfficeCryptoVault.isUnlocked && e.dataTransfer?.files?.length) {
        await ingestFiles(e.dataTransfer.files);
      }
    });

    $('fileInput').onchange = async (e) => {
      if (e.target.files?.length) {
        await ingestFiles(e.target.files);
        e.target.value = '';
      }
    };

    // Composer Buttons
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

    // Quick-Label Save as Finalized Draft (0 API Credits)
    $('quickSaveDraftBtn').onclick = () => {
      const draftText = $('promptInput').value.trim();
      if (!draftText) {
        showToast('Paste your approved note/letter in the box first, then click Save as Finalized Draft.', 'error');
        return;
      }
      openQuickSaveModal(draftText);
    };

    $('confirmQuickSaveBtn').onclick = async () => {
      try {
        const entry = await window.OfficeCidcoBrain.saveFinalizedReference({
          title: $('quickSaveTitleInput').value,
          category: $('quickSaveCategorySelect').value,
          content: state.quickSaveDraftSourceText,
          sourceFileName: 'Quick-Saved Finalized Draft'
        });
        $('quickSaveModal').classList.add('hidden');
        if ($('promptInput').value.trim() === state.quickSaveDraftSourceText) {
          $('promptInput').value = '';
          $('promptInput').style.height = 'auto';
        }
        showToast(`Saved "${entry.title}" to Encrypted Vault (0 API credits used).`);
      } catch (err) {
        showToast(err.message, 'error');
      }
    };

    // Manual Archive File Picker
    $('pickArchiveFileBtn').onclick = () => {
      $('archiveSearchInput').value = '';
      renderArchivePickerList('');
      $('archivePickerModal').classList.remove('hidden');
      setTimeout(() => $('archiveSearchInput').focus(), 40);
    };
    $('archiveSearchInput').oninput = (e) => renderArchivePickerList(e.target.value);

    // Multi-Tab & Category Controls
    $('newChatBtn').onclick = () => createNewTab(true);
    $('inlineNewTabBtn').onclick = () => createNewTab(true);
    $('toggleSidebarBtn').onclick = () => $('sidebar').classList.toggle('collapsed');
    $('lockVaultBtn').onclick = () => window.OfficeCryptoVault.lockVault();

    document.querySelectorAll('.cat-tab').forEach((btn) => {
      btn.onclick = () => setCategoryFilter(btn.getAttribute('data-category'));
    });

    $('workspaceSearchToggleBtn').onclick = () => {
      $('workspaceSearchBar').classList.toggle('hidden');
      if (!$('workspaceSearchBar').classList.contains('hidden')) {
        $('workspaceSearchInput').focus();
      }
    };
    $('workspaceSearchInput').oninput = (e) => {
      state.searchQuery = e.target.value;
      renderWorkspaceTabsAndSidebar();
    };
    $('clearWorkspaceSearchBtn').onclick = () => {
      state.searchQuery = '';
      $('workspaceSearchInput').value = '';
      $('workspaceSearchBar').classList.add('hidden');
      renderWorkspaceTabsAndSidebar();
    };

    document.querySelectorAll('.starter-card').forEach((btn) => {
      btn.onclick = () => {
        $('promptInput').value = btn.getAttribute('data-prompt') || '';
        $('promptInput').focus();
      };
    });

    // Local Archive Controls (Non-Destructive)
    const handleConnectFolder = async () => {
      try {
        const handle = await window.OfficeRagEngine.connectNewFolder();
        setArchiveConnectedUI(handle.name);
        showToast(`Connected "${handle.name}". Fast metadata sync started.`);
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
        showToast(`Reconnected "${handle.name}" (preserved cached index).`);
      } catch (err) {
        showToast(err.message, 'error');
      }
    };

    $('deleteFolderCacheBtn').onclick = async () => {
      if (!confirm('Delete the stored local folder catalog cache from this browser?')) return;
      await window.OfficeRagEngine.clearStoredFolderData();
      $('reconnectFolderBtn').classList.add('hidden');
      $('indexProgressLabel').textContent = '0 cached files';
      $('indexPercentLabel').textContent = '0%';
      $('indexProgressBar').style.width = '0%';
      showToast('Stored folder catalog cleared.');
    };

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
        'Enter subfolder keyword to prioritize during scan (e.g., Commercial/2026):',
        current
      );
      if (chosen !== null) {
        $('settingsPriorityFolder').value = chosen;
        window.OfficeRagEngine.setPriorityFolder(chosen);
        showToast(chosen ? `Priority folder set: ${chosen}` : 'Priority filter cleared.');
      }
    };

    // Encrypted Vault Modal Controls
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
          sourceFileName: 'Manual Vault Entry'
        });
        $('manualRefTitle').value = '';
        $('manualRefContent').value = '';
        $('manualRefForm').classList.add('hidden');
        renderVaultInspector();
        showToast('Saved finalized draft to encrypted vault (0 API credits).');
      } catch (err) {
        showToast(err.message, 'error');
      }
    };

    $('addCustomRuleBtn').onclick = () => $('customRuleForm').classList.remove('hidden');
    $('cancelCustomRuleBtn').onclick = () => $('customRuleForm').classList.add('hidden');
    $('saveCustomRuleBtn').onclick = async () => {
      try {
        await window.OfficeCidcoBrain.addCustomRule({
          ruleType: $('customRuleType').value,
          ruleText: $('customRuleText').value
        });
        $('customRuleText').value = '';
        $('customRuleForm').classList.add('hidden');
        renderVaultInspector();
        showToast('Saved custom rule to encrypted vault.');
      } catch (err) {
        showToast(err.message, 'error');
      }
    };

    // Settings & Backup Modal Controls
    $('openSettingsBtn').onclick = () => {
      $('settingsApiKey').value = window.OfficeCryptoVault.getApiKey();
      $('settingsCustomPii').value = window.OfficeCryptoVault.getCustomPiiTerms().join(', ');
      $('settingsModal').classList.remove('hidden');
    };

    $('saveSettingsBtn').onclick = async () => {
      try {
        await window.OfficeCryptoVault.setApiKey($('settingsApiKey').value);
        const terms = $('settingsCustomPii')
          .value.split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        await window.OfficeCryptoVault.setCustomPiiTerms(terms);
        window.OfficeRagEngine.setPriorityFolder($('settingsPriorityFolder').value);
        $('settingsModal').classList.add('hidden');
        showToast('Encrypted settings saved.');
      } catch (err) {
        showToast(err.message, 'error');
      }
    };

    $('applyPriorityFolderBtn').onclick = () => {
      window.OfficeRagEngine.setPriorityFolder($('settingsPriorityFolder').value);
      showToast('Priority folder updated.');
    };

    $('exportBrainBtn').onclick = () => {
      const jsonStr = window.OfficeCidcoBrain.exportBrainToJson();
      const blob = new Blob([jsonStr], { type: 'application/json' });
      const dateStr = new Date().toISOString().slice(0, 10);
      window.OfficeDocxEngine.triggerBlobDownload(blob, `OfficeVault_Brain_${dateStr}.json`);
      showToast('Brain backup exported.');
    };

    $('importBrainInput').onchange = async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        const res = await window.OfficeCidcoBrain.importBrainFromJson(text);
        showToast(`Imported ${res.importedRefs} draft(s) and ${res.importedRules} rule(s).`);
      } catch (err) {
        showToast(`Import Error: ${err.message}`, 'error');
      }
      e.target.value = '';
    };

    document.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.onclick = () => {
        const targetId = btn.getAttribute('data-close-modal');
        $(targetId).classList.add('hidden');
      };
    });
  }

  window.addEventListener('DOMContentLoaded', initApp);
})();
