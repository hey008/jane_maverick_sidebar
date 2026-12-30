// Evaluated inside the panel page by run.mjs
(() => {
  const failures = [];
  const dom = text => { const d = document.createElement('div'); d.append(renderMarkdown(text)); return d; };

  // These must come back exactly as written
  const stable = [
    '# Hi', '# C \\#', 'a\nb', '**b** _i_ **_x_** ~~s~~ `c*d*`', 'snake_case 2 * 3', '<img src=x onerror=alert(1)>',
    '[x](foo.html) and [x]', '![pic](https://x.com/p.png)', '[a](https://x.com/w_(b))', 'see https://x.com/a_b.',
    '- a\n  - b\n    - c\n- d', '1. a\n   - b\n2. c', '3. a\n4. b', '- [x] a\n- [ ] b\n  - [ ] c', '> q\n>\n> - z',
    '```js\n  if (a) {\n\n  }\n```', '````\n```\n````', '---', '| a | b |\n| --- | --: |\n| 1 | x\\|y |',
    '**ภูเก็ต** _ทะเล_', 'a\\*b\\*', '\\# no', '1\\. no', '\\- no', 'foo**bar**baz', '- a\n\n  para\n- b'
  ];
  for (const text of stable) {
    const got = toMarkdown(dom(text));
    if (got !== text) failures.push({ text, got });
  }

  const fromHtml = [
    ['<b>foo </b>bar', '**foo** bar'], ['<b>a</b><i>b</i>', '**a**_b_'], ['<b>a<b>b</b></b>', '**ab**'],
    ['<p># x</p><p>1. y<br>- z</p>', '\\# x\n\n1\\. y\n\\- z'], ['<ul><li>a</li><ul><li>b</li></ul></ul>', '- a\n  - b'],
    ['<b style="font-weight:normal"><p>g</p><p><b>d</b></p></b>', 'g\n\n**d**'], ['<script>x</script><div>a</div>', 'a'],
    ['<a href="javascript:alert(1)">x</a>', 'x']
  ];
  for (const [html, want] of fromHtml) {
    const got = toMarkdown(new DOMParser().parseFromString(html, 'text/html').body);
    if (got !== want) failures.push({ html, got, want });
  }

  const unsafe = dom('[x](javascript:alert(1)) <script>1</script> ![p](https://x.com/p.png)');
  if (unsafe.querySelector('script, img, [href^="javascript"]')) failures.push({ unsafe: unsafe.innerHTML });

  let seed = 7;
  const random = n => {
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) % n;
  };
  const bits = ['a', 'foo ', ' ', '*', '**', '_', '`', '~~', '[', '](https://x.co)', ']', '\\', '# ', '- ', '1. ', '> ', '\n', '\n\n', '  ', '|', '---', '```', 'https://x.co/a_b', 'ทะเล', '!', '[ ] '];
  const letters = d => d.textContent.replace(/\s+/g, '');
  const total = 4000;
  let changed = 0;
  for (let i = 0; i < total; i++) {
    const before = dom(Array.from({ length: 1 + random(12) }, () => bits[random(bits.length)]).join(''));
    if (letters(before) !== letters(dom(toMarkdown(before)))) changed++;
  }
  return { failures, total, changed };
})()
