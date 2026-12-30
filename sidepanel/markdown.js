'use strict';

// ── Markdown renderer ──────────────────────────────────
// renderMarkdown(text) → DocumentFragment
//
// Covers the common subset: headings, bold, italic, strikethrough, code, links,
// lists (nested, numbered, task), quotes, tables and rules. Output is built only
// from DOM nodes and textContent, never innerHTML, so HTML in a note is shown as
// text and can't run in the extension page.
const renderMarkdown = (() => {
  const MAX_DEPTH = 20; // stops pathological nesting from overflowing the stack

  const FENCE   = /^ {0,3}(`{3,}|~{3,})/;
  const HEADING = /^ {0,3}(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/;
  const RULE    = /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/;
  const QUOTE   = /^ {0,3}> ?/;
  const ITEM    = /^( *)([-*+]|\d{1,9}[.)])(?: +(.*))?$/;
  const TASK    = /^\[([ xX])\]\s+/;
  const TABLE_DIVIDER = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;

  // Alternatives, in order: escape, code, image/link, bare URL, bold, strike, italic
  const INLINE = new RegExp([
    /\\([!-\/:-@\[-`\{-~])/,
    /(`+)([\s\S]*?[^`])\2(?!`)/,
    /(!?)\[((?:\\.|[^\[\]\\])*)\]\(\s*<?((?:[^\s()<>]|\([^\s()<>]*\))+)>?(?:\s+"[^"]*")?\s*\)/,
    /(https?:\/\/[^\s<>]*[^\s<>.,;:!?)'"*_~])/,
    /\*\*(?=\S)([\s\S]*?\S)\*\*(?!\*)/,
    /(?<![\p{L}\p{N}_])__(?=\S)([\s\S]*?\S)__(?![\p{L}\p{N}_])/,
    /~~(?=\S)([\s\S]*?\S)~~/,
    /\*(?=[^\s*])([\s\S]*?[^\s*])\*(?!\*)/,
    /(?<![\p{L}\p{N}_])_(?=[^\s_])([\s\S]*?[^\s_])_(?![\p{L}\p{N}_])/
  ].map(r => r.source).join('|'), 'gu');

  function el(tag, parent) {
    const node = document.createElement(tag);
    parent.append(node);
    return node;
  }

  // ── Inline ───────────────────────────────────────────
  function appendText(text, parent) {
    text.split('\n').forEach((line, i) => {
      if (i > 0) el('br', parent);
      if (line) parent.append(line);
    });
  }

  function appendLink(href, label, parent, depth) {
    let url;
    try { url = new URL(href); } catch {}
    if (!url || !['http:', 'https:', 'mailto:'].includes(url.protocol)) return false;
    const a = el('a', parent);
    a.href = url.href;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    if (label === null) a.textContent = href;
    else inline(label, a, depth + 1);
    return true;
  }

  function inline(text, parent, depth = 0) {
    if (depth > MAX_DEPTH) { appendText(text, parent); return; }
    let last = 0;
    for (const m of text.matchAll(INLINE)) {
      appendText(text.slice(last, m.index), parent);
      last = m.index + m[0].length;
      const [whole, escaped, , code, bang, label, href, bare, b1, b2, strike, i1, i2] = m;
      if (escaped)             parent.append(escaped);
      else if (code)           el('code', parent).textContent = code.trim() || code;
      else if (href) {
        // Images become links so that a preview never contacts another server
        const shown = bang ? (label || href) : label;
        if (!appendLink(href, shown, parent, depth)) appendText(whole, parent);
      }
      else if (bare)           { if (!appendLink(bare, null, parent, depth)) appendText(whole, parent); }
      else if (b1 ?? b2)       inline(b1 ?? b2, el('strong', parent), depth + 1);
      else if (strike)         inline(strike, el('del', parent), depth + 1);
      else                     inline(i1 ?? i2, el('em', parent), depth + 1);
    }
    appendText(text.slice(last), parent);
  }

  // ── Blocks ───────────────────────────────────────────
  const indentOf = line => line.length - line.trimStart().length;
  const isOrdered = marker => /\d/.test(marker);

  function splitRow(line) {
    return line.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '').split(/(?<!\\)\|/).map(c => c.trim());
  }

  function isTableStart(lines, i) {
    return lines[i].includes('|') && lines[i + 1]?.includes('|') && TABLE_DIVIDER.test(lines[i + 1]) &&
      splitRow(lines[i]).length === splitRow(lines[i + 1]).length;
  }

  function endsParagraph(lines, i) {
    const line = lines[i];
    const item = line.match(ITEM);
    return !line.trim() || FENCE.test(line) || HEADING.test(line) || RULE.test(line) || QUOTE.test(line) ||
      (item && item[3] && (!isOrdered(item[2]) || parseInt(item[2], 10) === 1)) || isTableStart(lines, i);
  }

  function renderFence(lines, i, parent) {
    const marker = lines[i].match(FENCE)[1];
    const body = [];
    for (i++; i < lines.length; i++) {
      const close = lines[i].trim();
      if (close.length >= marker.length && close === marker[0].repeat(close.length)) { i++; break; }
      body.push(lines[i]);
    }
    el('code', el('pre', parent)).textContent = body.join('\n');
    return i;
  }

  function renderTable(lines, i, parent) {
    const head  = splitRow(lines[i]);
    const align = splitRow(lines[i + 1]).map(c =>
      c.endsWith(':') ? (c.startsWith(':') ? 'center' : 'right') : '');
    const wrap  = el('div', parent);
    wrap.className = 'md-table';
    const table = el('table', wrap);
    const addRow = (cells, tag, section) => {
      const row = el('tr', section);
      head.forEach((_, c) => {
        const cell = el(tag, row);
        cell.style.textAlign = align[c];
        inline(cells[c] ?? '', cell);
      });
    };
    addRow(head, 'th', el('thead', table));
    const tbody = el('tbody', table);
    for (i += 2; i < lines.length && lines[i].trim() && lines[i].includes('|'); i++) {
      addRow(splitRow(lines[i]), 'td', tbody);
    }
    return i;
  }

  function renderList(lines, i, parent, depth) {
    const [, { length: base }, firstMarker] = lines[i].match(ITEM);
    const ordered = isOrdered(firstMarker);
    const list = el(ordered ? 'ol' : 'ul', parent);
    if (ordered) list.start = parseInt(firstMarker, 10);

    const isSibling = line => {
      const m = line.match(ITEM);
      return m && m[1].length <= base && isOrdered(m[2]) === ordered && !RULE.test(line);
    };

    while (i < lines.length && isSibling(lines[i])) {
      const [, indent, marker, content = ''] = lines[i].match(ITEM);
      const offset = indent.length + marker.length + 1;
      const task = content.match(TASK);
      const body = [task ? content.slice(task[0].length) : content];

      // Everything indented past the marker belongs to this item
      for (i++; i < lines.length; i++) {
        if (!lines[i].trim()) {
          const next = lines.slice(i).find(l => l.trim());
          if (next === undefined || indentOf(next) <= base) break;
          body.push('');
        } else if (indentOf(lines[i]) > base) {
          body.push(lines[i].slice(Math.min(indentOf(lines[i]), offset)));
        } else break;
      }

      const li = el('li', list);
      if (task) {
        li.className = 'md-task';
        const box = el('input', li);
        box.type = 'checkbox';
        box.disabled = true;
        box.checked = task[1] !== ' ';
      }
      blocks(body, task ? el('div', li) : li, depth + 1);

      // Blank lines between items don't end the list
      let next = i;
      while (next < lines.length && !lines[next].trim()) next++;
      if (next < lines.length && isSibling(lines[next])) i = next;
    }
    return i;
  }

  function blocks(lines, parent, depth) {
    if (depth > MAX_DEPTH) { appendText(lines.join('\n'), el('p', parent)); return; }
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      const heading = line.match(HEADING);
      if (!line.trim()) i++;
      else if (FENCE.test(line)) i = renderFence(lines, i, parent);
      else if (heading) {
        inline(heading[2], el(`h${heading[1].length}`, parent));
        i++;
      } else if (RULE.test(line)) {
        el('hr', parent);
        i++;
      } else if (QUOTE.test(line)) {
        const body = [];
        while (i < lines.length && QUOTE.test(lines[i])) body.push(lines[i++].replace(QUOTE, ''));
        blocks(body, el('blockquote', parent), depth + 1);
      } else if (ITEM.test(line)) i = renderList(lines, i, parent, depth);
      else if (isTableStart(lines, i)) i = renderTable(lines, i, parent);
      else {
        const body = [line.trim()];
        for (i++; i < lines.length && !endsParagraph(lines, i); i++) body.push(lines[i].trim());
        inline(body.join('\n'), el('p', parent));
      }
    }
  }

  return text => {
    const fragment = document.createDocumentFragment();
    const lines = text.replace(/\r\n?/g, '\n').split('\n')
      .map(l => l.replace(/^[ \t]+/, ws => ws.replace(/\t/g, '    ')));
    blocks(lines, fragment, 0);
    return fragment;
  };
})();
