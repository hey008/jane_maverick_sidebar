'use strict';

// ── Markdown ⇄ DOM ─────────────────────────────────────
// renderMarkdown(text) → DocumentFragment
// toMarkdown(element)  → string (the reverse, for the rich text editor)
//
// Covers the common subset: headings, bold, italic, strikethrough, code, links,
// lists (nested, numbered, task), quotes, tables and rules. Output is built only
// from DOM nodes and textContent, never innerHTML, so HTML in a note is shown as
// text and can't run in the extension page.
const { renderMarkdown, toMarkdown } = (() => {
  const MAX_DEPTH = 20; // stops pathological nesting from overflowing the stack

  const FENCE   = /^ {0,3}(`{3,}(?!.*`)|~{3,})\s*(\S*)/;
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
    /(!?)\[((?:\\.|[^\[\]\\])*)\]\(\s*<?((?:[^\s()<>]|\([^\s()<>]*\))+)>?(?:\s+"([^"]*)")?\s*\)/,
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

  function appendLink(href, label, parent, depth, { title, image } = {}) {
    let url;
    try { url = new URL(href); } catch {}
    if (!url || !['http:', 'https:', 'mailto:'].includes(url.protocol)) return false;
    const a = el('a', parent);
    a.setAttribute('href', href);
    if (title) a.title = title;
    if (image) a.dataset.image = 'true';
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    if (label === null) a.textContent = href;
    else inline(label, a, depth + 1, true);
    return true;
  }

  function inline(text, parent, depth = 0, inLink = false) {
    if (depth > MAX_DEPTH) { appendText(text, parent); return; }
    let last = 0;
    for (const m of text.matchAll(INLINE)) {
      appendText(text.slice(last, m.index), parent);
      last = m.index + m[0].length;
      const [whole, escaped, , code, bang, label, href, title, bare, b1, b2, strike, i1, i2] = m;
      if (escaped)             parent.append(escaped);
      else if (code)           el('code', parent).textContent = code.trim() || code;
      else if (href && inLink) appendText(whole, parent); // links can't nest
      else if (href) {
        // Images become links so that a preview never contacts another server
        const shown = bang ? (label || href) : label;
        if (!appendLink(href, shown, parent, depth, { title, image: !!bang })) appendText(whole, parent);
      }
      else if (bare)           { if (inLink || !appendLink(bare, null, parent, depth)) appendText(whole, parent); }
      else if (b1 ?? b2)       inline(b1 ?? b2, el('strong', parent), depth + 1, inLink);
      else if (strike)         inline(strike, el('del', parent), depth + 1, inLink);
      else                     inline(i1 ?? i2, el('em', parent), depth + 1, inLink);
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
    const [, marker, lang] = lines[i].match(FENCE);
    const body = [];
    for (i++; i < lines.length; i++) {
      const close = lines[i].trim();
      if (close.length >= marker.length && close === marker[0].repeat(close.length)) { i++; break; }
      body.push(lines[i]);
    }
    const pre = el('pre', parent);
    if (lang) pre.dataset.lang = lang;
    pre.textContent = body.join('\n');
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
      if (task) li.dataset.task = task[1] === ' ' ? 'todo' : 'done';
      blocks(body, li, depth + 1);
      // Text sits directly in the item, which is what contenteditable expects
      const first = li.firstElementChild;
      if (first?.matches('p')) first.replaceWith(...first.childNodes);
      if (!li.firstChild) el('br', li);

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

  function render(text) {
    const fragment = document.createDocumentFragment();
    const lines = text.replace(/\r\n?/g, '\n').split('\n')
      .map(l => l.replace(/^[ \t]+/, ws => ws.replace(/\t/g, '    ')));
    blocks(lines, fragment, 0);
    return fragment;
  }

  // ── DOM → Markdown ───────────────────────────────────
  // Also reads pasted HTML, so unknown elements are treated as plain containers.
  const BLOCKS = 'p, div, section, article, header, footer, main, aside, figure, ' +
    'h1, h2, h3, h4, h5, h6, blockquote, pre, ul, ol, table, hr';
  const IGNORED = 'script, style, template, noscript, head, title, meta, link';
  const WRAPS = { STRONG: 'strong', B: 'strong', EM: 'em', I: 'em', DEL: 'del', S: 'del', STRIKE: 'del' };
  const LINK_TARGET = /^(?:[^\s()<>]|\([^\s()<>]*\))+$/;
  const WORD = /[\p{L}\p{N}_]/u;

  // Escape only text that would otherwise be read as formatting, unless strict
  let strict = false;
  function escapeText(text) {
    const probe = document.createElement('div');
    inline(text, probe);
    const plain = probe.textContent === text &&
      [...probe.children].every(n => n.matches('a') && n.textContent === n.getAttribute('href'));
    if (plain && !strict) return text;
    return text.split(/(https?:\/\/[^\s<>]+)/)
      .map((part, i) => i % 2 ? part : part.replace(/[\\`*_~[\]]/g, '\\$&'))
      .join('');
  }

  function escapeLineStart(line) {
    if (/^\d{1,9}[.)](?: |$)/.test(line)) return line.replace(/[.)]/, '\\$&');
    const special = HEADING.test(line) || RULE.test(line) || QUOTE.test(line) || FENCE.test(line) ||
      ITEM.test(line) || (line.includes('|') && TABLE_DIVIDER.test(line));
    return special ? `\\${line}` : line;
  }

  function codeSpan(text) {
    if (!text.trim()) return text;
    const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map(t => t.length));
    const ticks = '`'.repeat(longest + 1);
    const pad = /^`|`$/.test(text) ? ' ' : '';
    return ticks + pad + text + pad + ticks;
  }

  function linkMarkdown(a, label) {
    let href = a.getAttribute('href') ?? '';
    try {
      if (!['http:', 'https:', 'mailto:'].includes(new URL(href).protocol)) return label;
    } catch { return label; }
    if (!label.trim()) return label;
    if (a.textContent === href && escapeText(href) === href && /^https?:/.test(href)) return href;
    if (!LINK_TARGET.test(href)) href = href.replace(/[\s()<>]/g, encodeURIComponent).replace(/\(/g, '%28').replace(/\)/g, '%29');
    const title = a.title ? ` "${a.title.replace(/"/g, '')}"` : '';
    return `${a.dataset.image ? '!' : ''}[${label}](${href}${title})`;
  }

  // Formatting marks must touch the text, so move outer spaces outside them
  function wrap(content, mark) {
    const [, before, core, after] = content.match(/^(\s*)([\s\S]*?)(\s*)$/);
    return core ? before + mark + core + mark + after : content;
  }

  function inlineMarkdown(nodes, inLink = false, active = []) { // active: marks already open
    const parts = []; // { kind, text }; neighbours of the same kind are merged
    const add = (kind, text) => {
      if (!text) return;
      const last = parts.at(-1);
      if (last && last.kind === kind) last.text += text;
      else parts.push({ kind, text });
    };
    const visit = node => {
      if (node.nodeType === Node.TEXT_NODE) {
        add('raw', node.data.replace(/\u200b/g, '').replace(/[\s\u00a0]+/g, ' '));
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE || node.matches(IGNORED)) return;
      const kind = WRAPS[node.tagName];
      // Google Docs wraps everything it copies in <b style="font-weight: normal">
      const unstyled = kind === 'strong' && /^(normal|[1-4]00)$/.test(node.style.fontWeight);
      if (node.tagName === 'BR') add('text', '\n');
      else if (node.tagName === 'CODE') add('code', node.textContent.replace(/\s+/g, ' '));
      else if (node.tagName === 'A' && !inLink) add('text', linkMarkdown(node, inlineMarkdown(node.childNodes, true, active)));
      else if (node.tagName === 'IMG') {
        if (/^https?:/.test(node.getAttribute('src') ?? '')) {
          add('text', `![${escapeText(node.alt || 'image').replace(/(?<!\\)[[\]]/g, '\\$&')}](${node.src.replace(/\(/g, '%28').replace(/\)/g, '%29')})`);
        }
      }
      else if (kind && !unstyled && !active.includes(kind)) add(kind, inlineMarkdown(node.childNodes, inLink, [...active, kind]));
      else node.childNodes.forEach(visit);
    };
    nodes.forEach(visit);

    const texts = parts.map(({ kind, text }) => {
      if (kind === 'code') return codeSpan(text);
      if (kind !== 'raw') return text;
      const escaped = escapeText(text);
      return inLink ? escaped.replace(/(?<!\\)[[\]]/g, '\\$&') : escaped;
    });
    return parts.map(({ kind }, i) => {
      const text = texts[i];
      if (kind === 'strong') return wrap(text, '**');
      if (kind === 'del') return wrap(text, '~~');
      if (kind === 'em') {
        // _ doesn't work inside a word; * is ambiguous next to **
        const plain = j => ['raw', 'text'].includes(parts[j]?.kind) ? texts[j] : '';
        const touchesWord = (WORD.test(plain(i - 1).at(-1) ?? '') && /^\S/.test(text)) ||
          (WORD.test(plain(i + 1)[0] ?? '') && /\S$/.test(text));
        return wrap(text, touchesWord ? '*' : '_');
      }
      return text;
    }).join('');
  }

  // Each visible character with the formatting around it, for comparing two trees
  function signature(nodes) {
    let out = '';
    const visit = (node, marks) => {
      if (node.nodeType === Node.TEXT_NODE) {
        for (const ch of node.data) if (/[^\s\u200b]/.test(ch)) out += ch + marks;
      } else if (node.nodeType === Node.ELEMENT_NODE && !node.matches(IGNORED)) {
        const mark = WRAPS[node.tagName] ?? (node.tagName === 'CODE' ? 'code' : '');
        const next = mark && !marks.includes(mark) ? [...marks.split(' '), mark].sort().join(' ') : marks;
        node.childNodes.forEach(child => visit(child, next));
      }
    };
    nodes.forEach(node => visit(node, ''));
    return out;
  }

  // Marks in separate pieces of text can combine into formatting that wasn't there.
  // Read the result back, and escape everything if it doesn't match.
  function safeInline(nodes) {
    const markdown = inlineMarkdown(nodes);
    const readBack = document.createElement('div');
    inline(markdown, readBack);
    if (signature(readBack.childNodes) === signature(nodes)) return markdown;
    strict = true;
    try { return inlineMarkdown(nodes); } finally { strict = false; }
  }

  const oneLine = nodes => safeInline(nodes).replace(/\s*\n\s*/g, ' ').trim();

  function preText(pre) {
    const copy = pre.cloneNode(true);
    copy.querySelectorAll('br').forEach(br => br.replaceWith('\n'));
    return copy.textContent.replace(/\u00a0/g, ' ').replace(/\n$/, '');
  }

  function listMarkdown(list) {
    const ordered = list.tagName === 'OL';
    let number = ordered ? list.start : 0;
    const items = [];
    for (const child of list.children) {
      if (child.matches('ul, ol')) {
        // Chrome's indent command nests lists beside items rather than inside them
        const nested = listMarkdown(child);
        if (items.length) items.push(nested.replace(/^(?=.)/gm, ' '.repeat(ordered ? 3 : 2)));
        else items.push(nested);
        continue;
      }
      if (!child.matches('li')) continue;
      const marker = ordered ? `${number++}. ` : '- ';
      const box = child.querySelector(':scope > input[type=checkbox], :scope > p > input[type=checkbox]');
      const done = child.dataset.task ? child.dataset.task === 'done' : box?.checked;
      const task = child.dataset.task || box ? `[${done ? 'x' : ' '}] ` : '';
      const body = blocksMarkdown(child).reduce((text, block, i) =>
        i === 0 ? block : text + (ITEM.test(block.split('\n')[0]) ? '\n' : '\n\n') + block, '');
      const literal = !task && TASK.test(body) ? '\\' : ''; // text that looks like a checkbox
      items.push(marker + task + literal + body.replace(/\n(?=.)/g, `\n${' '.repeat(marker.length)}`));
    }
    return items.join('\n');
  }

  function tableMarkdown(table) {
    const rows = [...table.rows].map(row => [...row.cells]);
    if (!rows.length) return '';
    const width = Math.max(...rows.map(r => r.length));
    const line = cells => `| ${cells.join(' | ')} |`;
    const text = row => line(Array.from({ length: width }, (_, i) =>
      row[i] ? oneLine(row[i].childNodes).replace(/(?<!\\)\|/g, '\\|') : ''));
    const divider = line(Array.from({ length: width }, (_, i) =>
      ({ center: ':-:', right: '--:' })[rows[0][i]?.style.textAlign] ?? '---'));
    return [text(rows[0]), divider, ...rows.slice(1).map(text)].join('\n');
  }

  function blocksMarkdown(parent) {
    const out = [];
    let run = [];
    const flush = () => {
      const text = safeInline(run).split('\n').map(l => escapeLineStart(l.trim())).join('\n')
        .replace(/\n{2,}/g, '\n\n').trim();
      if (text) out.push(text);
      run = [];
    };
    for (const node of parent.childNodes) {
      const isBlock = node.nodeType === Node.ELEMENT_NODE && !node.matches(IGNORED) &&
        (node.matches(BLOCKS) || node.querySelector(BLOCKS));
      if (!isBlock) { run.push(node); continue; }
      flush();
      const heading = node.tagName.match(/^H([1-6])$/);
      if (heading) {
        const text = oneLine(node.childNodes).replace(/(^|\s)(#+)$/, '$1\\$2'); // or it reads as a closing mark
        if (text) out.push(`${'#'.repeat(heading[1])} ${text}`);
      } else if (node.matches('hr')) out.push('---');
      else if (node.matches('pre')) {
        const text = preText(node);
        const longest = Math.max(2, ...(text.match(/`+/g) ?? []).map(t => t.length));
        const fence = '`'.repeat(longest + 1);
        out.push(`${fence}${node.dataset.lang ?? ''}\n${text}\n${fence}`);
      } else if (node.matches('blockquote')) {
        const text = blocksMarkdown(node).join('\n\n');
        if (text) out.push(text.replace(/^/gm, '> ').replace(/^> $/gm, '>'));
      } else if (node.matches('ul, ol')) {
        const text = listMarkdown(node);
        if (text) out.push(text);
      } else if (node.matches('table')) out.push(tableMarkdown(node));
      else out.push(...blocksMarkdown(node));
    }
    flush();
    return out.filter(Boolean);
  }

  return { renderMarkdown: render, toMarkdown: root => blocksMarkdown(root).join('\n\n') };
})();
