/**
 * DocxExport — 주간 업무 보고를 Word(.docx) 파일로 만든다. 외부 라이브러리 없이 브라우저에서 동작한다.
 *
 * 서식: 가운데 큰 제목 → 기간(회색) → 항목 제목(남색 + 아래 선) → 글머리표(●, 하위 -).
 * 스타일·번호 매기기·테마는 docx-template.js(예전 회의록 양식에서 추출)를 그대로 쓴다.
 */
(function (global) {
  'use strict';

  const T = global.DocxTemplate;

  const NAVY = '1F3864';
  const NOTE_COLOR = '666666';
  const BULLET_NUM_ID = '2';

  // ---------------------------------------------------------------- XML 조각

  function esc(text) {
    return String(text)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      // XML 1.0에서 허용되지 않는 제어 문자 제거
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
  }

  /** 글자 묶음(run). 줄바꿈은 <w:br/>로. */
  function run(text, rPr = '') {
    const props = rPr ? `<w:rPr>${rPr}</w:rPr>` : '';
    const lines = String(text).split('\n');
    const body = lines
      .map((line, i) => (i ? '<w:br/>' : '') + `<w:t xml:space="preserve">${esc(line)}</w:t>`)
      .join('');
    return `<w:r>${props}${body}</w:r>`;
  }

  function para(pPr, runs) {
    return `<w:p><w:pPr>${pPr}</w:pPr>${runs}</w:p>`;
  }

  function heading1(text) {
    return para(
      `<w:pStyle w:val="1"/><w:pBdr><w:bottom w:val="single" w:sz="8" w:space="2" w:color="${NAVY}"/></w:pBdr>` +
        '<w:spacing w:before="280" w:after="100"/>',
      run(text, `<w:color w:val="${NAVY}"/>`)
    );
  }

  function bullet(text, level = 0) {
    const spacing = level ? '<w:spacing w:after="30" w:line="300" w:lineRule="auto"/>' : '<w:spacing w:after="40" w:line="300" w:lineRule="auto"/>';
    return para(
      `<w:pStyle w:val="a4"/><w:numPr><w:ilvl w:val="${level ? 1 : 0}"/><w:numId w:val="${BULLET_NUM_ID}"/></w:numPr>${spacing}`,
      run(text)
    );
  }

  function coreXml(info, now) {
    const iso = new Date(now).toISOString().replace(/\.\d{3}Z$/, 'Z');
    return (
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
      '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" ' +
      'xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" ' +
      'xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' +
      `<dc:title>${esc(info.title || '문서')}</dc:title>` +
      `<dc:creator>${esc(info.author || '할 일')}</dc:creator>` +
      `<dcterms:created xsi:type="dcterms:W3CDTF">${iso}</dcterms:created>` +
      `<dcterms:modified xsi:type="dcterms:W3CDTF">${iso}</dcterms:modified>` +
      '</cp:coreProperties>'
    );
  }

  const APP_XML =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
    '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" ' +
    'xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">' +
    '<Template>Normal.dotm</Template><Application>Microsoft Office Word</Application><DocSecurity>0</DocSecurity>' +
    '<ScaleCrop>false</ScaleCrop><LinksUpToDate>false</LinksUpToDate><SharedDoc>false</SharedDoc>' +
    '<HyperlinksChanged>false</HyperlinksChanged><AppVersion>16.0000</AppVersion></Properties>';

  // ---------------------------------------------------------------- ZIP (무압축 저장)

  const CRC_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c >>> 0;
    }
    return table;
  })();

  function crc32(bytes) {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }

  function dosDateTime(date) {
    const time = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
    const day = ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
    return { time, day };
  }

  /** files: [{ name, data: string }] → Uint8Array(zip) */
  function zip(files, now = new Date()) {
    const encoder = new TextEncoder();
    const { time, day } = dosDateTime(now);
    const chunks = [];
    const central = [];
    let offset = 0;
    for (const file of files) {
      const name = encoder.encode(file.name);
      const data = typeof file.data === 'string' ? encoder.encode(file.data) : file.data;
      const crc = crc32(data);
      const local = new DataView(new ArrayBuffer(30));
      local.setUint32(0, 0x04034b50, true);
      local.setUint16(4, 20, true); // 필요한 버전
      local.setUint16(6, 0x0800, true); // UTF-8 파일 이름
      local.setUint16(8, 0, true); // 무압축
      local.setUint16(10, time, true);
      local.setUint16(12, day, true);
      local.setUint32(14, crc, true);
      local.setUint32(18, data.length, true);
      local.setUint32(22, data.length, true);
      local.setUint16(26, name.length, true);
      local.setUint16(28, 0, true);
      chunks.push(new Uint8Array(local.buffer), name, data);

      const entry = new DataView(new ArrayBuffer(46));
      entry.setUint32(0, 0x02014b50, true);
      entry.setUint16(4, 20, true);
      entry.setUint16(6, 20, true);
      entry.setUint16(8, 0x0800, true);
      entry.setUint16(10, 0, true);
      entry.setUint16(12, time, true);
      entry.setUint16(14, day, true);
      entry.setUint32(16, crc, true);
      entry.setUint32(20, data.length, true);
      entry.setUint32(24, data.length, true);
      entry.setUint16(28, name.length, true);
      entry.setUint32(42, offset, true);
      central.push(new Uint8Array(entry.buffer), name);
      offset += 30 + name.length + data.length;
    }
    const centralSize = central.reduce((n, c) => n + c.length, 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, files.length, true);
    end.setUint16(10, files.length, true);
    end.setUint32(12, centralSize, true);
    end.setUint32(16, offset, true);
    const all = [...chunks, ...central, new Uint8Array(end.buffer)];
    const out = new Uint8Array(all.reduce((n, c) => n + c.length, 0));
    let at = 0;
    for (const c of all) {
      out.set(c, at);
      at += c.length;
    }
    return out;
  }

  const MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

  /** 보고서 → word/document.xml. 예전 회의록 양식의 스타일(남색 항목 제목 · 글머리표)을 쓴다. */
  function buildReportXml(report) {
    const parts = [
      para('<w:spacing w:after="80"/><w:jc w:val="center"/>',
        run(report.title, '<w:b/><w:bCs/><w:sz w:val="36"/><w:szCs w:val="36"/>')),
      para('<w:spacing w:after="200"/><w:jc w:val="center"/>',
        run(report.rangeLabel, `<w:color w:val="${NOTE_COLOR}"/><w:sz w:val="20"/><w:szCs w:val="20"/>`)),
    ];
    for (const section of report.sections) {
      parts.push(heading1(section.heading));
      if (!section.items.length) parts.push(bullet('없음'));
      for (const item of section.items) {
        parts.push(bullet(item.text));
        for (const sub of item.sub) parts.push(bullet(sub, 1));
      }
    }
    const sectPr =
      '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/>' +
      '<w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="708" w:footer="708" w:gutter="0"/>' +
      '<w:cols w:space="720"/><w:docGrid w:linePitch="360"/></w:sectPr>';
    return T.__documentOpen + '<w:body>' + parts.join('') + sectPr + '</w:body></w:document>';
  }

  function packageFiles(documentXml, info, now) {
    return zip([
      { name: '[Content_Types].xml', data: T['[Content_Types].xml'] },
      { name: '_rels/.rels', data: T['_rels/.rels'] },
      { name: 'word/document.xml', data: documentXml },
      { name: 'word/_rels/document.xml.rels', data: T['word/_rels/document.xml.rels'] },
      { name: 'word/theme/theme1.xml', data: T['word/theme/theme1.xml'] },
      { name: 'word/settings.xml', data: T['word/settings.xml'] },
      { name: 'word/numbering.xml', data: T['word/numbering.xml'] },
      { name: 'word/styles.xml', data: T['word/styles.xml'] },
      { name: 'word/webSettings.xml', data: T['word/webSettings.xml'] },
      { name: 'word/fontTable.xml', data: T['word/fontTable.xml'] },
      { name: 'docProps/core.xml', data: coreXml(info, now) },
      { name: 'docProps/app.xml', data: APP_XML },
    ], new Date(now));
  }

  function buildReportDocx(report, now = Date.now()) {
    return packageFiles(buildReportXml(report), { title: report.title, author: '' }, now);
  }

  /** 바이트(또는 글)를 파일로 내려받는다. */
  function downloadBytes(data, fileName, mime) {
    const blob = new Blob([data], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }

  global.DocxExport = Object.freeze({ zip, crc32, MIME, buildReportXml, buildReportDocx, downloadBytes });
})(globalThis);
