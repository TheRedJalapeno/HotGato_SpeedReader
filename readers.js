// readers.js - turn an uploaded document into plain text, entirely in the browser.
// Nothing here uploads anything. Parsing libraries are fetched from a CDN on first use.
//
// Uploaded HTML/XML is only ever parsed with DOMParser, which does not run scripts
// or load images. Never assign a document's contents to innerHTML.

const CDN = 'https://cdnjs.cloudflare.com/ajax/libs';

function loadScript(url) {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = url;
    script.onload = resolve;
    script.onerror = () => { script.remove(); reject(new Error('Could not load the file reader. Check your connection.')); };
    document.head.appendChild(script);
  });
}

async function openZip(file) {
  if (typeof JSZip === 'undefined') await loadScript(`${CDN}/jszip/3.10.1/jszip.min.js`);
  return JSZip.loadAsync(await file.arrayBuffer());
}

function readTextFile(file) {
  return file.text();
}

async function readPDFFile(file) {
  if (typeof pdfjsLib === 'undefined') {
    await loadScript(`${CDN}/pdf.js/3.11.174/pdf.min.js`);
    pdfjsLib.GlobalWorkerOptions.workerSrc = `${CDN}/pdf.js/3.11.174/pdf.worker.min.js`;
  }
  // isEvalSupported: false closes a known hole where a crafted PDF could run code (CVE-2024-4367).
  const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false }).promise;
  const pages = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const content = await (await pdf.getPage(i)).getTextContent();
    // pdf.js already includes the spaces; adding more would split words apart.
    pages.push(content.items.map((item) => item.str + (item.hasEOL ? ' ' : '')).join(''));
  }
  return pages.join('\n\n');
}

async function readDocxFile(file) {
  if (typeof mammoth === 'undefined') await loadScript(`${CDN}/mammoth/1.6.0/mammoth.browser.min.js`);
  const result = await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() });
  return result.value;
}

// Text of an HTML page, with a line break around each block so words don't run together.
function htmlToText(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll('script, style, noscript, template').forEach((node) => node.remove());
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (!node.parentElement.closest('pre')) node.nodeValue = node.nodeValue.replace(/\s+/g, ' ');
  }
  doc.body.querySelectorAll('br').forEach((node) => node.replaceWith('\n'));
  doc.body.querySelectorAll('address, article, aside, blockquote, caption, dd, div, dl, dt, figcaption, figure, footer, h1, h2, h3, h4, h5, h6, header, hr, li, main, nav, ol, p, pre, section, table, tr, ul')
    .forEach((node) => { node.before('\n'); node.after('\n'); });
  doc.body.querySelectorAll('td, th').forEach((node) => node.after(' '));
  return doc.body.textContent.split('\n').map((line) => line.trim()).filter(Boolean).join('\n\n');
}

async function readHTMLFile(file) {
  return htmlToText(await file.text());
}

async function readEpubFile(file) {
  const zip = await openZip(file);
  const xml = async (path) => new DOMParser().parseFromString(await zip.file(path).async('string'), 'application/xml');
  const tags = (doc, name) => [...doc.getElementsByTagNameNS('*', name)];

  // Follow the book's own reading order ("spine"), not the order of file names.
  let chapters = [];
  if (zip.file('META-INF/container.xml')) {
    const opfPath = tags(await xml('META-INF/container.xml'), 'rootfile')[0]?.getAttribute('full-path');
    if (opfPath && zip.file(opfPath)) {
      const opf = await xml(opfPath);
      const manifest = new Map(tags(opf, 'item').map((item) => [item.getAttribute('id'), item.getAttribute('href')]));
      chapters = tags(opf, 'itemref')
        .map((ref) => manifest.get(ref.getAttribute('idref')))
        .filter(Boolean)
        .map((href) => decodeURIComponent(new URL(href, `http://epub/${opfPath}`).pathname.slice(1)));
    }
  }
  if (!chapters.length) chapters = Object.keys(zip.files).filter((name) => /\.x?html?$/i.test(name)).sort();

  const text = [];
  for (const path of chapters) {
    const entry = zip.file(path);
    if (entry) text.push(htmlToText(await entry.async('string')));
  }
  return text.filter(Boolean).join('\n\n');
}

async function readODTFile(file) {
  const zip = await openZip(file);
  if (!zip.file('content.xml')) throw new Error('This does not look like an ODT file.');
  const doc = new DOMParser().parseFromString(await zip.file('content.xml').async('string'), 'application/xml');

  const walk = (node) => {
    let out = '';
    for (const child of node.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) { out += child.nodeValue; continue; }
      if (child.nodeType !== Node.ELEMENT_NODE) continue;
      const name = child.localName;
      if (name === 'annotation' || name === 'tracked-changes') continue; // comments, deleted text
      if (name === 's' || name === 'tab') out += ' ';
      else if (name === 'line-break') out += '\n';
      else out += walk(child) + (name === 'p' || name === 'h' ? '\n\n' : '');
    }
    return out;
  };
  return walk(doc.getElementsByTagNameNS('*', 'body')[0] || doc.documentElement);
}

// A small RTF-to-text converter (no library needed).
function rtfToText(rtf) {
  const latin = new TextDecoder('windows-1252');
  const skipGroups = /^(fonttbl|colortbl|expandedcolortbl|stylesheet|info|pict|object|header[lrf]?|footer[lrf]?|themedata|colorschememapping|datastore|latentstyles|listtable|listoverridetable|rsidtbl|generator|xmlnstbl|filetbl|revtbl|fldinst)$/;
  const symbols = { par: '\n\n', line: '\n', sect: '\n\n', page: '\n\n', row: '\n', tab: ' ', cell: ' ', emdash: '\u2014', endash: '\u2013', lquote: '\u2018', rquote: '\u2019', ldblquote: '\u201c', rdblquote: '\u201d', bullet: '\u2022' };
  const token = /\\([a-zA-Z]+)(-?\d+)? ?|\\'([0-9a-fA-F]{2})|\\([^a-zA-Z])|([{}])|[\r\n]+|([^\\{}\r\n]+)/g;
  const stack = [];
  let out = '';
  let skip = false;
  let fallbackLength = 1; // characters that follow \uN for readers without Unicode
  let pending = 0;
  let match;

  while ((match = token.exec(rtf))) {
    const [, word, number, hex, symbol, brace, text] = match;
    if (brace === '{') { stack.push([skip, fallbackLength]); pending = 0; }
    else if (brace === '}') { [skip, fallbackLength] = stack.pop() || [false, 1]; pending = 0; }
    else if (word) {
      if (skipGroups.test(word)) skip = true;
      else if (word === 'uc') fallbackLength = Number(number);
      else if (word === 'u') { if (!skip) out += String.fromCharCode((Number(number) + 65536) % 65536); pending = fallbackLength; }
      else if (word === 'bin') token.lastIndex += Number(number);
      else if (!skip && Object.hasOwn(symbols, word)) out += symbols[word];
    } else if (hex) {
      if (pending) pending--;
      else if (!skip) out += latin.decode(new Uint8Array([parseInt(hex, 16)]));
    } else if (symbol) {
      if (symbol === '*') skip = true;
      else if (skip) continue;
      else if (symbol === '\\' || symbol === '{' || symbol === '}') out += symbol;
      else if (symbol === '~') out += ' ';
      else if (symbol === '_') out += '-';
      else if (symbol === '\n' || symbol === '\r') out += '\n\n';
    } else if (text) {
      const rest = text.slice(pending);
      pending = Math.max(0, pending - text.length);
      if (!skip) out += rest;
    }
  }
  return out;
}

async function readRTFFile(file) {
  const rtf = await file.text();
  if (!rtf.startsWith('{\\rtf')) throw new Error('This does not look like an RTF file.');
  return rtfToText(rtf);
}

async function readMarkdownFile(file) {
  return (await file.text())
    .replace(/\r\n/g, '\n')
    .replace(/^---\n[\s\S]*?\n---\n/, '')                     // front matter
    .replace(/^(```|~~~)[\s\S]*?^\1.*$/gm, '')                // code blocks
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')                // images and links
    .replace(/`([^`\n]+)`/g, '$1')                            // inline code
    .replace(/^ {0,3}#{1,6}\s+(.*)$/gm, '\n$1\n')             // headings
    .replace(/^ {0,3}>\s?/gm, '')                             // quotes
    .replace(/^\s*([-*_]\s*){3,}$/gm, '')                     // horizontal rules
    .replace(/^\s*[-*+]\s+/gm, '\n')                          // bullets
    .replace(/(\*\*|__|~~)(?=\S)([\s\S]*?\S)\1/g, '$2')       // bold, strikethrough
    .replace(/(^|[^\w*])\*(?=\S)([^*\n]*?\S)\*(?!\w)/g, '$1$2') // *italic*
    .replace(/(^|\W)_(?=\S)([^_\n]*?\S)_(?!\w)/g, '$1$2')     // _italic_, leaving snake_case alone
    .replace(/<\/?[a-z][^>\n]*>/gi, '');                      // stray HTML tags
}
