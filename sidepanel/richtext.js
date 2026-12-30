'use strict';

// ── Rich text editor ───────────────────────────────────
// createRichEditor({ root, toolbar, linkBar, onChange }) → { setMarkdown, focus }
//
// A contenteditable that loads and reports Markdown (see markdown.js). Edits go
// through execCommand: deprecated, but it is the only built-in way to change
// contenteditable content and keep native undo.
const createRichEditor = ({ root, toolbar, linkBar, onChange }) => {
  const blockSelect = toolbar.querySelector('select');
  const linkInput   = linkBar.querySelector('input');
  const linkOpen    = linkBar.querySelector('[data-link="open"]');
  let savedRange = null;

  const exec = (command, value) => document.execCommand(command, false, value);

  // ── Selection helpers ────────────────────────────────
  function currentRange() {
    const sel = getSelection();
    if (!sel.rangeCount) return null;
    const range = sel.getRangeAt(0);
    return root.contains(range.commonAncestorContainer) ? range : null;
  }

  function setRange(range) {
    const sel = getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  }

  // Toolbar menus and the link field take focus, so put the selection back first
  function restoreSelection() {
    root.focus();
    if (savedRange && root.contains(savedRange.commonAncestorContainer)) setRange(savedRange);
  }

  function closest(selector, range = currentRange()) {
    if (!range) return null;
    const node = range.startContainer;
    const found = (node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement).closest(selector);
    return found && found !== root && root.contains(found) ? found : null;
  }

  function selectedItems() {
    const range = currentRange();
    if (!range) return [];
    const items = [...root.querySelectorAll('li')].filter(li => range.intersectsNode(li));
    // Leave out parents that only match because a nested item is selected
    return items.filter(li => li === closest('li') || !items.some(other => other !== li && li.contains(other)));
  }

  // ── Content ──────────────────────────────────────────
  function emptyParagraph() {
    const p = document.createElement('p');
    p.append(document.createElement('br'));
    return p;
  }

  // Keep the document typeable: never empty, and always a line after a code block etc.
  function tidy() {
    root.querySelectorAll('[style]').forEach(node => {
      if (!node.matches('th, td')) node.removeAttribute('style');
    });
    const last = root.lastElementChild;
    if (!last || last.matches('pre, blockquote, hr, .md-table')) root.append(emptyParagraph());
    root.toggleAttribute('data-empty',
      root.children.length === 1 && root.firstElementChild.matches('p, div') && !root.textContent);
  }

  function changed() {
    tidy();
    onChange(toMarkdown(root));
    updateToolbar();
  }

  // ── Commands ─────────────────────────────────────────
  function setBlock(tag) {
    const quote = closest('blockquote');
    if (quote && tag !== 'blockquote') {
      // formatBlock can't lift a paragraph out of a quote
      const range = currentRange().cloneRange();
      const hasBlocks = quote.querySelector('p, div, ul, ol, pre, h1, h2, h3, h4, h5, h6');
      if (hasBlocks) quote.replaceWith(...quote.childNodes);
      else {
        const p = document.createElement('p');
        p.append(...quote.childNodes);
        quote.replaceWith(p);
      }
      setRange(range);
    }
    if (!(quote && tag === 'blockquote')) exec('formatBlock', `<${tag}>`);
    changed();
  }

  function toggleTask() {
    if (!closest('ul')) exec('insertUnorderedList');
    const items = selectedItems();
    const remove = items.length > 0 && items.every(li => li.dataset.task);
    items.forEach(li => {
      if (remove) delete li.dataset.task;
      else li.dataset.task ||= 'todo';
    });
    changed();
  }

  function toggleCode() {
    const range = currentRange();
    if (!range || closest('pre')) return;
    const code = closest('code');
    if (code) {
      const after = document.createRange();
      if (range.collapsed) {
        const space = document.createTextNode('\u00a0'); // gives the caret somewhere to go
        code.after(space);
        after.setStart(space, 1);
      } else {
        const text = document.createTextNode(code.textContent);
        code.replaceWith(text);
        after.selectNodeContents(text);
      }
      setRange(after);
      changed();
      return;
    }
    if (range.collapsed) return;
    const holder = document.createElement('div');
    const el = document.createElement('code');
    el.textContent = range.toString();
    holder.append(el);
    exec('insertHTML', holder.innerHTML);
  }

  const COMMANDS = {
    bold:    () => exec('bold'),
    italic:  () => exec('italic'),
    strike:  () => exec('strikeThrough'),
    bullets: () => exec('insertUnorderedList'),
    numbers: () => exec('insertOrderedList'),
    task:    toggleTask,
    code:    toggleCode,
    link:    openLinkBar
  };

  // ── Links ────────────────────────────────────────────
  function parseLink(raw) {
    const text = raw.trim();
    if (!text) return null;
    try {
      const url = new URL(/^(https?:|mailto:)/i.test(text) ? text : `https://${text}`);
      return ['http:', 'https:', 'mailto:'].includes(url.protocol) ? url.href : null;
    } catch { return null; }
  }

  function openLinkBar() {
    if (!savedRange) return;
    const link = closest('a', savedRange);
    linkInput.value = link?.getAttribute('href') ?? '';
    linkInput.removeAttribute('aria-invalid');
    linkOpen.hidden = !link;
    linkBar.hidden = false;
    linkInput.focus();
    linkInput.select();
  }

  function closeLinkBar() { linkBar.hidden = true; }

  function applyLink() {
    const href = parseLink(linkInput.value);
    if (linkInput.value.trim() && !href) {
      linkInput.setAttribute('aria-invalid', 'true');
      return;
    }
    closeLinkBar();
    restoreSelection();
    const link = closest('a');
    if (link) { // act on the whole link, not just the caret position
      const range = document.createRange();
      range.selectNodeContents(link);
      setRange(range);
    }
    if (!href) {
      if (link) exec('unlink');
    } else if (getSelection().isCollapsed) {
      const holder = document.createElement('div');
      const a = document.createElement('a');
      a.href = href;
      a.textContent = linkInput.value.trim();
      holder.append(a);
      exec('insertHTML', holder.innerHTML);
    } else exec('createLink', href);
    if (link || href) getSelection().collapseToEnd();
  }

  linkBar.addEventListener('submit', (e) => { e.preventDefault(); applyLink(); });
  linkBar.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { closeLinkBar(); restoreSelection(); }
  });
  linkOpen.addEventListener('click', () => {
    const href = parseLink(linkInput.value);
    if (href) chrome.tabs.create({ url: href });
  });

  // ── Toolbar ──────────────────────────────────────────
  function updateToolbar() {
    const states = {
      bold:    document.queryCommandState('bold') && !closest('h1, h2, h3, h4, h5, h6'),
      italic:  document.queryCommandState('italic'),
      strike:  document.queryCommandState('strikeThrough'),
      bullets: !!closest('ul, ol')?.matches('ul') && !closest('li')?.dataset.task,
      numbers: !!closest('ul, ol')?.matches('ol'),
      task:    !!closest('li')?.dataset.task,
      code:    !!closest('code'),
      link:    !!closest('a')
    };
    toolbar.querySelectorAll('[data-cmd]').forEach(btn => {
      btn.setAttribute('aria-pressed', String(states[btn.dataset.cmd]));
    });
    const tag = closest('blockquote, pre, h1, h2, h3')?.tagName.toLowerCase();
    blockSelect.value = tag ?? 'p';
  }

  document.addEventListener('selectionchange', () => {
    const range = currentRange();
    if (!range) return;
    savedRange = range.cloneRange();
    updateToolbar();
  });

  // Keep the text selected while a button is pressed
  toolbar.addEventListener('mousedown', (e) => { if (e.target.closest('button')) e.preventDefault(); });
  toolbar.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-cmd]');
    if (!btn) return;
    restoreSelection();
    COMMANDS[btn.dataset.cmd]();
  });
  blockSelect.addEventListener('change', () => {
    const tag = blockSelect.value;
    restoreSelection();
    setBlock(tag);
  });

  // ── Typing ───────────────────────────────────────────
  // Markdown typed at the start of a line, followed by a space, applies the format
  const SHORTCUTS = [
    [/^#{1,3}$/,      marker => setBlock(`h${marker.length}`)],
    [/^>$/,           () => setBlock('blockquote')],
    [/^```$/,         () => setBlock('pre')],
    [/^[-*+]$/,       () => exec('insertUnorderedList')],
    [/^1[.)]$/,       () => exec('insertOrderedList')],
    [/^\[[ xX]?\]$/,  marker => {
      toggleTask();
      if (/x/i.test(marker)) { closest('li').dataset.task = 'done'; changed(); }
    }]
  ];

  function applyShortcut() {
    const range = currentRange();
    const block = closest('li, p, div, h1, h2, h3, h4, h5, h6, blockquote, pre');
    if (!range?.collapsed || !block?.matches('p, div, li')) return false;
    const before = document.createRange();
    before.selectNodeContents(block);
    before.setEnd(range.startContainer, range.startOffset);
    const marker = before.toString();
    const shortcut = SHORTCUTS.find(([pattern]) => pattern.test(marker));
    if (!shortcut) return false;
    if (block.matches('li') && !marker.startsWith('[')) return false;
    setRange(before);
    exec('delete');
    shortcut[1](marker);
    return true;
  }

  root.addEventListener('beforeinput', (e) => {
    if (e.inputType === 'insertText' && e.data === ' ' && applyShortcut()) e.preventDefault();
    // Dropped content would bypass the clean-up that paste does
    if (e.inputType === 'insertFromDrop') e.preventDefault();
    // Formatting that Markdown can't store
    if (['formatUnderline', 'formatFontColor', 'formatFontName'].includes(e.inputType)) e.preventDefault();
  });

  root.addEventListener('input', (e) => {
    if (e.inputType === 'insertParagraph') {
      // Chrome copies the ticked state to the item that Enter creates
      const li = closest('li');
      if (li?.dataset.task && !li.textContent) li.dataset.task = 'todo';
    }
    changed();
  });

  root.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    if (e.key === 'Tab' && closest('li')) {
      e.preventDefault();
      exec(e.shiftKey ? 'outdent' : 'indent');
    } else if (e.key === 'Enter' && closest('pre')) {
      e.preventDefault();
      exec('insertLineBreak');
    } else if (e.key.toLowerCase() === 'k' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      openLinkBar();
    }
  });

  // Paste goes through Markdown, which keeps basic formatting and drops the rest
  root.addEventListener('paste', (e) => {
    e.preventDefault();
    const text = e.clipboardData.getData('text/plain');
    const html = e.clipboardData.getData('text/html');
    if (closest('pre') || (!html && !text.includes('\n'))) { exec('insertText', text); return; }
    const markdown = html
      ? toMarkdown(new DOMParser().parseFromString(html, 'text/html').body)
      : text;
    const holder = document.createElement('div');
    holder.append(renderMarkdown(markdown));
    const only = holder.children.length === 1 && holder.firstElementChild;
    exec('insertHTML', only && only.matches('p') ? only.innerHTML : holder.innerHTML);
  });

  root.addEventListener('click', (e) => {
    const link = e.target.closest('a');
    if (link) {
      e.preventDefault();
      const href = parseLink(link.getAttribute('href') ?? '');
      if ((e.metaKey || e.ctrlKey) && href) chrome.tabs.create({ url: href });
      return;
    }
    // The checkbox is drawn in the margin to the left of the item
    const li = e.target.closest('li[data-task]');
    if (li && e.target === li && e.clientX < li.getBoundingClientRect().left) {
      li.dataset.task = li.dataset.task === 'done' ? 'todo' : 'done';
      changed();
    }
  });

  exec('defaultParagraphSeparator', 'p');
  exec('styleWithCSS', false);

  return {
    setMarkdown(markdown) {
      savedRange = null;
      closeLinkBar();
      root.replaceChildren(renderMarkdown(markdown));
      tidy();
      root.scrollTop = 0;
    },
    focus() { root.focus(); }
  };
};
