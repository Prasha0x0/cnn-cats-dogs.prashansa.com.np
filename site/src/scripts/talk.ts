function enhanceTalk(root: HTMLElement) {
  function get<T extends HTMLElement>(selector: string): T {
    const element = root.querySelector<T>(selector);
    if (!element) throw new Error(`Missing presentation element ${selector}`);
    return element;
  }

  const frames = Array.from(root.querySelectorAll<HTMLElement>("[data-slide]"));
  const headings = frames.map(frame => frame.querySelector<HTMLElement>("[data-heading]")!);
  const hashes = frames.map(frame => `#s-${frame.dataset.slide}`);
  const progress = get<HTMLProgressElement>("progress");
  const position = get("[data-position]");
  const live = get("[data-live]");
  const controls = get("[data-js-controls]");
  const prev = get<HTMLButtonElement>('[data-action="prev"]');
  const next = get<HTMLButtonElement>('[data-action="next"]');
  const full = get<HTMLButtonElement>('[data-action="full"]');
  const dialog = get<HTMLDialogElement>("#talk-panel");
  const dialogTitle = get("#talk-panel-title");
  const notes = get('[data-panel="notes"]');
  const panels = Array.from(dialog.querySelectorAll<HTMLElement>("[data-panel]"));
  const jumps = Array.from(dialog.querySelectorAll<HTMLAnchorElement>("[data-jump]"));
  const stage = get(".talk-stack");
  let index = -1;
  let invoker: HTMLElement | null = null;

  function hashIndex() {
    const canonical = hashes.indexOf(location.hash);
    if (canonical >= 0) return canonical;
    const alias = frames.findIndex(frame => `#${frame.id}` === location.hash);
    return alias < 0 ? 0 : alias;
  }

  function display(i: number, focus: boolean) {
    if (dialog.open) dialog.close();
    index = i;
    frames.forEach((frame, n) => { frame.hidden = n !== i; });
    const number = `Slide ${i + 1} of ${frames.length}`;
    position.textContent = number;
    progress.value = i + 1;
    progress.textContent = number;
    prev.disabled = i === 0;
    next.disabled = i === frames.length - 1;
    jumps.forEach((link, n) => {
      if (n === i) link.setAttribute("aria-current", "step");
      else link.removeAttribute("aria-current");
    });
    live.textContent = `${number}: ${headings[i]!.textContent?.trim()}`;
    if (focus) {
      headings[i]!.focus({ preventScroll: true });
      root.scrollIntoView({ block: "nearest", behavior: "instant" });
      if (root.getBoundingClientRect().top < 0 && root.offsetHeight > innerHeight) {
        root.scrollIntoView({ block: "start", behavior: "instant" });
      }
    }
  }

  function go(i: number) {
    if (i < 0 || i >= frames.length) return;
    if (i !== index) history.pushState(null, "", hashes[i]);
    display(i, true);
  }

  function sync(focus: boolean) {
    const i = hashIndex();
    if (location.hash && location.hash !== hashes[i]) history.replaceState(history.state, "", hashes[i]);
    if (index !== i) display(i, focus);
  }

  function openPanel(name: string, trigger: HTMLElement) {
    invoker = trigger;
    panels.forEach(panel => { panel.hidden = panel.dataset.panel !== name; });
    if (name === "notes") {
      dialogTitle.textContent = `Notes for slide ${index + 1}: ${headings[index]!.textContent}`;
      const original = frames[index]!.querySelector<HTMLElement>("[data-note]")!;
      notes.replaceChildren(original.cloneNode(true));
    } else {
      dialogTitle.textContent = name === "overview" ? "Slide overview" : "Keyboard shortcuts";
    }
    dialog.showModal();
    if (name === "overview") jumps[index]?.focus();
    else get("[data-close]").focus();
  }

  function dismiss() {
    dialog.close();
    if (invoker?.isConnected) invoker.focus({ preventScroll: true });
    invoker = null;
  }

  async function toggleFull() {
    if (full.disabled) return;
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await root.requestFullscreen();
    } catch {
      live.textContent = "Full screen is unavailable in this window.";
    }
  }

  full.disabled = !document.fullscreenEnabled || typeof root.requestFullscreen !== "function";
  document.addEventListener("fullscreenchange", () => {
    const active = document.fullscreenElement === root;
    full.setAttribute("aria-pressed", String(active));
    full.textContent = active ? "Exit full screen" : "Full screen";
  });

  controls.addEventListener("click", event => {
    const button = (event.target as Element).closest<HTMLButtonElement>("button[data-action]");
    if (!button) return;
    const action = button.dataset.action!;
    if (action === "prev") go(index - 1);
    else if (action === "next") go(index + 1);
    else if (action === "full") void toggleFull();
    else if (action === "print") window.print();
    else openPanel(action, button);
  });

  get("[data-close]").addEventListener("click", dismiss);
  dialog.addEventListener("cancel", event => {
    event.preventDefault();
    dismiss();
  });
  dialog.addEventListener("click", event => {
    const link = (event.target as Element).closest<HTMLAnchorElement>("[data-jump]");
    if (!link || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    dialog.close();
    go(Number(link.dataset.jump));
  });

  const interactive = "input, select, textarea, button, a[href], summary, [contenteditable]:not([contenteditable=false]), [role=button], [role=slider]";
  document.addEventListener("keydown", event => {
    if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.altKey || event.metaKey || dialog.open) return;
    const target = event.target;
    if (!(target instanceof Element) || (!root.contains(target) && target !== document.body)) return;
    if (target.closest(interactive)) return;
    if (event.shiftKey && event.key !== " " && event.key !== "?") return;
    const key = event.key.toLowerCase();
    const trigger = target instanceof HTMLElement && root.contains(target) ? target : headings[index]!;
    switch (key) {
      case "arrowleft": case "arrowup": case "pageup": go(index - 1); break;
      case "arrowright": case "arrowdown": case "pagedown": go(index + 1); break;
      case " ": go(index + (event.shiftKey ? -1 : 1)); break;
      case "home": go(0); break;
      case "end": go(frames.length - 1); break;
      case "f": if (!event.repeat) void toggleFull(); break;
      case "n": if (!event.repeat) openPanel("notes", trigger); break;
      case "o": if (!event.repeat) openPanel("overview", trigger); break;
      case "?": if (!event.repeat) openPanel("help", trigger); break;
      default: return;
    }
    event.preventDefault();
  });

  let start: { x: number; y: number; id: number } | undefined;
  stage.addEventListener("touchstart", event => {
    const touch = event.touches[0];
    start = undefined;
    if (event.touches.length !== 1 || !touch || (event.target as Element).closest(interactive)) return;
    start = { x: touch.clientX, y: touch.clientY, id: touch.identifier };
  }, { passive: true });
  stage.addEventListener("touchmove", event => {
    if (event.touches.length !== 1) start = undefined;
  }, { passive: true });
  stage.addEventListener("touchcancel", () => { start = undefined; }, { passive: true });
  stage.addEventListener("touchend", event => {
    const origin = start;
    start = undefined;
    const end = event.changedTouches[0];
    if (!origin || event.touches.length || !end || end.identifier !== origin.id) return;
    const dx = end.clientX - origin.x;
    const dy = end.clientY - origin.y;
    if (Math.abs(dx) > 50 && Math.abs(dx) > 1.5 * Math.abs(dy)) go(index + (dx < 0 ? 1 : -1));
  }, { passive: true });

  window.addEventListener("popstate", () => sync(true));
  window.addEventListener("hashchange", () => sync(true));
  const deepLink = Boolean(location.hash);
  sync(deepLink);
  controls.hidden = false;
  root.classList.add("talk-ready");
}

const root = document.querySelector<HTMLElement>("[data-talk]");
if (root) enhanceTalk(root);
