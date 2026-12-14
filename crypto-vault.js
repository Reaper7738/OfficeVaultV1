/**
 * crypto-vault.js
 * Web Crypto API (PBKDF2 + AES-GCM) Master Session PIN Lock, Auto-Lock Timer,
 * and Reversible Local PII Masking Shield for CIDCO OfficeVault AI.
 */

(function (global) {
  'use strict';

  const STORAGE_KEY_VAULT = 'officevault_encrypted_vault_v1';
  const STORAGE_KEY_PREFS = 'officevault_public_prefs_v1';
  const MAGIC_HEADER = 'OFFICEVAULT_CIDCO_OK_V1';

  class CryptoVaultManager {
    constructor() {
      this.sessionKey = null;
      this.decryptedData = null;
      this.isUnlocked = false;
      this.autoLockTimer = null;
      this.onLockCallback = null;
      this.prefs = this.loadPublicPrefs();
      this._bindActivityListeners();
    }

    loadPublicPrefs() {
      try {
        const raw = localStorage.getItem(STORAGE_KEY_PREFS);
        return raw
          ? JSON.parse(raw)
          : { piiEnabled: true, autoLockMinutes: 15, customPiiTerms: [] };
      } catch (_) {
        return { piiEnabled: true, autoLockMinutes: 15, customPiiTerms: [] };
      }
    }

    savePublicPrefs() {
      localStorage.setItem(STORAGE_KEY_PREFS, JSON.stringify(this.prefs));
    }

    hasExistingVault() {
      return Boolean(localStorage.getItem(STORAGE_KEY_VAULT));
    }

    setOnLockCallback(fn) {
      this.onLockCallback = fn;
    }

    _arrayBufferToBase64(buffer) {
      const bytes = new Uint8Array(buffer);
      let binary = '';
      for (let i = 0; i < bytes.byteLength; i++) {
        binary += String.fromCharCode(bytes[i]);
      }
      return btoa(binary);
    }

    _base64ToArrayBuffer(base64) {
      const binary = atob(base64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
      }
      return bytes.buffer;
    }

    async _deriveKey(pin, saltBuffer) {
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
          salt: saltBuffer,
          iterations: 150000,
          hash: 'SHA-256'
        },
        keyMaterial,
        { name: 'AES-GCM', length: 256 },
        false,
        ['encrypt', 'decrypt']
      );
    }

    async setupNewVault(pin, initialApiKey = '') {
      if (!/^\d{4,6}$/.test(pin)) {
        throw new Error('PIN must be 4 to 6 numeric digits.');
      }

      const salt = crypto.getRandomValues(new Uint8Array(16));
      const key = await this._deriveKey(pin, salt.buffer);

      this.sessionKey = key;
      this.decryptedData = {
        magic: MAGIC_HEADER,
        apiKey: (initialApiKey || '').trim(),
        createdAt: new Date().toISOString()
      };
      this.isUnlocked = true;

      await this._persistEncryptedPayload(salt.buffer);
      this.resetAutoLockTimer();
      return true;
    }

    async unlockVault(pin) {
      const raw = localStorage.getItem(STORAGE_KEY_VAULT);
      if (!raw) {
        throw new Error('No encrypted vault found. Please set up a new PIN.');
      }

      const parsed = JSON.parse(raw);
      const saltBuf = this._base64ToArrayBuffer(parsed.salt);
      const ivBuf = this._base64ToArrayBuffer(parsed.iv);
      const cipherBuf = this._base64ToArrayBuffer(parsed.ciphertext);

      const key = await this._deriveKey(pin, saltBuf);

      try {
        const plainBuf = await crypto.subtle.decrypt(
          { name: 'AES-GCM', iv: new Uint8Array(ivBuf) },
          key,
          cipherBuf
        );
        const dec = new TextDecoder();
        const payload = JSON.parse(dec.decode(plainBuf));
        if (payload.magic !== MAGIC_HEADER) {
          throw new Error('Invalid PIN.');
        }

        this.sessionKey = key;
        this.decryptedData = payload;
        this.isUnlocked = true;
        this.resetAutoLockTimer();
        return true;
      } catch (_) {
        throw new Error('Incorrect Session PIN. Unable to decrypt local vault.');
      }
    }

    async _persistEncryptedPayload(existingSaltBuffer = null) {
      if (!this.sessionKey || !this.decryptedData) {
        throw new Error('Vault is locked.');
      }

      const existingRaw = localStorage.getItem(STORAGE_KEY_VAULT);
      const saltBuf = existingSaltBuffer
        ? existingSaltBuffer
        : existingRaw
        ? this._base64ToArrayBuffer(JSON.parse(existingRaw).salt)
        : crypto.getRandomValues(new Uint8Array(16)).buffer;

      const iv = crypto.getRandomValues(new Uint8Array(12));
      const enc = new TextEncoder();
      const plainBytes = enc.encode(JSON.stringify(this.decryptedData));

      const cipherBuf = await crypto.subtle.encrypt(
        { name: 'AES-GCM', iv },
        this.sessionKey,
        plainBytes
      );

      localStorage.setItem(
        STORAGE_KEY_VAULT,
        JSON.stringify({
          salt: this._arrayBufferToBase64(saltBuf),
          iv: this._arrayBufferToBase64(iv.buffer),
          ciphertext: this._arrayBufferToBase64(cipherBuf)
        })
      );
    }

    getApiKey() {
      if (!this.isUnlocked || !this.decryptedData) return '';
      return this.decryptedData.apiKey || '';
    }

    async setApiKey(newApiKey) {
      if (!this.isUnlocked || !this.decryptedData) {
        throw new Error('Unlock the vault before saving your API key.');
      }
      this.decryptedData.apiKey = (newApiKey || '').trim();
      await this._persistEncryptedPayload();
    }

    lockVault() {
      this.sessionKey = null;
      this.decryptedData = null;
      this.isUnlocked = false;
      if (this.autoLockTimer) {
        clearTimeout(this.autoLockTimer);
        this.autoLockTimer = null;
      }
      if (typeof this.onLockCallback === 'function') {
        this.onLockCallback();
      }
    }

    resetAutoLockTimer() {
      if (this.autoLockTimer) {
        clearTimeout(this.autoLockTimer);
        this.autoLockTimer = null;
      }
      const mins = Number(this.prefs.autoLockMinutes || 0);
      if (this.isUnlocked && mins > 0) {
        this.autoLockTimer = setTimeout(() => {
          this.lockVault();
        }, mins * 60 * 1000);
      }
    }

    _bindActivityListeners() {
      ['mousemove', 'keydown', 'click', 'scroll'].forEach((evt) => {
        window.addEventListener(
          evt,
          () => {
            if (this.isUnlocked) {
              this.resetAutoLockTimer();
            }
          },
          { passive: true }
        );
      });
    }

    isPiiShieldEnabled() {
      return Boolean(this.prefs.piiEnabled);
    }

    setPiiShieldEnabled(flag) {
      this.prefs.piiEnabled = Boolean(flag);
      this.savePublicPrefs();
    }

    setAutoLockMinutes(mins) {
      this.prefs.autoLockMinutes = Number(mins);
      this.savePublicPrefs();
      this.resetAutoLockTimer();
    }

    setCustomPiiTerms(termsArray) {
      this.prefs.customPiiTerms = (termsArray || [])
        .map((t) => t.trim())
        .filter((t) => t.length >= 3);
      this.savePublicPrefs();
    }

    getCustomPiiTerms() {
      return this.prefs.customPiiTerms || [];
    }

    /**
     * Masks personal identifiers (emails, phones, PAN, 12-digit gov IDs, custom terms)
     * while strictly preserving CIDCO file numbers, plot numbers, BR numbers, C/ & N/ refs,
     * and rupee amounts.
     */
    maskText(text) {
      if (!text || !this.isPiiShieldEnabled()) {
        return { maskedText: text, tokenMap: {}, count: 0 };
      }

      let masked = text;
      const tokenMap = {};
      let counter = 1;

      const replaceWithToken = (match, prefix) => {
        for (const [existingToken, existingVal] of Object.entries(tokenMap)) {
          if (existingVal === match) return existingToken;
        }
        const token = `[${prefix}_${counter++}]`;
        tokenMap[token] = match;
        return token;
      };

      // 1. Custom dictionary entries (longest first)
      const customTerms = [...this.getCustomPiiTerms()].sort((a, b) => b.length - a.length);
      for (const term of customTerms) {
        const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const re = new RegExp(escaped, 'gi');
        masked = masked.replace(re, (m) => replaceWithToken(m, 'PII_CUSTOM'));
      }

      // 2. Email addresses
      masked = masked.replace(
        /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
        (m) => replaceWithToken(m, 'PII_EMAIL')
      );

      // 3. Indian PAN numbers (e.g., ABCDE1234F)
      masked = masked.replace(
        /\b[A-Z]{5}[0-9]{4}[A-Z]\b/g,
        (m) => replaceWithToken(m, 'PII_PAN')
      );

      // 4. 12-digit numeric government IDs (only when not preceded by CIDCO File/BR/Scheme/Receipt markers)
      masked = masked.replace(
        /(?<!(?:File|BR|Scheme|Receipt|Challan|DD|UTR|Ref|No\.?)\s*[:\-]?\s*)\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/gi,
        (m) => replaceWithToken(m, 'PII_GOV_ID')
      );

      // 5. Indian Mobile Numbers (+91 or 10 digits starting with 6-9)
      masked = masked.replace(
        /(?:\+91[\s-]?)?\b[6-9]\d{9}\b/g,
        (m) => replaceWithToken(m, 'PII_PHONE')
      );

      return {
        maskedText: masked,
        tokenMap,
        count: Object.keys(tokenMap).length
      };
    }

    unmaskText(text, tokenMap) {
      if (!text || !tokenMap || Object.keys(tokenMap).length === 0) {
        return text;
      }
      let restored = text;
      for (const [token, originalValue] of Object.entries(tokenMap)) {
        restored = restored.split(token).join(originalValue);
      }
      return restored;
    }
  }

  global.OfficeCryptoVault = new CryptoVaultManager();
})(window);
