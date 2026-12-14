/**
 * cidco-brain.js
 * Pre-seeded CIDCO Marketing (Commercial) Administrative Rulebook,
 * Finalized Reference Vault (IndexedDB), Silent Background Rule Extractor
 * (gemini-3.5-flash-lite), and Multi-PC JSON Export/Import Sync.
 */

(function (global) {
  'use strict';

  const BRAIN_DB_NAME = 'OfficeVaultCidcoBrainDB';
  const BRAIN_DB_VERSION = 1;
  const STORE_FINALIZED = 'finalized_references';
  const STORE_AMENDMENTS = 'learned_amendments';

  const PRE_SEEDED_CIDCO_RULEBOOK = `=== CIDCO MARKETING (COMMERCIAL) – OFFICE DRAFTING & ADMINISTRATIVE RULEBOOK ===

1. GENERAL DRAFTING PHILOSOPHY:
- Preserve original CIDCO format, structure, wording, and meaning as much as possible. If an existing draft is substantially correct, make grammatical and language corrections rather than unnecessarily rewriting it.
- Use formal, concise, direct, legally appropriate CIDCO administrative language. Avoid decorative or repetitive text, and avoid unnecessary subparagraph numbering where continuous paragraphs are required.
- STRICT FACTUAL & REFERENCE LOCK: Never alter or omit plot numbers, sectors, nodes, areas, dates, amounts, scheme numbers, officer designations, or CIDCO file page notations (C/131–C/133 for correspondence side, N/1–N/23 for note-sheet side, C/135 for draft correspondence placed for approval).
- Distinguish clearly between a proposal, recommendation, approval, decision, and communication of an already approved decision.

2. OFFICE NOTE STRUCTURES & DEPARTMENTAL JURISDICTION:
- STANDARD MM (COMMERCIAL) NOTE SEQUENCE:
  (1) Opening paragraph (matter received, originating dept/allottee/authority, brief subject, file references) ->
  (2) Background & facts (strictly chronological: plot particulars, scheme details, dates, prior approvals, policy/BR/Office Order references) ->
  (3) Examination / Departmental observations (MM (Commercial) position, applicable rules, other departments' remarks, legal/financial/procedural implications) ->
  (4) Proposal / Recommendation (exact action proposed, competent approving authority, whether Accounts/Planning/Legal/Management consideration is needed) ->
  (5) Closing submission phrase.
- NOTE TO HON. VC&MD / HON. JMD:
  Keep concise and decision-oriented (Issue -> Background -> Applicable Rules -> Specific Decision/Approval required). Use exact closing phrases: "Submitted for kind consideration and approval.", "Approval of the Hon'ble JMD is solicited.", or "Submitted for kind perusal and further directions." Note the latest delegated JMD designation (Dr. Raja Dayanidhi, IAS, JMD) while respecting the designation applicable on the date of correspondence.
- NOTE TO ACCOUNTS DEPARTMENT:
  Specify scheme number, plot numbers/locations, bidder/allottee name, EMD/financial amount, reason for refund/forfeiture/adjustment, applicable authority, and required financial action. ALWAYS retain the exact departmental term "Area Decrease Refund Amount"—never substitute an alternative phrase.
- NOTE TO PLANNING DEPARTMENT:
  Specify plot number, sector, existing area, proposed/revised area, nature of discrepancy/change, and request for superimposition plan, demarcation, or technical confirmation. Never attribute Planning's technical confirmation to MM (Commercial).
- BOARD NOTES:
  Follow "(A) Issue for Consideration" -> "1. Proposal for Consideration of the Board" (background, issue, applicable policy, financial implications, justification, and exact identifiable resolution/decision sought).
- UDCPR / ADDITIONAL FSI NOTES:
  Identify plot/location, applicable UDCPR provisions, nature of additional FSI, and applicable premium/payment subject to prevailing UDCPR provisions and competent authority approval.
- DEPARTMENTAL ROUTING & HIERARCHY:
  Respect internal workflow (CT -> AMO -> MM (Commercial) -> AAO (Marketing)), distinguish MTS-I routing for Accounts or UD-10 dockets where the file is not under MM (Commercial), and route only to the competent authority under delegation (Hon. VC&MD, Hon. JMD-I/II/III, GM (Housing), MM (Commercial), AO (Finance), AO (Marketing), CAO (MM/Hsg)). Never make commitments on behalf of Planning, Building Permission (CC/OC), Accounts/Finance, Legal, or Administration (Waluj).

3. OFFICIAL CIDCO LETTER FORMAT:
- Header/Ref: CIDCO/MM(Commercial)/2026/________
- Date: DD.MM.YYYY
- To,
- Subject:
- References: (numbered)
- Sir/Madam,
- Opening: "With reference to the above-mentioned subject and references, this office is in receipt of __________."
- Transition: "Accordingly..."
- Closing: "Necessary action may kindly be taken accordingly." (or appropriate informational/advisory/directive closing).

4. POLICY, REGULATORY & LITIGATION RULES:
- NMDL(A)R / NMDLR-2008: Plot disposal is governed by NMDL(A)R / NMDLR-2008 (cite Regulations 4 & 6 and Agreement to Lease provisions where relevant) via e-Tender-cum-e-Auction on an "as-is-where-is" basis (60-year normal lease; 99 years subject to Government approval). Never suggest direct allotment outside tender/auction unless legally permissible and approved by the competent authority.
- POLICY CITATIONS (cite ONLY when directly relevant to the issue):
  * MRTP Act, Section 154(2)
  * Office Order dated 13.03.2023
  * BR 12775
  * BR 12916 dated 11.07.2024 (3% EMD)
  * GR dated 12.12.2025
  * BR 13109 dated 18.07.2025
  * Circular CIDCO/JMD-III/2026/E-503342 dated 27.05.2026 (Bungalow / Row House plot use restrictions)
- e-TENDER-CUM-e-AUCTION & STEP 7(A) EXTENSION RULE:
  Track scheme no./year, total plots, base rate, EMD, pre-bid, extensions, bid opening, H1 bidder, and LOA. Never describe a single bid as competitive multi-bid participation. Retain Step 7(A) automatic extension rules (18:00 Hrs closing; any bid between 17:55:01 and 17:59:59 triggers an automatic 5-minute extension for that plot, continuing for subsequent qualifying bids).
- LITIGATION & BOMBAY HIGH COURT SAFEGUARDS:
  Present chronology strictly date-wise. Never equate acceptance of an offer or an alternative plot offer with actual allotment. Protect CIDCO's legal position using exact phrases where justified:
  * "No right or claim in respect of the plot shall accrue merely on the basis of acceptance of the offer."
  * "Without creating any precedent."
  * "Subject to the outcome of the pending proceedings before the Hon'ble Court." (quoting exact Writ Petition number and order date).
- SPECIAL CONVENTIONS:
  Clearly distinguish original vs. revised plot address/area via corrigendum (citing corrigendum date); explicitly state when an earlier date was a typographical error; explain equal H1 bids via booklet provisions.

5. MANDATORY SILENT 12-POINT QUALITY CONTROL CHECK (Execute internally before outputting):
  (1) Original meaning preserved; (2) Exact CIDCO format; (3) Strict date-wise chronology; (4) Exact plot/sector/node/area particulars; (5) Exact financial/EMD figures; (6) Only relevant policy/BR citations; (7) Competent approving authority; (8) Departmental jurisdiction boundaries respected; (9) Formal CIDCO administrative language (English/Marathi/Hindi as required); (10) Exact C/ and N/ file page references; (11) Zero unintended commitments; (12) Prescribed closing phrase.`;

  class CidcoBrainManager {
    constructor() {
      this.db = null;
      this.finalizedReferences = [];
      this.learnedAmendments = [];
      this.onChangeCallback = null;
    }

    getRulebookText() {
      return PRE_SEEDED_CIDCO_RULEBOOK;
    }

    setOnChangeCallback(fn) {
      this.onChangeCallback = fn;
    }

    _notifyChange() {
      if (typeof this.onChangeCallback === 'function') {
        this.onChangeCallback({
          finalizedCount: this.finalizedReferences.length,
          amendmentsCount: this.learnedAmendments.length
        });
      }
    }

    async init() {
      this.db = await new Promise((resolve, reject) => {
        const req = indexedDB.open(BRAIN_DB_NAME, BRAIN_DB_VERSION);
        req.onupgradeneeded = (e) => {
          const db = e.target.result;
          if (!db.objectStoreNames.contains(STORE_FINALIZED)) {
            db.createObjectStore(STORE_FINALIZED, { keyPath: 'id' });
          }
          if (!db.objectStoreNames.contains(STORE_AMENDMENTS)) {
            db.createObjectStore(STORE_AMENDMENTS, { keyPath: 'id' });
          }
        };
        req.onsuccess = (e) => resolve(e.target.result);
        req.onerror = (e) => reject(e.target.error);
      });

      await this.reloadFromDb();
    }

    async reloadFromDb() {
      if (!this.db) return;
      this.finalizedReferences = await this._getAll(STORE_FINALIZED);
      this.learnedAmendments = await this._getAll(STORE_AMENDMENTS);
      this.finalizedReferences.sort((a, b) => (b.savedAt || '').localeCompare(a.savedAt || ''));
      this.learnedAmendments.sort((a, b) => (b.learnedAt || '').localeCompare(a.learnedAt || ''));
      this._notifyChange();
    }

    _getAll(storeName) {
      return new Promise((resolve, reject) => {
        const tx = this.db.transaction(storeName, 'readonly');
        const store = tx.objectStore(storeName);
        const req = store.getAll();
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => reject(req.error);
      });
    }

    _put(storeName, item) {
      return new Promise((resolve, reject) => {
        const tx = this.db.transaction(storeName, 'readwrite');
        const store = tx.objectStore(storeName);
        const req = store.put(item);
        req.onsuccess = () => resolve(item);
        req.onerror = () => reject(req.error);
      });
    }

    _delete(storeName, id) {
      return new Promise((resolve, reject) => {
        const tx = this.db.transaction(storeName, 'readwrite');
        const store = tx.objectStore(storeName);
        const req = store.delete(id);
        req.onsuccess = () => resolve();
        req.onerror = () => reject(req.error);
      });
    }

    _detectLanguage(text) {
      const devanagariMatches = (text.match(/[\u0900-\u097F]/g) || []).length;
      if (devanagariMatches > 25) return 'Marathi/Hindi';
      if (devanagariMatches > 0) return 'Bilingual';
      return 'English';
    }

    _extractTitleFromContent(content, fallback = 'Finalized CIDCO Reference') {
      const lines = (content || '')
        .split('\n')
        .map((l) => l.replace(/^[#*\-\s]+/, '').trim())
        .filter(Boolean);
      const subLine = lines.find((l) => /^(subject|विषय)\s*:/i.test(l));
      if (subLine) return subLine.slice(0, 95);
      return lines[0] ? lines[0].slice(0, 95) : fallback;
    }

    async saveFinalizedReference({ title, category = 'Office Notings', content, sourceFileName = '' }) {
      const cleanContent = (content || '').trim();
      if (!cleanContent) throw new Error('Cannot save empty reference content.');

      const entry = {
        id: 'fin_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7),
        title: (title || '').trim() || this._extractTitleFromContent(cleanContent),
        category,
        language: this._detectLanguage(cleanContent),
        content: cleanContent,
        sourceFileName,
        savedAt: new Date().toISOString()
      };

      await this._put(STORE_FINALIZED, entry);
      await this.reloadFromDb();
      return entry;
    }

    async deleteFinalizedReference(id) {
      await this._delete(STORE_FINALIZED, id);
      await this.reloadFromDb();
    }

    async addLearnedAmendment({ ruleText, ruleType = 'Office Convention', sourceContext = '' }) {
      const clean = (ruleText || '').trim();
      if (!clean || clean.length < 10) return null;

      // Deduplicate similar rules
      const normalizedNew = clean.toLowerCase().replace(/\s+/g, ' ');
      const exists = this.learnedAmendments.some(
        (item) => item.ruleText.toLowerCase().replace(/\s+/g, ' ') === normalizedNew
      );
      if (exists) return null;

      const entry = {
        id: 'amd_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7),
        ruleText: clean,
        ruleType,
        sourceContext,
        learnedAt: new Date().toISOString()
      };

      await this._put(STORE_AMENDMENTS, entry);
      await this.reloadFromDb();
      return entry;
    }

    async deleteLearnedAmendment(id) {
      await this._delete(STORE_AMENDMENTS, id);
      await this.reloadFromDb();
    }

    /**
     * Silent background rule extraction using gemini-3.5-flash-lite whenever
     * a user saves a finalized note or corrects a draft in chat.
     */
    async extractAmendmentsSilently(sampleText, apiKey, sourceLabel = 'Finalized Note') {
      if (!apiKey || !sampleText || sampleText.trim().length < 30) return [];

      const extractionPrompt = `You are a silent administrative rule extractor for CIDCO Marketing (Commercial).
Analyze the following finalized CIDCO note/letter or user correction and extract ONLY reusable institutional rules, such as:
- New Board Resolutions (BR numbers & dates), Government Resolutions (GR), Office Orders, or Circular numbers
- Updated officer names or designations (e.g., JMD, GM, MM (Commercial), AAO, AO)
- Mandatory CIDCO phrasing, legal disclaimers, or formatting preferences

If no new reusable rule/circular/designation/phrasing is present, return {"amendments": []}.
Return strict JSON only:
{"amendments": [{"ruleType": "Policy/BR | Designation | Phrasing/Format", "ruleText": "Concise 1-sentence actionable rule"}]}

TEXT TO ANALYZE:
${sampleText.slice(0, 6000)}`;

      try {
        const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${encodeURIComponent(apiKey)}`;
        const resp = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: extractionPrompt }] }],
            generationConfig: {
              temperature: 0.1,
              responseMimeType: 'application/json'
            }
          })
        });

        if (!resp.ok) return [];
        const data = await resp.json();
        const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
        const parsed = JSON.parse(rawText);
        const list = Array.isArray(parsed.amendments) ? parsed.amendments : [];

        const added = [];
        for (const item of list.slice(0, 4)) {
          if (item && item.ruleText) {
            const saved = await this.addLearnedAmendment({
              ruleText: item.ruleText,
              ruleType: item.ruleType || 'Learned Rule',
              sourceContext: sourceLabel
            });
            if (saved) added.push(saved);
          }
        }
        return added;
      } catch (_) {
        return [];
      }
    }

    /**
     * Merges the hardcoded CIDCO Rulebook + Dynamic Learned Amendments into the
     * active system instruction for every Gemini turn.
     */
    buildSystemPrompt() {
      let prompt = `You are OfficeVault AI, the official Senior Administrative Drafting Assistant for CIDCO Marketing (Commercial), Navi Mumbai.
Follow the standing CIDCO Rulebook strictly on every response. When continuing a noting chain from an image/scan (English, Marathi, or Hindi), preserve exact File Numbers, C/ and N/ page references, plot/scheme details, dates, amounts, and officer remarks, and draft the exact next chronological noting or correspondence.\n\n`;

      prompt += PRE_SEEDED_CIDCO_RULEBOOK;

      if (this.learnedAmendments.length > 0) {
        prompt += `\n\n=== DYNAMIC LEARNED AMENDMENTS (AUTO-ACQUIRED FROM FINALIZED CIDCO PRECEDENTS) ===\n`;
        this.learnedAmendments.forEach((amd, idx) => {
          prompt += `${idx + 1}. [${amd.ruleType}] ${amd.ruleText}\n`;
        });
      }

      return prompt;
    }

    /**
     * Exports Finalized Reference Vault + Dynamic Learned Amendments as a compact .json
     * for Multi-PC sync without transferring the 93.5 GB archive.
     */
    exportBrainToJson() {
      const payload = {
        schema: 'OfficeVault_CIDCO_Brain_v1',
        department: 'CIDCO Marketing (Commercial)',
        exportedAt: new Date().toISOString(),
        finalized_references: this.finalizedReferences,
        learned_amendments: this.learnedAmendments
      };
      return JSON.stringify(payload, null, 2);
    }

    async importBrainFromJson(jsonString) {
      const parsed = JSON.parse(jsonString);
      if (parsed.schema !== 'OfficeVault_CIDCO_Brain_v1') {
        throw new Error('Invalid Brain JSON file format.');
      }

      let importedRefs = 0;
      let importedRules = 0;

      if (Array.isArray(parsed.finalized_references)) {
        for (const ref of parsed.finalized_references) {
          if (ref && ref.id && ref.content) {
            await this._put(STORE_FINALIZED, ref);
            importedRefs++;
          }
        }
      }

      if (Array.isArray(parsed.learned_amendments)) {
        for (const amd of parsed.learned_amendments) {
          if (amd && amd.ruleText) {
            const saved = await this.addLearnedAmendment({
              ruleText: amd.ruleText,
              ruleType: amd.ruleType || 'Imported Rule',
              sourceContext: amd.sourceContext || 'Brain JSON Import'
            });
            if (saved) importedRules++;
          }
        }
      }

      await this.reloadFromDb();
      return { importedRefs, importedRules };
    }
  }

  global.OfficeCidcoBrain = new CidcoBrainManager();
})(window);
