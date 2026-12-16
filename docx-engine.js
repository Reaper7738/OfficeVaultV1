/**
 * docx-engine.js
 * Clean Plain-Text Converter (for e-Office / Word paste) and
 * Client-Side .DOCX Generator & Precedent Style Cloner (via JSZip).
 */

(function (global) {
  'use strict';

  function escapeXml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');
  }

  class DocxEngine {
    toCleanPlainText(markdownText) {
      return String(markdownText || '')
        .replace(/\$\$\s*\\text\{[^}]*\}\s*\$\$/g, '\n\n')
        .replace(/<br\s*\/?>/gi, '\n\n')
        .replace(/^#{1,6}\s+/gm, '')
        .replace(/\*\*(.*?)\*\*/g, '$1')
        .replace(/\*(.*?)\*/g, '$1')
        .replace(/`([^`]+)`/g, '$1')
        .replace(/\n{4,}/g, '\n\n\n')
        .trim();
    }

    _buildWordParagraphXml(lineText) {
      const trimmed = lineText.trim();
      if (!trimmed || trimmed === '<br>' || trimmed === '<br/>') {
        return `<w:p><w:r><w:t xml:space="preserve"> </w:t></w:r></w:p>`;
      }

      const isBoldLine =
        /^\*\*.*\*\*$/.test(trimmed) ||
        /^(File No\.|Subject|Ref\.|References|To,|Sir\/Madam,|Yours faithfully,)/i.test(
          trimmed.replace(/\*\*/g, '')
        );

      const cleanLine = trimmed.replace(/^#{1,6}\s+/, '').replace(/\*\*/g, '');

      return `<w:p>
        <w:pPr>
          <w:spacing w:after="120" w:line="276" w:lineRule="auto"/>
        </w:pPr>
        <w:r>
          <w:rPr>
            <w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Nirmala UI"/>
            <w:sz w:val="24"/>
            <w:szCs w:val="24"/>
            ${isBoldLine ? '<w:b/><w:bCs/>' : ''}
          </w:rPr>
          <w:t xml:space="preserve">${escapeXml(cleanLine)}</w:t>
        </w:r>
      </w:p>`;
    }

    async buildFallbackCidcoDocx(markdownText) {
      if (typeof JSZip === 'undefined') {
        throw new Error('JSZip library not loaded.');
      }

      const zip = new JSZip();
      const lines = String(markdownText || '').split('\n');
      const bodyParagraphs = lines.map((l) => this._buildWordParagraphXml(l)).join('\n');

      zip.file(
        '[Content_Types].xml',
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`
      );

      zip.folder('_rels').file(
        '.rels',
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`
      );

      zip.folder('word').file(
        'document.xml',
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    ${bodyParagraphs}
    <w:sectPr>
      <w:pgSz w:w="11906" w:h="16838"/>
      <w:pgMar w:top="1440" w:right="1152" w:bottom="1440" w:left="1440"/>
    </w:sectPr>
  </w:body>
</w:document>`
      );

      return zip.generateAsync({
        type: 'blob',
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
      });
    }

    async cloneAndFillDocx(templateArrayBuffer, markdownText) {
      if (typeof JSZip === 'undefined') {
        return this.buildFallbackCidcoDocx(markdownText);
      }

      try {
        const zip = await JSZip.loadAsync(templateArrayBuffer);
        const docFile = zip.file('word/document.xml');
        if (!docFile) return this.buildFallbackCidcoDocx(markdownText);

        const xmlStr = await docFile.async('string');
        const sectMatch = xmlStr.match(/<w:sectPr[\s\S]*?<\/w:sectPr>/);
        const sectPr =
          sectMatch?.[0] ||
          `<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1152" w:bottom="1440" w:left="1440"/></w:sectPr>`;

        const lines = String(markdownText || '').split('\n');
        const bodyParagraphs = lines.map((l) => this._buildWordParagraphXml(l)).join('\n');

        const updatedXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    ${bodyParagraphs}
    ${sectPr}
  </w:body>
</w:document>`;

        zip.file('word/document.xml', updatedXml);
        return zip.generateAsync({
          type: 'blob',
          mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
        });
      } catch (_) {
        return this.buildFallbackCidcoDocx(markdownText);
      }
    }

    triggerBlobDownload(blob, fileName) {
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    }
  }

  global.OfficeDocxEngine = new DocxEngine();
})(window);
