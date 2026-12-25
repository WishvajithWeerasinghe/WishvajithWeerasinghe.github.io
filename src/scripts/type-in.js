(async () => {
  const targets = [...document.querySelectorAll("[data-type]")];
  if (!targets.length || matchMedia("(prefers-reduced-motion: reduce)").matches) return;

  const style = document.createElement("style");
  style.textContent = `
    .tc{position:relative}
    .tc.off{visibility:hidden}
    .tc[data-g]::after{content:attr(data-g);visibility:visible;position:absolute;left:0;top:0;
      color:#171914;-webkit-text-fill-color:#171914;-webkit-text-stroke:0}`;
  document.head.append(style);

  const chars = targets.map(el => {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    return nodes.flatMap(node => {
      const frag = document.createDocumentFragment();
      const spans = [];
      for (const c of node.textContent) {
        if (/\s/.test(c)) { frag.append(c); continue; }
        const s = document.createElement("span");
        s.className = "tc off";
        s.textContent = c;
        spans.push(s);
        frag.append(s);
      }
      node.replaceWith(frag);
      return spans;
    });
  });

  const wait = ms => new Promise(r => setTimeout(r, ms));
  const glyphs = "XZVWQJKY";
  await document.fonts.ready;
  for (const group of chars) {
    const speed = group.length > 12 ? 35 : 70;
    for (const s of group) {
      s.dataset.g = glyphs[Math.floor(Math.random() * glyphs.length)];
      await wait(speed);
      delete s.dataset.g;
      s.classList.remove("off");
      await wait(speed);
    }
  }
})();
