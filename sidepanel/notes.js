'use strict';

// ── Notes editor ───────────────────────────────────────
// Loaded after sidepanel.js and shares its globals (btnNotes, sitesList, closeManagePanel, …).
// Each note has its own storage key, so panels in different windows can edit
// different notes without overwriting each other:
//
//   note_<id> = { id, text, format, updatedAt, writer }
//
// format is 'text' or 'markdown'; notes saved before it existed count as 'text'.
//
(() => {
  const NOTE_PREFIX   = 'note_';
  const SAVE_DELAY_MS = 300;
  const CONFIRM_MS    = 3000;
  const PANEL_ID      = crypto.randomUUID(); // tells our own writes from other panels'

  const panel       = document.getElementById('notes-panel');
  const select      = document.getElementById('notes-select');
  const textarea    = document.getElementById('notes-text');
  const preview     = document.getElementById('notes-preview');
  const formatSel   = document.getElementById('notes-format');
  const btnPreview  = document.getElementById('btn-note-preview');
  const status      = document.getElementById('notes-status');
  const btnNew      = document.getElementById('btn-note-new');
  const btnDownload = document.getElementById('btn-note-download');
  const btnDelete   = document.getElementById('btn-note-delete');
  const btnClose    = document.getElementById('btn-notes-close');

  const notes = new Map(); // id → note
  const dirty = new Set(); // ids with unsaved text
  let currentId    = null;
  let previewing   = false; // only applies to Markdown notes
  let saveTimer    = null;
  let confirmTimer = null;

  // ── Helpers ──────────────────────────────────────────
  function noteTitle(note) {
    const line = note.text.split('\n').find(l => l.trim());
    if (!line) return 'Untitled note';
    const title = isMarkdown(note) ? line.trim().replace(/^#{1,6}\s+/, '') : line.trim();
    return title.slice(0, 60);
  }

  function isMarkdown(note) { return note.format === 'markdown'; }

  function sortedNotes() {
    return [...notes.values()].sort((a, b) => b.updatedAt - a.updatedAt);
  }

  function renderSelect() {
    select.replaceChildren(...sortedNotes().map(n => new Option(noteTitle(n), n.id)));
    select.value = currentId;
  }

  // Show the editor or the preview, matching the current note's format
  function renderView() {
    const note = notes.get(currentId);
    const markdown = isMarkdown(note);
    const showPreview = markdown && previewing;
    formatSel.value = markdown ? 'markdown' : 'text';
    textarea.placeholder = markdown ? 'Write in Markdown…' : 'Write a note…';
    btnPreview.hidden = !markdown;
    btnPreview.textContent = showPreview ? 'Edit' : 'Preview';
    textarea.hidden = showPreview;
    preview.hidden = !showPreview;
    if (!showPreview) { preview.replaceChildren(); return; }
    if (note.text.trim()) {
      preview.replaceChildren(renderMarkdown(note.text));
    } else {
      const empty = document.createElement('p');
      empty.className = 'notes-preview-empty';
      empty.textContent = 'Nothing to preview yet';
      preview.replaceChildren(empty);
    }
  }

  function focusView() { (textarea.hidden ? preview : textarea).focus(); }

  function showNote(id) {
    resetDeleteConfirm();
    currentId = id;
    textarea.value = notes.get(id).text;
    status.textContent = '';
    preview.scrollTop = 0;
    renderView();
    renderSelect();
  }

  // A new note only reaches storage once something is typed into it.
  // It starts in the same format as the note that was open.
  function createNote() {
    const note = { id: crypto.randomUUID(), text: '', format: notes.get(currentId)?.format ?? 'text', updatedAt: Date.now() };
    notes.set(note.id, note);
    showNote(note.id);
  }

  function showLatestNote() {
    const [latest] = sortedNotes();
    if (latest) showNote(latest.id);
    else createNote();
  }

  // ── Saving ───────────────────────────────────────────
  async function save() {
    clearTimeout(saveTimer);
    if (dirty.size === 0) return;
    const ids = [...dirty];
    dirty.clear();
    try {
      await chrome.storage.local.set(Object.fromEntries(
        ids.map(id => [NOTE_PREFIX + id, Object.assign(notes.get(id), { writer: PANEL_ID })])
      ));
      if (dirty.size === 0) status.textContent = 'Saved';
    } catch (err) {
      console.error(err);
      ids.forEach(id => { if (notes.has(id)) dirty.add(id); });
      status.textContent = 'Couldn’t save. Download this note to keep it.';
    }
  }

  textarea.addEventListener('input', () => {
    const note = notes.get(currentId);
    note.text = textarea.value;
    note.updatedAt = Date.now();
    dirty.add(currentId);
    status.textContent = 'Saving…';
    renderSelect();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(save, SAVE_DELAY_MS);
  });

  // Don't lose the last keystrokes when the side panel closes
  window.addEventListener('pagehide', save);

  // ── Note actions ─────────────────────────────────────
  select.addEventListener('change', () => {
    save();
    showNote(select.value);
  });

  btnNew.addEventListener('click', () => {
    save();
    previewing = false;
    const blank = sortedNotes().find(n => !n.text);
    if (blank) showNote(blank.id);
    else createNote();
    textarea.focus();
  });

  formatSel.addEventListener('change', () => {
    const note = notes.get(currentId);
    note.format = formatSel.value;
    previewing = false;
    renderView();
    renderSelect();
    if (note.text || note.writer) { // blank unsaved notes stay out of storage
      dirty.add(currentId);
      save();
    }
  });

  btnPreview.addEventListener('click', () => {
    previewing = !previewing;
    renderView();
    focusView();
  });

  btnDownload.addEventListener('click', () => {
    const note = notes.get(currentId);
    const name = noteTitle(note).replace(/[\\/:*?"<>|\x00-\x1f]/g, '-').replace(/^\.+/, '');
    const url  = URL.createObjectURL(new Blob([note.text], { type: isMarkdown(note) ? 'text/markdown' : 'text/plain' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `${name || 'note'}.${isMarkdown(note) ? 'md' : 'txt'}`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  });

  function resetDeleteConfirm() {
    clearTimeout(confirmTimer);
    btnDelete.classList.remove('confirming');
    btnDelete.title = 'Delete note';
    btnDelete.setAttribute('aria-label', 'Delete note');
  }

  // First click arms the button, second click deletes
  btnDelete.addEventListener('click', async () => {
    if (!btnDelete.classList.contains('confirming')) {
      btnDelete.classList.add('confirming');
      btnDelete.title = 'Click again to delete';
      btnDelete.setAttribute('aria-label', 'Click again to delete');
      status.textContent = 'Click delete again to confirm';
      confirmTimer = setTimeout(() => {
        resetDeleteConfirm();
        status.textContent = '';
      }, CONFIRM_MS);
      return;
    }
    const id = currentId;
    resetDeleteConfirm();
    try {
      await chrome.storage.local.remove(NOTE_PREFIX + id);
    } catch (err) {
      console.error(err);
      status.textContent = 'Couldn’t delete this note';
      return;
    }
    dirty.delete(id);
    notes.delete(id);
    if (currentId === id) showLatestNote();
    else renderSelect();
  });

  // ── Changes made by a panel in another window ────────
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    let changed = false;
    for (const [key, { newValue }] of Object.entries(changes)) {
      if (!key.startsWith(NOTE_PREFIX)) continue;
      const id = key.slice(NOTE_PREFIX.length);
      // Unsaved local text wins; it will be written by the pending save
      if (newValue?.writer === PANEL_ID || dirty.has(id)) continue;
      if (newValue) notes.set(id, newValue);
      else notes.delete(id);
      changed = true;
    }
    if (!changed || currentId === null) return;
    const current = notes.get(currentId);
    if (!current) { showLatestNote(); return; }
    if (textarea.value !== current.text) textarea.value = current.text;
    renderView();
    renderSelect();
  });

  // ── Open / close ─────────────────────────────────────
  function openNotes() {
    closeManagePanel();
    panel.hidden = false;
    btnNotes.classList.add('active');
    focusView();
  }

  function closeNotes() {
    save();
    resetDeleteConfirm();
    panel.hidden = true;
    btnNotes.classList.remove('active');
  }

  btnNotes.addEventListener('click', () => {
    if (panel.hidden) openNotes();
    else closeNotes();
  });
  btnClose.addEventListener('click', closeNotes);
  btnSettings.addEventListener('click', closeNotes); // only one overlay at a time

  // Picking a site or navigating brings the website back
  sitesList.addEventListener('click', (e) => {
    if (e.target.closest('.site-item')) closeNotes();
  });
  [btnBack, btnForward, btnRefresh].forEach(btn => btn.addEventListener('click', closeNotes));
  urlInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && urlInput.value.trim()) closeNotes();
  });

  // ── Init ─────────────────────────────────────────────
  // The button stays disabled until stored notes are loaded
  (async () => {
    const stored = await chrome.storage.local.get(null);
    for (const [key, note] of Object.entries(stored)) {
      if (key.startsWith(NOTE_PREFIX)) notes.set(note.id, note);
    }
    showLatestNote();
    btnNotes.disabled = false;
  })().catch(console.error);
})();
