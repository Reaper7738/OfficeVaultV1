/**
 * docx-slot-filler.js
 * Exact .DOCX XML Slot-Filling via JSZip (preserving word/styles.xml, headers,
 * footers, margins, borders, and tables from matched CIDCO .docx precedents)
 * + Fallback Official CIDCO .DOCX Builder (Nirmala UI / Times New Roman)
 * + Clean Text Extractor for e-Office / MS Word paste.
 */

(function (global) {
  'use strict';

  const WORD_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';

  class DocxSlotFillerEngine {
    /**
     * Strips Markdown syntax cleanly so text pastes natively into e-Office or MS Word.
     */
    toCleanPlainText(markdownText) {
      if (!markdownText) return '';
      return markdownText
        .replace(/^#{1,6}\s+/gm, '')
        .replace(/\*\*(.*?)\*\*/g, '$1')
        .replace(/\*(.*?)\*/g, '$1')
        .replace(/`{1,3}([^`]+)`{1,3}/g, '$1')
        .replace(/^\s*>\s?/gm, '')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
    }

    /**
     * Clones an existing CIDCO .docx precedent via JSZip, keeping 100% of styles.xml,
     * headers, footers, page margins (<w:sectPr>), and borders while replacing body
     * text paragraphs with the newly drafted CIDCO note/letter.
     */
    async cloneAndFillDocx(templateArrayBuffer, draftedMarkdown) {
      if (typeof JSZip === 'undefined') {
        throw new Error('JSZip library not loaded.');
      }

      const zip = await JSZip.loadAsync(templateArrayBuffer);
      const docXmlFile = zip.file('word/document.xml');
      if (!docXmlFile) {
        throw new Error('Invalid .docx template: missing word/document.xml');
      }

      const xmlString = await docXmlFile.async('string');
      const parser = new DOMParser();
      const xmlDoc = parser.parseFromString(xmlString, 'application/xml');

      const body = xmlDoc.getElementsByTagNameNS(WORD_NS, 'body')[0];
      if (!body) {
        throw new Error('Invalid .docx template: missing <w:body>');
      }

      // Preserve section properties (<w:sectPr>) which hold page size, margins & header/footer links
      const sectPr = body.getElementsByTagNameNS(WORD_NS, 'sectPr')[0] || null;

      // Sample formatting (<w:pPr> and <w:rPr>) from a representative body paragraph in the template
      const existingParas = Array.from(body.getElementsByTagNameNS(WORD_NS, 'p'));
      let samplePPr = null;
      let sampleRPr = null;

      for (const p of existingParas) {
        const text = p.textContent || '';
        if (text.trim().length > 25) {
          const pPr = p.getElementsByTagNameNS(WORD_NS, 'pPr')[0];
          const rPr = p.getElementsByTagNameNS(WORD_NS, 'rPr')[0];
          if (pPr) samplePPr = pPr.cloneNode(true);
          if (rPr) sampleRPr = rPr.cloneNode(true);
          break;
        }
      }

      // Keep top letterhead block (up to first 2 short header paragraphs or letterhead table)
      const preservedTopNodes = [];
      const childNodes = Array.from(body.childNodes);
      for (let i = 0; i < childNodes.length; i++) {
        const node = childNodes[i];
        if (node === sectPr) continue;
        if (i === 0 && node.localName === 'tbl') {
          // Preserve CIDCO letterhead table at top of document
          preservedTopNodes.push(node.cloneNode(true));
        } else if (
          i < 2 &&
          node.localName === 'p' &&
          /(CIDCO|CITY AND INDUSTRIAL|सिटको|महाराष्ट्र)/i.test(node.textContent || '')
        ) {
          preservedTopNodes.push(node.cloneNode(true));
        }
      }

      // Clear existing body children
      while (body.firstChild) {
        body.removeChild(body.firstChild);
      }

      // Re-append preserved letterhead nodes
      for (const topNode of preservedTopNodes) {
        body.appendChild(topNode);
      }

      // Convert drafted text lines into styled <w:p> nodes matching template's <w:pPr>/<w:rPr>
      const lines = draftedMarkdown.split('\n');
      for (const rawLine of lines) {
        const cleanLine = rawLine.replace(/^#{1,6}\s+/, '').trim();
        const isBoldLine =
          /^\*\*.*\*\*$/.test(cleanLine) ||
          /^(Subject|References|To,|Sir\/Madam|\(A\)\s*Issue|1\.\s*Proposal|File No)/i.test(cleanLine);

        const displayLine = cleanLine.replace(/\*\*/g, '');

        const pEl = xmlDoc.createElementNS(WORD_NS, 'w:p');
        if (samplePPr) {
          pEl.appendChild(samplePPr.cloneNode(true));
        }

        const rEl = xmlDoc.createElementNS(WORD_NS, 'w:r');
        const rPrEl = sampleRPr ? sampleRPr.cloneNode(true) : xmlDoc.createElementNS(WORD_NS, 'w:rPr');

        if (isBoldLine && !rPrEl.getElementsByTagNameNS(WORD_NS, 'b').length) {
          const bEl = xmlDoc.createElementNS(WORD_NS, 'w:b');
          rPrEl.appendChild(bEl);
        }

        // Ensure Devanagari compatibility font fallback
        if (!rPrEl.getElementsByTagNameNS(WORD_NS, 'rFonts').length) {
          const fontsEl = xmlDoc.createElementNS(WORD_NS, 'w:rFonts');
          fontsEl.setAttribute('w:ascii', 'Times New Roman');
          fontsEl.setAttribute('w:hAnsi', 'Times New Roman');
          fontsEl.setAttribute('w:cs', 'Nirmala UI');
          rPrEl.appendChild(fontsEl);
        }

        rEl.appendChild(rPrEl);

        const tEl = xmlDoc.createElementNS(WORD_NS, 'w:t');
        tEl.setAttribute('xml:space', 'preserve');
        tEl.textContent = displayLine;
        rEl.appendChild(tEl);

        pEl.appendChild(rEl);
        body.appendChild(pEl);
      }

      // Re-append <w:sectPr> at the end of <w:body>
      if (sectPr) {
        body.appendChild(sectPr);
      }

      const serializer = new XMLSerializer();
      const updatedXml = serializer.serializeToString(xmlDoc);
      zip.file('word/document.xml', updatedXml);

      return zip.generateAsync({
        type: 'blob',
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
      });
    }

    /**
     * Fallback Official CIDCO .DOCX Builder (used in Standalone Mode or when no .docx
     * precedent was matched). Uses Nirmala UI for Devanagari and Times New Roman for English.
     */
    async buildFallbackCidcoDocx(draftedMarkdown) {
      if (typeof window.docx === 'undefined') {
        throw new Error('docx builder library not loaded.');
      }

      const { Document, Packer, Paragraph, TextRun, AlignmentType } = window.docx;
      const lines = draftedMarkdown.split('\n');
      const paragraphs = [];

      for (const rawLine of lines) {
        const cleanLine = rawLine.replace(/^#{1,6}\s+/, '').trim();
        const isBold =
          /^\*\*.*\*\*$/.test(cleanLine) ||
          /^(CIDCO\/|Date:|To,|Subject:|References:|Sir\/Madam|\(A\)\s*Issue|1\.\s*Proposal)/i.test(
            cleanLine
          );
        const isRightAligned = /^(Submitted for|Approval of the Hon|Yours faithfully|Manager \(Marketing)/i.test(
          cleanLine
        );
        const displayLine = cleanLine.replace(/\*\*/g, '');
        const hasDevanagari = /[\u0900-\u097F]/.test(displayLine);

        paragraphs.push(
          new Paragraph({
            alignment: isRightAligned ? AlignmentType.RIGHT : AlignmentType.LEFT,
            spacing: { after: 140, line: 276 },
            children: [
              new TextRun({
                text: displayLine,
                bold: isBold,
                font: hasDevanagari ? 'Nirmala UI' : 'Times New Roman',
                size: 24 // 12pt
              })
            ]
          })
        );
      }

      const doc = new Document({
        sections: [
          {
            properties: {
              page: {
                margin: { top: 1440, right: 1440, bottom: 1440, left: 1440 }
              }
            },
            children: paragraphs
          }
        ]
      });

      return Packer.toBlob(doc);
    }

    triggerBlobDownload(blob, filename) {
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    }
  }

  global.OfficeDocxEngine = new DocxSlotFillerEngine();
})(window);
