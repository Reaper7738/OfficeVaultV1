/**
 * crypto-vault.js
 * Hardened Zero-Backend Cryptographic Vault:
 * - AES-256-GCM encryption for API key, open chat tabs, Finalized Drafts, and Custom Rules
 * - PBKDF2-HMAC-SHA256 with 600,000 iterations
 * - 30-second mouse/keyboard/scroll inactivity full-blur lock (free tab switching & clipboard)
 * - Exponential PIN brute-force lockout
 * - Always-on local PII masking shield
 */

(function (global) {
  'use strict';

  const META_STORAGE_KEY = 'officevault_crypto_meta_v2';
  const LOCKOUT_STORAGE_KEY = 'officevault_pin_lockout_v2';
  const ENCRYPTED_DB_NAME = 'OfficeVaultEncryptedVaultDB';
  const ENCRYPTED_STORE = 'encrypted_payloads';
  const PBKDF2_ITERATIONS = 600000;
  const INACTIVITY_TIMEOUT_MS = 30000; // 30 seconds strict desk privacy lock

  function bufToBase64(buf) {
    const bytes = new Uint8Array(buf);
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }

  function base64ToBuf(b64) {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes.buffer;
  }

  class CryptoVaultManager {
    constructor() {
      this.cryptoKey = null;
      this.isUnlocked = false;
      this.onLockCallback = null;
      this.inactivityTimer = null;
      this.lastActivityStamp = 0;
      this.db = null;

      this.vaultData = {
        apiKey: '',
        sessions: [],
        finalizedReferences: [],
        customRules: [],
        customPiiTerms: []
      };

      this._bindDeskActivityListeners();
    }

    async init() {
      this.db = await new Promise((resolve, reject) => {
        const req = indexedDB.open(ENCRYPTED_DB_NAME, 1);
        req.onupgradeneeded = (e) => {
          const db = e.target.result;
          if (!db.objectStoreNames.contains(ENCRYPTED_STORE)) {
            db.createObjectStore(ENCRYPTED_STORE, { keyPath: 'id' });
          }
        };
        req.onsuccess = (e) => resolve(e.target.result);
        req.onerror = (e) => reject(e.target.error);
      });
    }

    setOnLockCallback(fn) {
      this.onLockCallback = fn;
    }

    hasExistingVault() {
      return Boolean(localStorage.getItem(META_STORAGE_KEY));
    }

    getLockoutRemainingSeconds() {
      try {
        const raw = JSON.parse(localStorage.getItem(LOCKOUT_STORAGE_KEY) || '{}');
        if (!raw.lockedUntil) return 0;
        const diff = Math.ceil((raw.lockedUntil - Date.now()) / 1000);
        return diff > 0 ? diff : 0;
      } catch (_) {
        return 0;
      }
    }

    _recordFailedPinAttempt() {
      try {
        const raw = JSON.parse(localStorage.getItem(LOCKOUT_STORAGE_KEY) || '{"fails":0}');
        const fails = (raw.fails || 0) + 1;
        let lockSeconds = 0;
        if (fails === 3) lockSeconds = 30;
        else if (fails === 4) lockSeconds = 120;
        else if (fails >= 5) lockSeconds = 600;

        localStorage.setItem(
          LOCKOUT_STORAGE_KEY,
          JSON.stringify({
            fails,
            lockedUntil: lockSeconds > 0 ? Date.now() + lockSeconds * 1000 : 0
          })
        );
      } catch (_) {}
    }

    _clearFailedPinAttempts() {
      localStorage.removeItem(LOCKOUT_STORAGE_KEY);
    }

    async _deriveAesKey(pin, saltBuf) {
      const enc = new TextEncoder();
      const keyMaterial = await crypto.subtle.importKey(
        'raw',
        enc.encode(pin),
        { name: 'PBKDF2' },
        false,
        ['deriveKey']
      );

      return crypto.subtle.deriveKey(
        {
          name: 'PBKDF2',
          salt: saltBuf,
          iterations: PBKDF2_ITERATIONS,
          hash: 'SHA-256'
        },
        keyMaterial,
        { name: 'AES-GCM', length: 256 },
        false,
        ['encrypt', 'decrypt']
      );
    }

    async _encryptObject(obj, key) {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const encoded = new TextEncoder().encode(JSON.stringify(obj));
      const cipherBuf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoded);
      return {
        iv: bufToBase64(iv.buffer),
        ciphertext: bufToBase64(cipherBuf)
      };
    }

    async _decryptObject(payload, key) {
      const iv = new Uint8Array(base64ToBuf(payload.iv));
      const cipherBuf = base64ToBuf(payload.ciphertext);
      const plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, cipherBuf);
      return JSON.parse(new TextDecoder().decode(plainBuf));
    }

    async _writeEncryptedBlob(id, encryptedPayload) {
      return new Promise((resolve, reject) => {
        const tx = this.db.transaction(ENCRYPTED_STORE, 'readwrite');
        tx.objectStore(ENCRYPTED_STORE).put({ id, ...encryptedPayload });
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    }

    async _readEncryptedBlob(id) {
      return new Promise((resolve, reject) => {
        const tx = this.db.transaction(ENCRYPTED_STORE, 'readonly');
        const req = tx.objectStore(ENCRYPTED_STORE).get(id);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => reject(req.error);
      });
    }

    async setupNewVault(pin, initialApiKey = '') {
      if (!/^\d{4,6}$/.test(pin)) {
        throw new Error('PIN must be 4 to 6 numeric digits.');
      }
      const salt = crypto.getRandomValues(new Uint8Array(16));
      const key = await this._deriveAesKey(pin, salt.buffer);
      const verifier = await this._encryptObject({ check: 'OFFICEVAULT_VERIFIED_V2' }, key);

      localStorage.setItem(
        META_STORAGE_KEY,
        JSON.stringify({
          salt: bufToBase64(salt.buffer),
          iterations: PBKDF2_ITERATIONS,
          verifier
        })
      );

      this.cryptoKey = key;
      this.isUnlocked = true;
      this.vaultData = {
        apiKey: (initialApiKey || '').trim(),
        sessions: [],
        finalizedReferences: [],
        customRules: [],
        customPiiTerms: []
      };

      await this.persistVaultData();
      this._clearFailedPinAttempts();
      this._resetInactivityTimer();
    }

    async unlockVault(pin) {
      const remaining = this.getLockoutRemainingSeconds();
      if (remaining > 0) {
        throw new Error(`Too many wrong PIN attempts. Locked for ${remaining}s.`);
      }

      const rawMeta = localStorage.getItem(META_STORAGE_KEY);
      if (!rawMeta) throw new Error('Vault not initialized.');
      const meta = JSON.parse(rawMeta);

      try {
        const key = await this._deriveAesKey(pin, base64ToBuf(meta.salt));
        const checkObj = await this._decryptObject(meta.verifier, key);
        if (checkObj.check !== 'OFFICEVAULT_VERIFIED_V2') {
          throw new Error('Invalid PIN');
        }

        const storedBlob = await this._readEncryptedBlob('main_vault');
        if (storedBlob) {
          const decrypted = await this._decryptObject(storedBlob, key);
          this.vaultData = {
            apiKey: decrypted.apiKey || '',
            sessions: Array.isArray(decrypted.sessions) ? decrypted.sessions : [],
            finalizedReferences: Array.isArray(decrypted.finalizedReferences)
              ? decrypted.finalizedReferences
              : [],
            customRules: Array.isArray(decrypted.customRules) ? decrypted.customRules : [],
            customPiiTerms: Array.isArray(decrypted.customPiiTerms) ? decrypted.customPiiTerms : []
          };
        }

        this.cryptoKey = key;
        this.isUnlocked = true;
        this._clearFailedPinAttempts();
        this._resetInactivityTimer();
      } catch (_) {
        this._recordFailedPinAttempt();
        const lockSecs = this.getLockoutRemainingSeconds();
        if (lockSecs > 0) {
          throw new Error(`Incorrect PIN. Vault locked for ${lockSecs} seconds.`);
        }
        throw new Error('Incorrect Session PIN.');
      }
    }

    async persistVaultData() {
      if (!this.isUnlocked || !this.cryptoKey) return;
      // Strip transient image preview URLs before encrypting to keep vault compact & fast
      const cleanSessions = (this.vaultData.sessions || []).slice(0, 35).map((s) => ({
        ...s,
        messages: (s.messages || []).map((m) => ({
          ...m,
          images: (m.images || []).map((img) => ({ name: img.name, mimeType: img.mimeType }))
        }))
      }));

      const payloadToEncrypt = {
        ...this.vaultData,
        sessions: cleanSessions
      };

      const encrypted = await this._encryptObject(payloadToEncrypt, this.cryptoKey);
      await this._writeEncryptedBlob('main_vault', encrypted);
    }

    lockVault() {
      this.cryptoKey = null;
      this.isUnlocked = false;
      this.vaultData = {
        apiKey: '',
        sessions: [],
        finalizedReferences: [],
        customRules: [],
        customPiiTerms: []
      };
      if (this.inactivityTimer) {
        clearTimeout(this.inactivityTimer);
        this.inactivityTimer = null;
      }
      document.body.classList.add('vault-locked');
      if (typeof this.onLockCallback === 'function') {
        this.onLockCallback();
      }
    }

    _bindDeskActivityListeners() {
      const handleActivity = () => {
        if (!this.isUnlocked) return;
        const now = Date.now();
        if (now - this.lastActivityStamp < 400) return;
        this.lastActivityStamp = now;
        this._resetInactivityTimer();
      };

      ['mousemove', 'mousedown', 'keydown', 'scroll', 'touchstart'].forEach((evt) => {
        window.addEventListener(evt, handleActivity, { passive: true });
      });
    }

    _resetInactivityTimer() {
      if (this.inactivityTimer) clearTimeout(this.inactivityTimer);
      if (!this.isUnlocked) return;
      this.inactivityTimer = setTimeout(() => {
        if (this.isUnlocked) {
          this.lockVault();
        }
      }, INACTIVITY_TIMEOUT_MS);
    }

    getApiKey() {
      return this.vaultData.apiKey || '';
    }

    async setApiKey(newKey) {
      this.vaultData.apiKey = (newKey || '').trim();
      await this.persistVaultData();
    }

    getCustomPiiTerms() {
      return this.vaultData.customPiiTerms || [];
    }

    async setCustomPiiTerms(terms) {
      this.vaultData.customPiiTerms = Array.isArray(terms) ? terms : [];
      await this.persistVaultData();
    }

    /**
     * Always-on local PII scrubber: replaces Aadhaar, PAN, Indian mobile numbers,
     * email addresses, and user-defined sensitive terms with reversible placeholders
     * before any prompt is transmitted to Gemini.
     */
    maskText(inputText) {
      let text = String(inputText || '');
      const tokenMap = {};
      let counter = 1;

      const replaceWithToken = (regex, label) => {
        text = text.replace(regex, (match) => {
          const token = `[${label}_${counter++}]`;
          tokenMap[token] = match;
          return token;
        });
      };

      // Custom sensitive terms first
      for (const term of this.getCustomPiiTerms()) {
        const clean = (term || '').trim();
        if (clean.length >= 3) {
          const escaped = clean.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          replaceWithToken(new RegExp(escaped, 'gi'), 'CONFIDENTIAL_TERM');
        }
      }

      // Aadhaar (12-digit with optional spaces/hyphens)
      replaceWithToken(/\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/g, 'AADHAAR_ID');
      // PAN Card (ABCDE1234F)
      replaceWithToken(/\b[A-Z]{5}\d{4}[A-Z]\b/g, 'PAN_ID');
      // Indian Mobile Numbers (+91 or 10-digit starting 6-9)
      replaceWithToken(/(?:\+91[\s-]?)?[6-9]\d{9}\b/g, 'MOBILE_NO');
      // Email Addresses
      replaceWithToken(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, 'EMAIL_ID');

      return { maskedText: text, tokenMap };
    }

    unmaskText(outputText, tokenMap) {
      let result = String(outputText || '');
      for (const [token, original] of Object.entries(tokenMap || {})) {
        result = result.split(token).join(original);
      }
      return result;
    }
  }

  global.OfficeCryptoVault = new CryptoVaultManager();
})(window);
