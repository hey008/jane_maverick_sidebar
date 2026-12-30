'use strict';

// ── Note colours and text effect ───────────────────────
// Settings shown in Manage Sites, applied to both note editors and the sample.
//
//   notesStyle = { effect: 'none' | 'shadow' | 'stroke', text, background }
//
// text and background are '#rrggbb', or null to follow the light/dark theme.
//
(() => {
  const section = document.getElementById('notes-style');
  const effect  = document.getElementById('notes-style-effect');
  const targets = document.querySelectorAll('.notes-text, .notes-rich, .notes-sample');
  const pickers = ['text', 'background'].map(key => ({
    key,
    input: document.getElementById(`notes-style-${key}`),
    auto:  section.querySelector(`[data-auto="${key}"]`)
  }));
  const darkTheme = matchMedia('(prefers-color-scheme: dark)');

  let style = { effect: 'none', text: null, background: null };

  // Black or white, whichever contrasts more with a #rrggbb colour
  function opposite(hex) {
    const [r, g, b] = [1, 3, 5].map(i => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.179 ? '#000000' : '#ffffff';
  }

  function render() {
    const theme = getComputedStyle(document.documentElement);
    const background = style.background ?? theme.getPropertyValue('--bg').trim();
    // Automatic text has to stay readable on a chosen background
    const text = style.text ?? (style.background ? opposite(style.background) : theme.getPropertyValue('--text').trim());
    const custom = Boolean(style.text || style.background);

    targets.forEach(el => {
      el.dataset.effect = style.effect;
      el.classList.toggle('notes-custom', custom);
      el.style.setProperty('--note-effect', opposite(text));
      for (const [name, value] of [['--text', text], ['--bg', background]]) {
        if (custom) el.style.setProperty(name, value);
        else el.style.removeProperty(name);
      }
    });
    effect.value = style.effect;
    const shown = { text, background };
    pickers.forEach(({ key, input, auto }) => {
      input.value = shown[key];
      auto.setAttribute('aria-pressed', String(!style[key]));
    });
  }

  function update(change, save = true) {
    style = { ...style, ...change };
    render();
    if (save) chrome.storage.local.set({ notesStyle: style }).catch(console.error);
  }

  effect.addEventListener('change', () => update({ effect: effect.value }));
  pickers.forEach(({ key, input, auto }) => {
    input.addEventListener('input', () => update({ [key]: input.value }, false)); // live while picking
    input.addEventListener('change', () => update({ [key]: input.value }));
    auto.addEventListener('click', () => update({ [key]: null }));
  });

  darkTheme.addEventListener('change', render);
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes.notesStyle?.newValue) return;
    style = { ...style, ...changes.notesStyle.newValue };
    render();
  });

  render();
  chrome.storage.local.get({ notesStyle: {} })
    .then(({ notesStyle }) => { style = { ...style, ...notesStyle }; render(); })
    .catch(console.error);
})();
