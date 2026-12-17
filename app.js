/**
 * app.js
 * Main UI Controller for OfficeVault AI (Update 3 - Hardened Login)
 */

(function () {
  'use strict';

  const state = {
    activeSessionId: null,
    activeCategoryFilter: 'ALL',
    searchQuery: '',
    searchHitElements: [],
    searchHitIndex: -1,
    pendingAttachments: [],
    pinnedArchiveFiles: [],
    quickSaveDraftSourceText: '',
    isGenerating: false,
    isIndexPaused: false,
    isUnlocking: false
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
      .replace(/&lt;br\s*\/?&gt;/gi, '<div class="sig-spacer"></div>')
      .replace(/\n/g, '<br />');
  }

  function showToast(msg, isError = false) {
    const container = $('toastContainer');
    if (!container) return;
    const toast = document.createElement('div');
    toast.className = `toast${isError ? ' error' : ''}`;
    toast.textContent = msg;
    container.appendChild(toast);
    setTimeout(() => {
      toast.style.opacity = '0';
      setTimeout(() => toast.remove(), 250);
    }, 3400);
  }

  function showPinError(msg) {
    const errEl = $('pinError');
    if (!errEl) return;
    errEl.textContent = msg;
    errEl.classList.remove('hidden');
  }

  function getSessions() {
    return window.OfficeCryptoVault?.vaultData?.sessions || [];
  }

  function getActiveSession() {
    return getSessions().find((s) => s.id === state.activeSessionId) || null;
  }

  async function saveSessions() {
    if (window.OfficeCryptoVault?.isUnlocked) {
      await window.OfficeCryptoVault.persistVaultData();
    }
  }

  function createNewTab(category = null) {
    const resolvedCategory =
      category || (state.activeCategoryFilter !== 'ALL' ? state.activeCategoryFilter : 'Office Notings');

    const newSession = {
      id: 'tab_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
      title: 'New Draft',
      category: resolvedCategory,
      lockedCase: null,
      createdAt: new Date().toISOString(),
      messages: []
    };

    window.OfficeCryptoVault.vaultData.sessions.unshift(newSession);
    state.activeSessionId = newSession.id;
    state.pendingAttachments = [];
    state.pinnedArchiveFiles = [];

    saveSessions();
    renderAttachments();
    renderPinnedArchiveFiles();
    renderTabsAndHistory();
    renderActiveMessages();
    $('promptInput')?.focus();
  }

  function closeTab(sessionId) {
    const list = getSessions().filter((s) => s.id !== sessionId);
    window.OfficeCryptoVault.vaultData.sessions = list;

    if (state.activeSessionId === sessionId) {
      if (list.length > 0) state.activeSessionId = list[0].id;
      else {
        createNewTab();
        return;
      }
    }

    saveSessions();
    renderTabsAndHistory();
    renderActiveMessages();
  }

  function selectTab(sessionId, jumpToSearch = false) {
    state.activeSessionId = sessionId;
    renderTabsAndHistory();
    renderActiveMessages();
    if (jumpToSearch && state.searchQuery) {
      applyInChatSearchHighlights(true);
    }
  }

  function getFilteredSessions() {
    const q = state.searchQuery.toLowerCase().trim();
    return getSessions().filter((s) => {
      if (state.activeCategoryFilter !== 'ALL' && s.category !== state.activeCategoryFilter) {
        return false;
      }
      if (!q) return true;
      if ((s.title || '').toLowerCase().includes(q)) return true;
      return (s.messages || []).some((m) => (m.text || '').toLowerCase().includes(q));
    });
  }

  function renderTabsAndHistory() {
    const tabsBar = $('workspaceTabsBar');
    const historyList = $('chatHistoryList');
    if (!tabsBar || !historyList) return;

    const filtered = getFilteredSessions();
    tabsBar.innerHTML = '';
    historyList.innerHTML = '';

    filtered.forEach((s) => {
      const tab = document.createElement('div');
      tab.className = `ws-tab${s.id === state.activeSessionId ? ' active' : ''}`;
      tab.title = s.lockedCase?.folderLabel
        ? `${s.title} • Case: ${s.lockedCase.folderLabel}`
        : `${s.title} (${s.category})`;

      const titleSpan = document.createElement('span');
      titleSpan.className = 'ws-tab-title';
      titleSpan.textContent = s.lockedCase?.folderLabel ? `📁 ${s.title}` : s.title;
      tab.appendChild(titleSpan);

      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'ws-tab-close';
      closeBtn.textContent = '✕';
      closeBtn.title = 'Close Tab';
      closeBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        closeTab(s.id);
      });
      tab.appendChild(closeBtn);

      tab.addEventListener('click', () => selectTab(s.id, Boolean(state.searchQuery)));
      tabsBar.appendChild(tab);

      const hItem = document.createElement('div');
      hItem.className = `history-item${s.id === state.activeSessionId ? ' active' : ''}`;

      const hTitle = document.createElement('span');
      hTitle.className = 'history-title';
      hTitle.textContent = s.title;
      hItem.appendChild(hTitle);

      const hDel = document.createElement('button');
      hDel.type = 'button';
      hDel.className = 'history-del';
      hDel.textContent = '🗑️';
      hDel.title = 'Delete Tab';
      hDel.addEventListener('click', (e) => {
        e.stopPropagation();
        closeTab(s.id);
      });
      hItem.appendChild(hDel);

      hItem.addEventListener('click', () => selectTab(s.id, Boolean(state.searchQuery)));
      historyList.appendChild(hItem);
    });
  }

  /* ================= In-Chat Search Highlight & Auto-Jump ================= */

  function clearSearchHighlights() {
    state.searchHitElements = [];
    state.searchHitIndex = -1;
    const countEl = $('searchMatchCount');
    if (countEl) {
      countEl.textContent = '';
      countEl.classList.add('hidden');
    }

    const container = $('messagesContainer');
    if (!container) return;
    const marks = container.querySelectorAll('mark.search-hit');
    marks.forEach((mark) => {
      const parent = mark.parentNode;
      if (!parent) return;
      parent.replaceChild(document.createTextNode(mark.textContent), mark);
      parent.normalize();
    });
  }

  function highlightTextInElement(rootEl, queryLower) {
    if (!rootEl || !queryLower) return [];
    const hits = [];
    const walker = document.createTreeWalker(rootEl, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (!node.nodeValue || !node.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
        const pTag = node.parentElement?.tagName;
        if (pTag === 'SCRIPT' || pTag === 'STYLE' || pTag === 'MARK' || pTag === 'BUTTON') {
          return NodeFilter.FILTER_REJECT;
        }
        return node.nodeValue.toLowerCase().includes(queryLower)
          ? NodeFilter.FILTER_ACCEPT
          : NodeFilter.FILTER_REJECT;
      }
    });

    const textNodes = [];
    let current;
    while ((current = walker.nextNode())) textNodes.push(current);

    for (const node of textNodes) {
      const text = node.nodeValue;
      const lower = text.toLowerCase();
      let idx = 0;
      let foundAt = lower.indexOf(queryLower, idx);
      if (foundAt === -1) continue;

      const frag = document.createDocumentFragment();
      while (foundAt !== -1) {
        if (foundAt > idx) {
          frag.appendChild(document.createTextNode(text.slice(idx, foundAt)));
        }
        const mark = document.createElement('mark');
        mark.className = 'search-hit';
        mark.textContent = text.slice(foundAt, foundAt + queryLower.length);
        frag.appendChild(mark);
        hits.push(mark);

        idx = foundAt + queryLower.length;
        foundAt = lower.indexOf(queryLower, idx);
      }
      if (idx < text.length) {
        frag.appendChild(document.createTextNode(text.slice(idx)));
      }
      node.parentNode.replaceChild(frag, node);
    }
    return hits;
  }

  function focusSearchHit(index) {
    const hits = state.searchHitElements;
    const countEl = $('searchMatchCount');
    if (hits.length === 0) {
      if (countEl) {
        countEl.textContent = state.searchQuery ? '0 hits' : '';
        countEl.classList.toggle('hidden', !state.searchQuery);
      }
      return;
    }

    hits.forEach((h) => h.classList.remove('active-hit'));
    state.searchHitIndex = ((index % hits.length) + hits.length) % hits.length;
    const target = hits[state.searchHitIndex];
    target.classList.add('active-hit');
    target.scrollIntoView({ behavior: 'smooth', block: 'center' });

    if (countEl) {
      countEl.textContent = `${state.searchHitIndex + 1} / ${hits.length}`;
      countEl.classList.remove('hidden');
    }
  }

  function applyInChatSearchHighlights(jumpToFirst = false) {
    clearSearchHighlights();
    const q = state.searchQuery.toLowerCase().trim();
    if (!q) return;

    const bubbles = $('messagesContainer').querySelectorAll('.msg-bubble');
    const allHits = [];
    bubbles.forEach((b) => allHits.push(...highlightTextInElement(b, q)));

    state.searchHitElements = allHits;
    if (allHits.length > 0 && jumpToFirst) {
      focusSearchHit(0);
    } else if ($('searchMatchCount')) {
      $('searchMatchCount').textContent = allHits.length > 0 ? `${allHits.length} hits` : '0 hits';
      $('searchMatchCount').classList.remove('hidden');
    }
  }

  /* ================= Message Rendering ================= */

  function renderActiveMessages() {
    const container = $('messagesContainer');
    if (!container) return;
    const session = getActiveSession();

    if (!session || session.messages.length === 0) {
      container.innerHTML = '';
      const welcome = document.createElement('div');
      welcome.id = 'welcomeScreen';
      welcome.className = 'welcome-screen';
      welcome.innerHTML = `
        <div class="welcome-shield">🛡️</div>
        <h1>OfficeVault AI</h1>
        <p class="welcome-sub">
          Zero-backend encrypted drafting desk. Paste a noting photo (<code>Ctrl+V</code>) and let folder-aware retrieval locate the case files automatically—or save approved drafts directly to your encrypted vault with zero extra API credits.
        </p>
        <div class="starter-grid">
          <button type="button" class="starter-card" data-prompt="Draft the next chronological office note based on the attached noting image, preserving exact File No., Subject, C/ and N/ page references, and officer hierarchy.">
            <strong>📝 Continue File Noting</strong>
            <span>Paste a noting sheet photo (Ctrl+V) to draft the next paragraph</span>
          </button>
          <button type="button" class="starter-card" data-prompt="Draft a concise approval note for Hon'ble JMD / VC & MD summarizing the issue, chronological facts, applicable rules, and specific approval sought.">
            <strong>🏛️ Note for JMD / VC &amp; MD</strong>
            <span>Decision-oriented submission note with clean signature blocks</span>
          </button>
          <button type="button" class="starter-card" data-prompt="Draft an inter-departmental note to Accounts / Planning Department specifying plot particulars, scheme details, financial/area figures, and exact action requested.">
            <strong>📊 Accounts / Planning Memo</strong>
            <span>Inter-departmental reference preserving exact figures &amp; terms</span>
          </button>
          <button type="button" class="starter-card" data-prompt="Draft an official letter with Reference No., Date, Subject, References, and clear operative communication.">
            <strong>✉️ Official Correspondence</strong>
            <span>Clean formal letter ready for e-Office or .DOCX export</span>
          </button>
        </div>
      `;
      welcome.querySelectorAll('.starter-card').forEach((btn) => {
        btn.addEventListener('click', () => {
          $('promptInput').value = btn.dataset.prompt || '';
          $('promptInput').focus();
        });
      });
      container.appendChild(welcome);
      clearSearchHighlights();
      return;
    }

    container.innerHTML = '';

    session.messages.forEach((msg) => {
      const row = document.createElement('div');
      row.className = `msg-row ${msg.role}`;

      const meta = document.createElement('div');
      meta.className = 'msg-meta';
      const label = document.createElement('span');
      label.textContent = msg.role === 'user' ? 'You' : `OfficeVault AI • ${msg.model || 'Gemini'}`;
      meta.appendChild(label);

      if (msg.retrievalNote) {
        const noteTag = document.createElement('span');
        noteTag.className = 'msg-meta-note';
        noteTag.textContent = msg.retrievalNote;
        meta.appendChild(noteTag);
      }
      row.appendChild(meta);

      const bubble = document.createElement('div');
      bubble.className = 'msg-bubble';

      if (msg.role === 'user') {
        if (Array.isArray(msg.images) && msg.images.length > 0) {
          const attWrap = document.createElement('div');
          attWrap.className = 'msg-attachments';
          msg.images.forEach((img) => {
            if (img.previewUrl) {
              const im = document.createElement('img');
              im.className = 'msg-thumb';
              im.src = img.previewUrl;
              im.alt = img.name || 'Attachment';
              attWrap.appendChild(im);
            } else {
              const pill = document.createElement('span');
              pill.className = 'precedent-pill';
              pill.textContent = `📎 ${img.name || 'Document'}`;
              attWrap.appendChild(pill);
            }
          });
          bubble.appendChild(attWrap);
        }

        const txt = document.createElement('div');
        txt.textContent = msg.text || '';
        bubble.appendChild(txt);
      } else {
        const cleanDraft = sanitizeOfficialDraftText(msg.text || '');
        const sheet = document.createElement('div');
        sheet.className = 'official-sheet';
        sheet.innerHTML = renderSafeMarkdownHtml(cleanDraft);
        bubble.appendChild(sheet);

        if (Array.isArray(msg.precedents) && msg.precedents.length > 0) {
          const precBox = document.createElement('div');
          precBox.className = 'precedents-box';

          const pHead = document.createElement('div');
          pHead.className = 'precedents-header';
          pHead.textContent = `RETRIEVED HIGH-CONFIDENCE PRECEDENTS (${msg.precedents.length} MAX 3):`;
          precBox.appendChild(pHead);

          const pList = document.createElement('div');
          pList.className = 'precedent-list';
          msg.precedents.forEach((p) => {
            const pill = document.createElement('span');
            let cls = 'precedent-pill';
            let icon = '📘';
            if (p.sourceType === 'FINALIZED_VAULT') {
              cls += ' vault-hit';
              icon = '⭐';
            } else if (p.fromMatchedFolder) {
              cls += ' folder-hit';
              icon = '📁';
            }
            pill.className = cls;
            pill.textContent = `${icon} ${p.name}`;
            if (p.folder) pill.title = p.path || p.folder;
            pList.appendChild(pill);
          });
          precBox.appendChild(pList);
          bubble.appendChild(precBox);
        }

        const actions = document.createElement('div');
        actions.className = 'msg-actions';

        const copyBtn = document.createElement('button');
        copyBtn.type = 'button';
        copyBtn.className = 'btn btn-secondary btn-xs';
        copyBtn.textContent = '📋 Copy Clean Text';
        copyBtn.addEventListener('click', async () => {
          await navigator.clipboard.writeText(cleanDraft);
          showToast('Clean official draft copied to clipboard.');
        });
        actions.appendChild(copyBtn);

        const docxBtn = document.createElement('button');
        docxBtn.type = 'button';
        docxBtn.className = 'btn btn-secondary btn-xs';
        docxBtn.textContent = '📘 Download .DOCX (Clone Precedent)';
        docxBtn.addEventListener('click', async () => {
          try {
            const refPath = (msg.precedents || []).find(
              (p) => p.ext === 'docx' && p.sourceType === 'LOCAL_ARCHIVE'
            )?.path;
            await window.OfficeDocxEngine.exportToDocx({
              text: cleanDraft,
              title: session.title || 'Office_Draft',
              precedentPath: refPath || null
            });
            showToast('Official .DOCX downloaded.');
          } catch (err) {
            showToast(err.message || 'DOCX export failed.', true);
          }
        });
        actions.appendChild(docxBtn);

        const saveVaultBtn = document.createElement('button');
        saveVaultBtn.type = 'button';
        saveVaultBtn.className = 'btn btn-primary btn-xs';
        saveVaultBtn.textContent = '⭐ Save as Finalized Draft';
        saveVaultBtn.addEventListener('click', () => {
          openQuickSaveModal(cleanDraft, session.category);
        });
        actions.appendChild(saveVaultBtn);

        bubble.appendChild(actions);
      }

      row.appendChild(bubble);
      container.appendChild(row);
    });

    if (state.searchQuery) {
      applyInChatSearchHighlights(false);
    } else {
      container.scrollTop = container.scrollHeight;
    }
  }

  /* ================= Attachments & Manual File Picker ================= */

  function renderAttachments() {
    const bar = $('attachmentPreviewBar');
    if (!bar) return;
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
      chip.appendChild(lbl);

      const rm = document.createElement('button');
      rm.type = 'button';
      rm.className = 'attach-remove';
      rm.textContent = '✕';
      rm.addEventListener('click', () => {
        state.pendingAttachments.splice(idx, 1);
        renderAttachments();
      });
      chip.appendChild(rm);
      bar.appendChild(chip);
    });
  }

  function renderPinnedArchiveFiles() {
    const bar = $('pinnedArchiveBar');
    if (!bar) return;
    bar.innerHTML = '';
    if (state.pinnedArchiveFiles.length === 0) {
      bar.classList.add('hidden');
      return;
    }
    bar.classList.remove('hidden');

    state.pinnedArchiveFiles.forEach((rec, idx) => {
      const chip = document.createElement('div');
      chip.className = 'attach-chip';
      chip.style.borderColor = '#3b82f6';
      const lbl = document.createElement('span');
      lbl.textContent = `📌 ${rec.name}`;
      chip.appendChild(lbl);

      const rm = document.createElement('button');
      rm.type = 'button';
      rm.className = 'attach-remove';
      rm.textContent = '✕';
      rm.addEventListener('click', () => {
        state.pinnedArchiveFiles.splice(idx, 1);
        renderPinnedArchiveFiles();
      });
      chip.appendChild(rm);
      bar.appendChild(chip);
    });
  }

  async function ingestUploadedFiles(fileList) {
    for (const file of Array.from(fileList || [])) {
      const lower = file.name.toLowerCase();
      if (file.type.startsWith('image/')) {
        const dataUrl = await new Promise((resolve) => {
          const r = new FileReader();
          r.onload = () => resolve(r.result);
          r.readAsDataURL(file);
        });
        state.pendingAttachments.push({
          kind: 'image',
          name: file.name,
          mimeType: file.type,
          base64: String(dataUrl).split(',')[1],
          previewUrl: dataUrl
        });
      } else if (lower.endsWith('.docx') && typeof JSZip !== 'undefined') {
        const zip = await JSZip.loadAsync(await file.arrayBuffer());
        const docXml = zip.file('word/document.xml');
        let text = '';
        if (docXml) {
          const raw = await docXml.async('string');
          text = raw
            .replace(/<w:p[^>]*>/g, '\n')
            .replace(/<[^>]+>/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
        }
        state.pendingAttachments.push({
          kind: 'text',
          name: file.name,
          extractedText: text.slice(0, 12000)
        });
      } else if (lower.endsWith('.pdf') && typeof pdfjsLib !== 'undefined') {
        const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
        let text = '';
        for (let p = 1; p <= Math.min(pdf.numPages, 5); p++) {
          const page = await pdf.getPage(p);
          const tc = await page.getTextContent();
          text += `\n--- Page ${p} ---\n` + tc.items.map((i) => i.str).join(' ');
          page.cleanup();
        }
        await pdf.cleanup();
        await pdf.destroy();
        state.pendingAttachments.push({
          kind: 'text',
          name: file.name,
          extractedText: text.trim().slice(0, 12000)
        });
      }
    }
    renderAttachments();
  }

  /* ================= Send & Generate (Follow-Up Edit Lock & Folder Lock) ================= */

  async function handleSendPrompt() {
    if (state.isGenerating) return;
    const rawPrompt = $('promptInput').value.trim();
    if (!rawPrompt && state.pendingAttachments.length === 0) return;

    const apiKey = window.OfficeCryptoVault.getApiKey();
    if (!apiKey) {
      showToast('Please add your Gemini API Key in Settings first.', true);
      $('settingsModal').classList.remove('hidden');
      return;
    }

    let session = getActiveSession();
    if (!session) {
      createNewTab();
      session = getActiveSession();
    }

    const userAttachments = [...state.pendingAttachments];
    const pinnedPaths = state.pinnedArchiveFiles.map((f) => f.path);

    let combinedPrompt = rawPrompt || 'Draft the next official note based on the attached document/image.';
    for (const att of userAttachments) {
      if (att.kind === 'text' && att.extractedText) {
        combinedPrompt += `\n\n[ATTACHED FILE: ${att.name}]\n${att.extractedText}`;
      }
    }

    const imageAtts = userAttachments.filter((a) => a.kind === 'image');

    const userMsg = {
      role: 'user',
      text: rawPrompt || '(Attached noting image/document)',
      images: imageAtts.map((i) => ({
        name: i.name,
        mimeType: i.mimeType,
        previewUrl: i.previewUrl
      })),
      createdAt: new Date().toISOString()
    };

    const priorHistory = (session.messages || []).map((m) => ({
      role: m.role,
      text: m.text
    }));

    session.messages.push(userMsg);
    if (session.title === 'New Draft' && rawPrompt) {
      session.title = rawPrompt.slice(0, 38);
    }

    $('promptInput').value = '';
    state.pendingAttachments = [];
    state.pinnedArchiveFiles = [];
    renderAttachments();
    renderPinnedArchiveFiles();
    renderTabsAndHistory();
    renderActiveMessages();

    state.isGenerating = true;
    $('sendBtn').disabled = true;

    const container = $('messagesContainer');
    const typingEl = document.createElement('div');
    typingEl.className = 'msg-row assistant';
    typingEl.innerHTML = `<div class="msg-bubble muted-text"><span class="typing-dots">Checking case folder & drafting</span></div>`;
    container.appendChild(typingEl);
    container.scrollTop = container.scrollHeight;

    try {
      const selectedModel = $('modelSelect').value;
      const { maskedText, tokenMap } = window.OfficeCryptoVault.maskText(combinedPrompt);

      let retrieved = [];
      let retrievalNote = '';

      const isEditFollowUp =
        imageAtts.length === 0 &&
        pinnedPaths.length === 0 &&
        window.OfficeRagEngine.isFollowUpEditPrompt(rawPrompt, session);

      const isFolderFollowUp =
        !isEditFollowUp &&
        imageAtts.length === 0 &&
        pinnedPaths.length === 0 &&
        window.OfficeRagEngine.isWithinCaseLookup(rawPrompt, session.lockedCase);

      if (isEditFollowUp) {
        retrieved = [];
        retrievalNote = 'Follow-up edit (0 files fetched)';
      } else if (isFolderFollowUp) {
        const res = window.OfficeRagEngine.retrieveCandidates({
          queryText: rawPrompt,
          finalizedReferences: window.OfficeCidcoBrain.finalizedReferences,
          pinnedArchivePaths: pinnedPaths,
          lockedCase: session.lockedCase,
          forceFolderOnly: true
        });
        retrieved = res.candidates;
        retrievalNote = `Searched locked folder: ${session.lockedCase.folderLabel}`;
      } else {
        let extraEntities = null;
        if (imageAtts.length > 0 && window.OfficeRagEngine.catalogMap.size > 0) {
          extraEntities = await window.OfficeRagEngine.extractIdentifiersFromImage(
            apiKey,
            imageAtts[0],
            selectedModel
          );
        }

        const res = window.OfficeRagEngine.retrieveCandidates({
          queryText: combinedPrompt,
          extraEntities,
          finalizedReferences: window.OfficeCidcoBrain.finalizedReferences,
          pinnedArchivePaths: pinnedPaths,
          lockedCase: session.lockedCase,
          forceFolderOnly: false
        });
        retrieved = res.candidates;

        if (res.matchedCase) {
          session.lockedCase = res.matchedCase;
          if (res.matchedCase.folderPath) {
            retrievalNote = `Locked folder: ${res.matchedCase.folderLabel}`;
          }
        } else if (retrieved.length === 0) {
          retrievalNote = 'No matching archive file (0 attached)';
        }
      }

      const rawReply = await window.OfficeRagEngine.generateDraft({
        apiKey,
        model: selectedModel,
        systemInstruction: window.OfficeCidcoBrain.buildSystemPrompt(),
        conversationHistory: priorHistory,
        userPrompt: maskedText,
        userImages: imageAtts,
        retrievedCandidates: retrieved
      });

      const unmaskedReply = sanitizeOfficialDraftText(
        window.OfficeCryptoVault.unmaskText(rawReply, tokenMap)
      );

      session.category = detectDocumentCategory(`${rawPrompt}\n${unmaskedReply}`);

      session.messages.push({
        role: 'assistant',
        model: selectedModel,
        text: unmaskedReply,
        retrievalNote,
        precedents: retrieved.map((r) => ({
          name: r.name,
          path: r.path,
          folder: r.folder || '',
          ext: r.ext,
          sourceType: r.sourceType,
          fromMatchedFolder: Boolean(r.fromMatchedFolder)
        })),
        createdAt: new Date().toISOString()
      });

      await saveSessions();
      renderTabsAndHistory();
      renderActiveMessages();
    } catch (err) {
      typingEl.remove();
      showToast(err.message || 'Draft generation failed.', true);
    } finally {
      state.isGenerating = false;
      $('sendBtn').disabled = false;
    }
  }

  /* ================= Quick-Label Save as Finalized Draft (0 API Credits) ================= */

  function openQuickSaveModal(prefillText, prefillCategory = null) {
    const clean = (prefillText || '').trim();
    if (!clean) {
      showToast('Paste or generate a draft first, then click Save as Finalized Draft.', true);
      return;
    }
    state.quickSaveDraftSourceText = clean;
    $('quickSaveTitleInput').value = window.OfficeCidcoBrain.extractSuggestedTitle(clean);
    $('quickSaveCategorySelect').value = prefillCategory || detectDocumentCategory(clean);
    $('quickSavePreviewText').textContent = clean.slice(0, 600);
    $('quickSaveModal').classList.remove('hidden');
    $('quickSaveTitleInput').focus();
  }

  async function confirmQuickSave() {
    try {
      const title = $('quickSaveTitleInput').value.trim();
      const category = $('quickSaveCategorySelect').value;
      await window.OfficeCidcoBrain.saveFinalizedReference({
        title,
        category,
        content: state.quickSaveDraftSourceText
      });
      $('quickSaveModal').classList.add('hidden');
      $('promptInput').value = '';
      showToast('Saved to encrypted Finalized Vault (0 API credits used).');
    } catch (err) {
      showToast(err.message || 'Could not save draft.', true);
    }
  }

  /* ================= Vault Inspector Rendering ================= */

  function renderVaultStats() {
    const fCount = window.OfficeCidcoBrain?.finalizedReferences?.length || 0;
    const rCount = window.OfficeCidcoBrain?.customRules?.length || 0;
    if ($('vaultCountBadge')) $('vaultCountBadge').textContent = String(fCount);
    if ($('ruleCountBadge')) $('ruleCountBadge').textContent = String(rCount);
    if ($('tabFinalizedCount')) $('tabFinalizedCount').textContent = String(fCount);
    if ($('tabRulesCount')) $('tabRulesCount').textContent = String(rCount);
  }

  function renderVaultInspector() {
    renderVaultStats();
    $('formatGuidePreview').textContent = window.OfficeCidcoBrain.getRulebookText();

    const finList = $('finalizedList');
    finList.innerHTML = '';
    const refs = window.OfficeCidcoBrain.finalizedReferences;
    if (refs.length === 0) {
      finList.innerHTML = '<p class="muted-text">No finalized drafts saved yet.</p>';
    } else {
      refs.forEach((r) => {
        const card = document.createElement('div');
        card.className = 'vault-item-card';
        card.innerHTML = `
          <div class="vault-item-head">
            <span class="vault-item-title">⭐ ${escapeHtml(r.title)}</span>
            <button type="button" class="btn btn-danger-soft btn-xs">Delete</button>
          </div>
          <div class="muted-text" style="margin-bottom:4px;">${escapeHtml(r.category)} • ${escapeHtml(r.language)}</div>
          <div class="vault-item-body">${escapeHtml(r.content.slice(0, 260))}${r.content.length > 260 ? '…' : ''}</div>
        `;
        card.querySelector('button').addEventListener('click', async () => {
          await window.OfficeCidcoBrain.deleteFinalizedReference(r.id);
          renderVaultInspector();
        });
        finList.appendChild(card);
      });
    }

    const rulesList = $('customRulesList');
    rulesList.innerHTML = '';
    const rules = window.OfficeCidcoBrain.customRules;
    if (rules.length === 0) {
      rulesList.innerHTML =
        '<p class="muted-text">No custom rules yet. Click "+ Add Rule / Circular" to add your department circulars privately.</p>';
    } else {
      rules.forEach((rule) => {
        const card = document.createElement('div');
        card.className = 'vault-item-card';
        card.innerHTML = `
          <div class="vault-item-head">
            <span class="vault-item-title">${escapeHtml(rule.ruleType)}</span>
            <button type="button" class="btn btn-danger-soft btn-xs">Delete</button>
          </div>
          <div class="vault-item-body">${escapeHtml(rule.ruleText)}</div>
        `;
        card.querySelector('button').addEventListener('click', async () => {
          await window.OfficeCidcoBrain.deleteCustomRule(rule.id);
          renderVaultInspector();
        });
        rulesList.appendChild(card);
      });
    }
  }

  /* ================= Archive UI Helpers ================= */

  function showConnectedArchiveUi(folderName, badgeText = 'Connected') {
    $('archiveDisconnectedBox').classList.add('hidden');
    $('archiveConnectedBox').classList.remove('hidden');
    $('archiveModeBadge').textContent = badgeText;
    $('archiveModeBadge').className = 'status-pill pill-connected';
    $('connectedFolderName').textContent = folderName || 'Connected Folder';
  }

  function bindArchiveWorkerEvents() {
    if (!window.OfficeRagEngine) return;
    window.OfficeRagEngine.setWorkerEventHandler((msg) => {
      if (msg.type === 'TIER1_PROGRESS') {
        $('indexProgressLabel').textContent = `Discovering ${msg.totalDiscovered.toLocaleString()} files...`;
        $('indexPercentLabel').textContent = '...';
        renderCategoryChips(msg.categoryCounts || {});
      } else if (msg.type === 'TIER1_COMPLETE') {
        $('indexProgressLabel').textContent = `Indexing metadata (${msg.totalDiscovered.toLocaleString()} files)...`;
        renderCategoryChips(msg.categoryCounts || {});
      } else if (msg.type === 'TIER2_BATCH') {
        const pct = msg.totalFiles > 0 ? Math.round((msg.processedCount / msg.totalFiles) * 100) : 0;
        $('indexProgressLabel').textContent = `Indexed ${msg.processedCount.toLocaleString()} / ${msg.totalFiles.toLocaleString()}`;
        $('indexPercentLabel').textContent = `${pct}%`;
        $('indexProgressBar').style.width = `${pct}%`;
      } else if (msg.type === 'TIER2_COMPLETE') {
        $('indexProgressLabel').textContent = `Ready (${msg.totalFiles.toLocaleString()} files)`;
        $('indexPercentLabel').textContent = '100%';
        $('indexProgressBar').style.width = '100%';
      } else if (msg.type === 'PDF_ENRICH_PROGRESS') {
        const el = $('pdfEnrichStatus');
        el.textContent = `Enriching PDF headers: ${msg.done.toLocaleString()} / ${msg.total.toLocaleString()}`;
        el.classList.remove('hidden');
      } else if (msg.type === 'PDF_ENRICH_COMPLETE') {
        const el = $('pdfEnrichStatus');
        if (msg.total > 0) {
          el.textContent = `PDF headers indexed (${msg.done.toLocaleString()})`;
          el.classList.remove('hidden');
        } else {
          el.classList.add('hidden');
        }
      }
    });
  }

  function renderCategoryChips(counts) {
    const box = $('categoryChips');
    if (!box) return;
    box.innerHTML = '';
    Object.entries(counts)
      .slice(0, 5)
      .forEach(([k, v]) => {
        const chip = document.createElement('span');
        chip.className = 'cat-chip';
        chip.textContent = `${k.split(' ')[0]}: ${v}`;
        box.appendChild(chip);
      });
  }

  function openArchivePicker() {
    if (window.OfficeRagEngine.catalogMap.size === 0) {
      showToast('No local folder index found. Connect a folder first.', true);
      return;
    }
    $('archivePickerModal').classList.remove('hidden');
    $('archiveSearchInput').value = '';
    renderArchivePickerResults('');
    $('archiveSearchInput').focus();
  }

  function renderArchivePickerResults(query) {
    const list = $('archivePickerList');
    const results = window.OfficeRagEngine.searchCatalogByFilename(query, 40);
    $('archivePickerStats').textContent = `Showing ${results.length} of ${window.OfficeRagEngine.catalogMap.size.toLocaleString()} indexed files.`;
    list.innerHTML = '';

    results.forEach((rec) => {
      const item = document.createElement('div');
      item.className = 'picker-item';
      item.innerHTML = `
        <div style="min-width:0;">
          <div class="vault-item-title" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(rec.name)}</div>
          <div class="muted-text" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(rec.folder || 'Root')}</div>
        </div>
        <button type="button" class="btn btn-primary btn-xs">Pin</button>
      `;
      item.addEventListener('click', () => {
        if (!state.pinnedArchiveFiles.some((f) => f.path === rec.path)) {
          state.pinnedArchiveFiles.push(rec);
          renderPinnedArchiveFiles();
        }
        $('archivePickerModal').classList.add('hidden');
        showToast(`Pinned: ${rec.name}`);
      });
      list.appendChild(item);
    });
  }

  /* ================= Lock Screen & App Boot ================= */

  function refreshPinModalUi() {
    if (!window.OfficeCryptoVault) {
      showPinError('crypto-vault.js did not load. Please hard-refresh (Ctrl+Shift+R).');
      return;
    }
    const hasVault = window.OfficeCryptoVault.hasExistingVault();
    $('pinModalTitle').textContent = hasVault ? 'Unlock OfficeVault AI' : 'Create Session PIN';
    $('pinModalSubtitle').textContent = hasVault
      ? 'Enter your 4–6 digit Session PIN to decrypt your local vault.'
      : 'First-time setup: create a local PIN to encrypt your API key, drafts, and rules with AES-256-GCM.';
    $('pinSetupFields').classList.toggle('hidden', hasVault);
    $('pinSubmitBtn').textContent = hasVault ? 'Unlock Encrypted Vault' : 'Create & Encrypt Vault';
    $('pinSubmitBtn').disabled = false;
    $('pinInput').value = '';
    $('pinConfirmInput').value = '';
    $('pinError').classList.add('hidden');

    const lockSecs = window.OfficeCryptoVault.getLockoutRemainingSeconds();
    if (lockSecs > 0) {
      $('pinLockoutTimer').textContent = `Vault temporarily locked. Try again in ${lockSecs}s.`;
      $('pinLockoutTimer').classList.remove('hidden');
    } else {
      $('pinLockoutTimer').classList.add('hidden');
    }
  }

  async function onVaultUnlocked() {
    document.body.classList.remove('vault-locked');
    renderVaultStats();

    if (getSessions().length === 0) {
      createNewTab();
    } else {
      state.activeSessionId = getSessions()[0].id;
      renderTabsAndHistory();
      renderActiveMessages();
    }

    try {
      if (window.OfficeRagEngine) {
        const totalCached = await window.OfficeRagEngine.hydrateSearchIndexFromIndexedDb();
        const autoCheck = await window.OfficeRagEngine.tryAutoReconnectIfGranted();

        if (autoCheck.status === 'ready') {
          showConnectedArchiveUi(autoCheck.name, 'Connected');
          $('indexProgressLabel').textContent = `Ready (${totalCached.toLocaleString()} files)`;
          $('indexPercentLabel').textContent = '100%';
          $('indexProgressBar').style.width = '100%';
        } else if (autoCheck.status === 'scanning') {
          showConnectedArchiveUi(autoCheck.name, 'Indexing');
        } else if (autoCheck.status === 'prompt') {
          $('reconnectFolderBtn').classList.remove('hidden');
          $('reconnectFolderBtn').textContent = `↻ Reconnect "${autoCheck.name}"`;
          if (totalCached > 0) {
            $('archiveModeBadge').textContent = `${totalCached.toLocaleString()} Cached`;
          }
        }
      }
    } catch (err) {
      showToast('Vault unlocked, but local folder check failed: ' + (err.message || err), true);
    }
  }

  async function handlePinSubmit(e) {
    if (e && typeof e.preventDefault === 'function') e.preventDefault();
    if (state.isUnlocking) return;

    $('pinError').classList.add('hidden');

    if (!window.OfficeCryptoVault) {
      showPinError('crypto-vault.js failed to load. Press Ctrl+Shift+R.');
      return;
    }

    const pin = ($('pinInput').value || '').trim();
    if (!/^\d{4,6}$/.test(pin)) {
      showPinError('Enter your 4 to 6 digit numeric PIN.');
      return;
    }

    state.isUnlocking = true;
    const submitBtn = $('pinSubmitBtn');
    const prevLabel = submitBtn.textContent;
    submitBtn.disabled = true;
    submitBtn.textContent = 'Unlocking...';

    try {
      if (!window.OfficeCryptoVault.db) {
        await window.OfficeCryptoVault.init();
      }

      if (!window.OfficeCryptoVault.hasExistingVault()) {
        const confirmPin = ($('pinConfirmInput').value || '').trim();
        const apiKey = ($('initialApiKeyInput').value || '').trim();
        if (pin !== confirmPin) throw new Error('PIN confirmation does not match.');
        await window.OfficeCryptoVault.setupNewVault(pin, apiKey);
        showToast('Encrypted vault created.');
      } else {
        await window.OfficeCryptoVault.unlockVault(pin);
      }
      await onVaultUnlocked();
    } catch (err) {
      showPinError(err?.message || 'Unlock failed. Check your PIN and try again.');
    } finally {
      state.isUnlocking = false;
      submitBtn.disabled = false;
      if (document.body.classList.contains('vault-locked')) {
        submitBtn.textContent = prevLabel;
      }
    }
  }

  /* ================= Event Wiring ================= */

  function wireUiEvents() {
    $('pinForm')?.addEventListener('submit', handlePinSubmit);
    $('pinSubmitBtn')?.addEventListener('click', (e) => {
      e.preventDefault();
      handlePinSubmit(e);
    });
    $('pinInput')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        handlePinSubmit(e);
      }
    });

    $('lockVaultBtn')?.addEventListener('click', () => {
      window.OfficeRagEngine?.pausePdfEnrichment?.();
      window.OfficeCryptoVault?.lockVault?.();
    });

    $('toggleSidebarBtn')?.addEventListener('click', () => {
      $('sidebar').classList.toggle('collapsed');
    });

    $('newChatBtn')?.addEventListener('click', () => createNewTab());
    $('inlineNewTabBtn')?.addEventListener('click', () => createNewTab());

    document.querySelectorAll('.cat-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.cat-tab').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        state.activeCategoryFilter = btn.dataset.category || 'ALL';
        renderTabsAndHistory();
      });
    });

    $('workspaceSearchToggleBtn')?.addEventListener('click', () => {
      $('workspaceSearchBar').classList.toggle('hidden');
      if (!$('workspaceSearchBar').classList.contains('hidden')) {
        $('workspaceSearchInput').focus();
      }
    });

    $('workspaceSearchInput')?.addEventListener('input', (e) => {
      state.searchQuery = e.target.value;
      renderTabsAndHistory();
      applyInChatSearchHighlights(true);
    });

    $('workspaceSearchInput')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        if (state.searchHitElements.length > 0) {
          focusSearchHit(state.searchHitIndex + (e.shiftKey ? -1 : 1));
        }
      }
    });

    $('searchNextBtn')?.addEventListener('click', () => {
      if (state.searchHitElements.length > 0) focusSearchHit(state.searchHitIndex + 1);
    });

    $('searchPrevBtn')?.addEventListener('click', () => {
      if (state.searchHitElements.length > 0) focusSearchHit(state.searchHitIndex - 1);
    });

    $('clearWorkspaceSearchBtn')?.addEventListener('click', () => {
      state.searchQuery = '';
      $('workspaceSearchInput').value = '';
      $('workspaceSearchBar').classList.add('hidden');
      clearSearchHighlights();
      renderTabsAndHistory();
    });

    $('connectFolderBtn')?.addEventListener('click', async () => {
      try {
        const handle = await window.OfficeRagEngine.connectNewFolder();
        showConnectedArchiveUi(handle.name, 'Indexing');
      } catch (err) {
        showToast(err.message || 'Folder selection cancelled.', true);
      }
    });

    $('reconnectFolderBtn')?.addEventListener('click', async () => {
      try {
        const handle = await window.OfficeRagEngine.reconnectSavedFolder();
        showConnectedArchiveUi(handle.name, 'Connected');
      } catch (err) {
        showToast(err.message || 'Reconnect failed.', true);
      }
    });

    $('changeFolderBtn')?.addEventListener('click', async () => {
      try {
        const handle = await window.OfficeRagEngine.connectNewFolder();
        showConnectedArchiveUi(handle.name, 'Indexing');
      } catch (err) {
        showToast(err.message || 'Cancelled.', true);
      }
    });

    $('pauseResumeIndexBtn')?.addEventListener('click', () => {
      state.isIndexPaused = !state.isIndexPaused;
      if (state.isIndexPaused) {
        window.OfficeRagEngine.pauseIndexing();
        $('pauseResumeIndexBtn').textContent = '▶ Resume';
      } else {
        window.OfficeRagEngine.resumeIndexing();
        $('pauseResumeIndexBtn').textContent = '⏸ Pause';
      }
    });

    $('pickPrioritySubfolderBtn')?.addEventListener('click', () => {
      const kw = prompt('Enter priority subfolder keyword (e.g., Commercial/2026):');
      if (kw !== null) {
        window.OfficeRagEngine.setPriorityFolder(kw);
        showToast(`Priority folder set: ${kw || 'None'}`);
      }
    });

    $('deleteFolderCacheBtn')?.addEventListener('click', async () => {
      if (!confirm('Delete stored local folder metadata index from this browser? Your original files remain untouched.')) {
        return;
      }
      await window.OfficeRagEngine.clearStoredFolderData();
      $('reconnectFolderBtn').classList.add('hidden');
      $('pdfEnrichStatus').classList.add('hidden');
      $('archiveModeBadge').textContent = 'Standalone';
      $('archiveModeBadge').className = 'status-pill pill-standalone';
      showToast('Local folder metadata index cleared.');
    });

    $('sendBtn')?.addEventListener('click', handleSendPrompt);
    $('promptInput')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        handleSendPrompt();
      }
    });

    $('promptInput')?.addEventListener('paste', async (e) => {
      const items = e.clipboardData?.items || [];
      const files = [];
      for (const item of items) {
        if (item.kind === 'file') {
          const f = item.getAsFile();
          if (f) files.push(f);
        }
      }
      if (files.length > 0) {
        e.preventDefault();
        await ingestUploadedFiles(files);
        showToast(`Pasted ${files.length} attachment(s).`);
      }
    });

    $('fileInput')?.addEventListener('change', async (e) => {
      await ingestUploadedFiles(e.target.files);
      e.target.value = '';
    });

    $('pickArchiveFileBtn')?.addEventListener('click', openArchivePicker);
    $('archiveSearchInput')?.addEventListener('input', (e) => renderArchivePickerResults(e.target.value));

    $('quickSaveDraftBtn')?.addEventListener('click', () => {
      openQuickSaveModal($('promptInput').value.trim());
    });
    $('confirmQuickSaveBtn')?.addEventListener('click', confirmQuickSave);

    window.addEventListener('dragover', (e) => {
      e.preventDefault();
      if (window.OfficeCryptoVault?.isUnlocked) $('dropOverlay')?.classList.remove('hidden');
    });
    $('dropOverlay')?.addEventListener('dragleave', () => $('dropOverlay')?.classList.add('hidden'));
    $('dropOverlay')?.addEventListener('drop', async (e) => {
      e.preventDefault();
      $('dropOverlay')?.classList.add('hidden');
      if (window.OfficeCryptoVault?.isUnlocked && e.dataTransfer?.files?.length) {
        await ingestUploadedFiles(e.dataTransfer.files);
      }
    });

    $('openVaultBtn')?.addEventListener('click', () => {
      renderVaultInspector();
      $('vaultModal').classList.remove('hidden');
    });

    document.querySelectorAll('.modal-tabs .tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.modal-tabs .tab-btn').forEach((b) => b.classList.remove('active'));
        document.querySelectorAll('.tab-panel').forEach((p) => p.classList.add('hidden'));
        btn.classList.add('active');
        $(btn.dataset.tab).classList.remove('hidden');
      });
    });

    $('addManualReferenceBtn')?.addEventListener('click', () => $('manualRefForm').classList.remove('hidden'));
    $('cancelManualRefBtn')?.addEventListener('click', () => $('manualRefForm').classList.add('hidden'));
    $('saveManualRefBtn')?.addEventListener('click', async () => {
      try {
        await window.OfficeCidcoBrain.saveFinalizedReference({
          title: $('manualRefTitle').value.trim(),
          category: $('manualRefCategory').value,
          content: $('manualRefContent').value.trim()
        });
        $('manualRefTitle').value = '';
        $('manualRefContent').value = '';
        $('manualRefForm').classList.add('hidden');
        renderVaultInspector();
        showToast('Finalized draft saved.');
      } catch (err) {
        showToast(err.message, true);
      }
    });

    $('addCustomRuleBtn')?.addEventListener('click', () => $('customRuleForm').classList.remove('hidden'));
    $('cancelCustomRuleBtn')?.addEventListener('click', () => $('customRuleForm').classList.add('hidden'));
    $('saveCustomRuleBtn')?.addEventListener('click', async () => {
      try {
        await window.OfficeCidcoBrain.addCustomRule({
          ruleType: $('customRuleType').value,
          ruleText: $('customRuleText').value.trim()
        });
        $('customRuleText').value = '';
        $('customRuleForm').classList.add('hidden');
        renderVaultInspector();
        showToast('Custom rule added.');
      } catch (err) {
        showToast(err.message, true);
      }
    });

    $('openSettingsBtn')?.addEventListener('click', () => {
      $('settingsApiKey').value = window.OfficeCryptoVault.getApiKey();
      $('settingsPriorityFolder').value = window.OfficeRagEngine.priorityFolder || '';
      $('settingsCustomPii').value = window.OfficeCryptoVault.getCustomPiiTerms().join(', ');
      $('settingsModal').classList.remove('hidden');
    });

    $('applyPriorityFolderBtn')?.addEventListener('click', () => {
      window.OfficeRagEngine.setPriorityFolder($('settingsPriorityFolder').value.trim());
      showToast('Priority folder keyword applied.');
    });

    $('saveSettingsBtn')?.addEventListener('click', async () => {
      await window.OfficeCryptoVault.setApiKey($('settingsApiKey').value.trim());
      const terms = $('settingsCustomPii')
        .value.split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      await window.OfficeCryptoVault.setCustomPiiTerms(terms);
      $('settingsModal').classList.add('hidden');
      showToast('Settings saved inside encrypted vault.');
    });

    $('exportBrainBtn')?.addEventListener('click', () => {
      const jsonStr = window.OfficeCidcoBrain.exportBrainToJson();
      const blob = new Blob([jsonStr], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `OfficeVault_Brain_${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      showToast('Brain backup exported.');
    });

    $('importBrainInput')?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const res = await window.OfficeCidcoBrain.importBrainFromJson(await file.text());
        renderVaultInspector();
        showToast(`Imported ${res.importedRefs} drafts and ${res.importedRules} rules.`);
      } catch (err) {
        showToast(err.message || 'Import failed.', true);
      }
      e.target.value = '';
    });

    document.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', () => {
        $(btn.dataset.closeModal).classList.add('hidden');
      });
    });
  }

  async function bootstrap() {
    wireUiEvents();

    if (typeof pdfjsLib !== 'undefined') {
      pdfjsLib.GlobalWorkerOptions.workerSrc =
        'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
    }

    try {
      await window.OfficeCryptoVault?.init?.();
    } catch (err) {
      showPinError('Vault init error: ' + (err?.message || err));
    }

    try {
      await window.OfficeRagEngine?.init?.();
    } catch (_) {}

    window.OfficeCryptoVault?.setOnLockCallback?.(() => {
      window.OfficeRagEngine?.pausePdfEnrichment?.();
      refreshPinModalUi();
    });

    window.OfficeCidcoBrain?.setOnChangeCallback?.(() => {
      renderVaultStats();
    });

    bindArchiveWorkerEvents();
    refreshPinModalUi();
  }

  document.addEventListener('DOMContentLoaded', bootstrap);
})();
