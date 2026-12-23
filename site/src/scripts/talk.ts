function enhanceTalk(root: HTMLElement) {
  function get<T extends HTMLElement>(selector: string): T {
    const node = root.querySelector<T>(selector);
    if (!node) throw Error(`Missing presentation element ${selector}`);
    return node;
  }
  const slides = Array.from(root.querySelectorAll<HTMLElement>("[data-slide]"));
  const frames = slides.map(s => s.querySelector<HTMLElement>(".talk-frame")!);
  const headings = slides.map(s => s.querySelector<HTMLElement>("[data-heading]")!);
  const ticks = Array.from(root.querySelectorAll<HTMLAnchorElement>("[data-tick]"));
  const previews = Array.from(root.querySelectorAll<HTMLAnchorElement>("[data-jump]"));
  const previous = get<HTMLButtonElement>('[data-action="prev"]');
  const next = get<HTMLButtonElement>('[data-action="next"]');
  const fullButtons = Array.from(root.querySelectorAll<HTMLButtonElement>('[data-action="full"],[data-command="full"]'));
  const dialog = get<HTMLDialogElement>("#talk-panel");
  const status = get("[data-live]");
  const stage = get(".talk-stack");
  const panels = Array.from(dialog.querySelectorAll<HTMLElement>("[data-panel]"));
  const interactive = "a,button,input,select,textarea,summary,[contenteditable=true],[role=slider]";
  let index = -1;
  let prepared = false;

  function fromHash() {
    const match = slides.findIndex((s,i) => [s.id,frames[i]!.id,headings[i]!.id].some(id => location.hash === `#${id}`));
    return Math.max(0,match);
  }
  function display(i: number, focus: boolean) {
    if (i < 0 || i >= slides.length) return;
    if (dialog.open) dialog.close();
    index = i;
    slides.forEach((s,n) => { s.hidden = i !== n; });
    for (const links of [ticks,previews]) {
      links.forEach((link,n) => {
        if (i === n) link.setAttribute("aria-current","step");
        else link.removeAttribute("aria-current");
      });
    }
    previous.disabled = i === 0;
    next.disabled = i === slides.length-1;
    get("[data-position]").textContent = `${i+1} of ${slides.length}`;
    status.textContent = `Slide ${i+1} of ${slides.length}. ${headings[i]!.textContent}`;
    stage.scrollTop = 0;
    if (focus) headings[i]!.focus({preventScroll:true});
  }
  function go(i: number) {
    if (i < 0 || i >= slides.length) return;
    if (index !== i) history.pushState(null,"",`#${slides[i]!.id}`);
    display(i,true);
  }
  function prepareOverview() {
    if (prepared) return;
    previews.forEach((link,i) => {
      const copy = frames[i]!.cloneNode(true) as HTMLElement;
      copy.removeAttribute("id");
      copy.inert = true;
      copy.setAttribute("aria-hidden","true");
      copy.querySelectorAll("[id]").forEach(node => node.removeAttribute("id"));
      copy.querySelectorAll("a").forEach(a => {
        const text = document.createElement("span");
        text.textContent = a.textContent;
        a.replaceWith(text);
      });
      link.querySelector(".miniature")!.append(copy);
    });
    prepared = true;
  }
  function openPanel(name: string) {
    if (name === "overview") prepareOverview();
    if (name === "notes") get('[data-panel="notes"]').replaceChildren(slides[index]!.querySelector("[data-note]")!.cloneNode(true));
    panels.forEach(p => { p.hidden = p.dataset.panel !== name; });
    const titles: Record<string,string> = {
      notes: `Slide ${index+1} · ${headings[index]!.textContent}`, overview: "Slide overview",
      help: "Keyboard shortcuts", more: "Presentation controls",
    };
    get("#talk-panel-title").textContent = titles[name] ?? "Presentation controls";
    if (!dialog.open) dialog.showModal();
    if (name === "overview") previews[index]?.focus();
    else get("[data-close]").focus();
  }
  async function fullscreen() {
    if (!document.fullscreenEnabled || !root.requestFullscreen) return;
    if (dialog.open) dialog.close();
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await root.requestFullscreen();
    } catch { status.textContent = "Full screen is unavailable in this window."; }
  }
  fullButtons.forEach(b => { b.disabled = !document.fullscreenEnabled || !root.requestFullscreen; });
  document.addEventListener("fullscreenchange",() => {
    const active = document.fullscreenElement === root;
    fullButtons.forEach(b => {
      b.setAttribute("aria-pressed",String(active));
      b.textContent = active ? "Exit full screen" : "Full screen";
    });
  });
  root.addEventListener("click",event => {
    if (!(event.target instanceof Element)) return;
    if (event.target.closest("[data-close]")) { dialog.close(); return; }
    const link = event.target.closest<HTMLAnchorElement>("[data-tick],[data-jump]");
    if (link && !(event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)) {
      event.preventDefault();
      go(Number(link.dataset.tick ?? link.dataset.jump));
      return;
    }
    const button = event.target.closest<HTMLElement>("[data-action],[data-command]");
    const action = button?.dataset.action ?? button?.dataset.command;
    if (action === "prev") go(index-1);
    else if (action === "next") go(index+1);
    else if (action === "full") void fullscreen();
    else if (action) openPanel(action);
  });
  document.addEventListener("keydown",event => {
    if (dialog.open || event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
    const target = event.target;
    if (!(target instanceof Element)) return;
    if (target.closest("input,select,textarea,[contenteditable]:not([contenteditable=false]),[role=slider],dialog[open]")) return;
    const key = event.key.toLowerCase();
    if (["o","n","f","?"].includes(key) && (!root.contains(target) || target.closest(interactive))) return;
    if (key === " " && target.closest(interactive)) return;
    switch (key) {
      case "arrowright": case "arrowdown": case "pagedown": go(index+1); break;
      case "arrowleft": case "arrowup": case "pageup": go(index-1); break;
      case " ": go(index+(event.shiftKey ? -1 : 1)); break;
      case "home": go(0); break;
      case "end": go(slides.length-1); break;
      case "f": if (!event.repeat) void fullscreen(); break;
      case "o": openPanel("overview"); break;
      case "n": openPanel("notes"); break;
      case "?": openPanel("help"); break;
      default: return;
    }
    event.preventDefault();
  });
  let origin: Touch | undefined;
  stage.addEventListener("touchstart",e => {
    origin = e.touches.length === 1 && !(e.target as Element).closest(interactive) ? e.touches[0] : undefined;
  },{passive:true});
  stage.addEventListener("touchcancel",() => { origin = undefined; });
  stage.addEventListener("touchend",e => {
    const start = origin;
    origin = undefined;
    const end = e.changedTouches[0];
    if (!start || !end || e.touches.length || end.identifier !== start.identifier) return;
    const dx = end.clientX-start.clientX;
    if (Math.abs(dx)>50 && Math.abs(dx)>1.6*Math.abs(end.clientY-start.clientY)) go(index+(dx<0 ? 1 : -1));
  },{passive:true});
  const sync = () => { if (fromHash() !== index) display(fromHash(),true); };
  window.addEventListener("popstate",sync);
  window.addEventListener("hashchange",sync);
  root.classList.add("talk-ready");
  get("[data-js-controls]").hidden = false;
  display(fromHash(),Boolean(location.hash));
}

function enhancePaper(article: HTMLElement) {
  const contents = Array.from(article.querySelectorAll<HTMLAnchorElement>("#contents a"));
  const sections = contents.map(a => document.getElementById(a.hash.slice(1))!);
  let pending = false;
  function update() {
    pending = false;
    const top = (document.querySelector(".site-header")?.getBoundingClientRect().bottom ?? 60)+32;
    let current = -1;
    sections.forEach((s,i) => { if (s.getBoundingClientRect().top <= top) current = i; });
    if (innerHeight+scrollY >= document.documentElement.scrollHeight-2) current = contents.length-1;
    contents.forEach((a,i) => {
      if (current === i) a.setAttribute("aria-current","location");
      else a.removeAttribute("aria-current");
    });
  }
  const schedule = () => { if (!pending) { pending = true; requestAnimationFrame(update); } };
  window.addEventListener("scroll",schedule,{passive:true});
  window.addEventListener("resize",schedule);
  window.addEventListener("load",schedule);
  update();
  const copy = article.querySelector<HTMLButtonElement>("[data-copy]")!;
  const feedback = article.querySelector<HTMLElement>("[data-copy-status]")!;
  const citation = article.querySelector<HTMLElement>("#citation-text")!;
  copy.hidden = false;
  copy.addEventListener("click",async () => {
    try {
      await navigator.clipboard.writeText(citation.textContent ?? "");
      feedback.textContent = "Citation copied.";
    } catch {
      const range = document.createRange();
      range.selectNodeContents(citation);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
      feedback.textContent = "Citation selected. Use the copy command on your device.";
    }
  });
}
const talk = document.querySelector<HTMLElement>("[data-talk]");
if (talk) enhanceTalk(talk);
const paper = document.querySelector<HTMLElement>(".paper-reader");
if (paper) enhancePaper(paper);
