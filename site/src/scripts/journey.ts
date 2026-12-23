import type { World } from '../scene/world';

interface Capture {
  ready: boolean;
  show(stateId: string): void;
  still(): void;
}

interface BrowserHints extends Navigator {
  connection?: { saveData?: boolean };
  deviceMemory?: number;
}

declare global {
  interface Window {
    __scene?: Capture;
  }
}

const clamp = (value: number, low = 0, high = 1) => Math.max(low, Math.min(high, value));
const ramp = (value: number, start: number, end: number) => clamp((value - start) / (end - start));
const returnPhoto = 9;
const relief = 10;

function blockTarget(local: number, count: number): number {
  const u = local * count;
  const boundary = Math.round(u);
  if (boundary === 0) return 2;
  if (boundary === count) return 2 + count - 1 + ramp(u, count - 0.20, count);
  return 1 + boundary + ramp(u, boundary - 0.20, boundary + 0.20);
}

function mount(host: HTMLElement): void {
  const root = document.documentElement;
  const canvas = host.querySelector<HTMLCanvasElement>('canvas')!;
  const labels = host.querySelector<HTMLElement>('.j-labels')!;
  const stills = host.querySelector<HTMLElement>('.j-stills')!;
  const controls = host.querySelector<HTMLElement>('.j-controls')!;
  const range = controls.querySelector('input')!;
  const replay = controls.querySelector('button')!;
  const follow = host.querySelector<HTMLAnchorElement>('.j-actions a')!;
  const blocks = [...host.querySelectorAll<HTMLElement>('[data-block]')];
  const headings = [...host.querySelectorAll<HTMLElement>('[data-step-heading]')];
  const terms = [...host.querySelectorAll<HTMLElement>('[data-term]')];
  const intro = host.querySelector<HTMLElement>('[data-filter-intro]')!;
  const progress = host.querySelector<HTMLElement>('.j-progress')!;
  const buttons = [...progress.querySelectorAll('button')];
  const links = [...host.querySelectorAll<HTMLAnchorElement>('[data-stop]')];
  const sheet = document.getElementById('sheet');
  const acts = [...host.querySelectorAll<HTMLElement>('[data-act]')].map(el => {
    const plates = el.querySelector<HTMLElement>('.j-plates')!;
    const posters = [...plates.querySelectorAll<HTMLElement>('[data-poster]')];
    stills.append(plates);
    plates.hidden = true;
    return { el, pin: el.querySelector<HTMLElement>('.j-pin')!,
      copy: el.querySelector<HTMLElement>('.j-copy')!, plates, posters,
      top: 0, length: 1, pinHeight: 1, copyTop: 0, poster: -1 };
  });
  const query = new URLSearchParams(location.search);
  const shoot = query.has('shoot');
  const allowSoftware = shoot || query.get('gl') === 'software';
  const hints = navigator as BrowserHints;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const end = new AbortController();
  const graphics = new AbortController();
  const { signal } = end;
  let context: WebGL2RenderingContext | null = null;
  let world: World | undefined;
  let active = 0;
  let viewport = innerHeight;
  let covered = false;
  let still = false;
  let live = false;
  let scheduled = 0;
  let last = 0;
  let clock = 0;
  let value = 0;
  let speed = 0;
  let target = 0;
  let manual: number | null = null;
  let capture: number | null = null;
  let replayTime = -1;
  let pointerX = 0, pointerY = 0, x = 0, y = 0;
  let idlePassed = false;
  let started = false;
  let failed = false;
  let blockIndex = -1;
  let flatBlock: number | null = null;
  let activeMark = -1;
  let extended = false;

  function stop(): void {
    cancelAnimationFrame(scheduled);
    scheduled = 0;
    last = 0;
  }

  function setControlsHidden(hidden: boolean): void {
    if (hidden && controls.contains(document.activeElement)) follow.focus({ preventScroll: true });
    controls.hidden = hidden;
  }

  function releaseGraphics(): void {
    stop();
    graphics.abort();
    try {
      world?.dispose();
    } finally {
      world = undefined;
      const gl = context;
      context = null;
      if (gl && !gl.isContextLost()) gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
  }

  function geometry(): void {
    viewport = canvas.clientHeight || innerHeight;
    for (const act of acts) {
      const rect = act.el.getBoundingClientRect();
      act.top = scrollY + rect.top;
      act.length = rect.height;
      act.pinHeight = act.pin.offsetHeight;
      act.copyTop = act.copy.offsetTop;
      act.pin.style.top = `${Math.min(0, viewport - act.pinHeight)}px`;
    }
  }

  function phoneEdge(): number {
    return active === 0 ? viewport * 0.50 - 44 : acts[active]!.copyTop - 6;
  }

  function layout(nextExtended: boolean): void {
    if (nextExtended === extended) return;
    const oldY = scrollY;
    const index = acts.findLastIndex(a => a.top <= oldY + 1);
    const old = acts[index];
    const endY = acts.at(-1)!.top + acts.at(-1)!.length;
    const fraction = old ? clamp((oldY - old.top) / old.length) : 0;
    extended = nextExtended;
    host.toggleAttribute('data-extended', extended);
    geometry();
    if (oldY >= endY || old) {
      const final = acts.at(-1)!;
      const next = oldY >= endY ? final.top + final.length + oldY - endY
        : acts[index]!.top + fraction * acts[index]!.length;
      if (Math.abs(scrollY - next) > 1) scrollTo({ top: next, behavior: 'instant' });
    }
  }

  function invalidate(): void {
    if (!scheduled && world && !covered && !document.hidden && (!still || shoot)) {
      scheduled = requestAnimationFrame(frame);
    }
  }

  function setBlock(index: number): void {
    if (blockIndex === index) return;
    blockIndex = index;
    intro.hidden = index !== 0;
    blocks.forEach((block, k) => {
      block.hidden = k !== index;
      headings[k]!.hidden = k !== index;
      buttons[k]!.setAttribute('aria-pressed', String(k === index));
      terms[k]!.toggleAttribute('data-current', k === index);
    });
  }

  function selectPoster(index: number, local: number): void {
    const act = acts[index]!;
    const next = Math.min(local, act.posters.length - 1);
    if (next === act.poster) return;
    act.poster = next;
    act.posters.forEach((poster, k) => { poster.hidden = k !== next; });
  }

  function presentBlock(rendered: number): void {
    const k = clamp(Math.round(rendered) - 2, 0, blocks.length - 1);
    setBlock(k);
    selectPoster(2, k);
  }

  function track(): void {
    const yScroll = scrollY;
    const line = yScroll + viewport * 0.5;
    active = Math.max(0, acts.findLastIndex(a => a.top <= line));
    const act = acts[active]!;
    const progressY = clamp((yScroll - act.top) / Math.max(1, act.length - viewport));
    const local = clamp((line - act.top) / act.length, 0, 0.99999);
    const sheetTop = sheet?.getBoundingClientRect().top ?? host.getBoundingClientRect().bottom;
    root.toggleAttribute('data-glass', sheetTop > 60);
    covered = sheetTop <= 0 || host.getBoundingClientRect().top >= innerHeight;
    host.toggleAttribute('data-covered', covered);
    host.toggleAttribute('data-offscreen', sheetTop <= viewport * 0.5);
    if (active !== activeMark) {
      if (active !== 2) flatBlock = null;
      activeMark = active;
      acts.forEach((item, k) => {
        item.plates.hidden = k !== active;
        item.el.toggleAttribute('data-current-act', k === active);
      });
      links.forEach((link, k) => {
        if (k === active) link.setAttribute('aria-current', 'step');
        else link.removeAttribute('aria-current');
      });
    }
    if (extended) {
      const incoming = active === 0 ? 1 : clamp((line - act.top) / (0.15 * viewport));
      const leaving = clamp((act.top + act.length - line) / (0.15 * viewport));
      // The last 5% of the block act gathers the averages. Begin fading
      // just before that flight and finish before the pooled label appears.
      const outgoing = active === 2 ? Math.min(leaving, 1 - ramp(local, 0.935, 0.966)) : leaving;
      const pinTop = Math.max(act.top - yScroll,
        Math.min(0, act.top + act.length - yScroll - act.pinHeight));
      const adjust = act.pinHeight <= viewport + 1 ? -pinTop : 0;
      act.pin.style.setProperty('--j-opacity', Math.min(incoming, outgoing).toFixed(3));
      act.pin.style.setProperty('--j-slide', `${(adjust + 7 * (outgoing - incoming)).toFixed(2)}px`);
    }

    switch (active) {
      case 0:
        target = manual ?? ramp(progressY, 0.16, 0.95);
        selectPoster(0, extended ? Math.round(target) : 0);
        break;
      case 1:
        target = 1 + ramp(local, 0.78, 1);
        break;
      case 2:
        target = extended ? blockTarget(local, blocks.length) : 2 + (flatBlock ?? Math.floor(local * blocks.length));
        if (!extended) presentBlock(target);
        break;
      case 3:
        target = 6 + ramp(local, 0.38, 0.62);
        selectPoster(3, Math.round(target) - 6);
        break;
      case 4:
        target = 7 + ramp(local, 0, 0.18) + ramp(local, 0.80, 1);
        break;
      default:
        target = returnPhoto + ramp(local, 0.32, 0.68);
        selectPoster(active, Math.round(target) - returnPhoto);
    }
    if (covered || document.hidden) stop();
    else {
      invalidate();
      void boot();
    }
  }

  function fallback(): void {
    if (failed || signal.aborted) return;
    failed = true;
    live = false;
    setControlsHidden(true);
    host.removeAttribute('data-live');
    host.removeAttribute('data-capture');
    if (window.__scene) window.__scene.ready = false;
    releaseGraphics();
    layout(false);
    track();
  }

  function frame(now: number): void {
    scheduled = 0;
    if (!world || covered || document.hidden || (still && !shoot)) return;
    const dt = last ? Math.min(0.06, (now - last) / 1000) : 1 / 60;
    last = now;
    if (replayTime >= 0 && active === 0) {
      replayTime += dt;
      target = manual = clamp(replayTime / 3.6);
      if (manual >= 1) replayTime = -1;
    }
    if (capture !== null || still) {
      value = capture ?? Math.round(target);
      speed = x = y = 0;
    } else {
      const difference = value - target;
      const slope = speed + 12 * difference;
      const decay = Math.exp(-12 * dt);
      value = clamp(target + (difference + slope * dt) * decay, 0, relief);
      speed = (speed - 12 * slope * dt) * decay;
      if (Math.abs(value - target) + Math.abs(speed) < 0.0001) {
        value = target;
        speed = 0;
      }
      clock += dt;
      const followPointer = 1 - Math.exp(-3.5 * dt);
      x += (pointerX - x) * followPointer;
      y += (pointerY - y) * followPointer;
    }
    try {
      if (active === 2) presentBlock(value);
      world.draw(value, capture === null && !still ? clock : 0, x, y, capture === null ? phoneEdge() : undefined);
      if (!live) {
        live = true;
        host.setAttribute('data-live', '');
        setControlsHidden(still);
        if (window.__scene) window.__scene.ready = true;
      }
      if (active === 0) {
        const percent = Math.round(clamp(manual ?? value) * 100);
        if (range.valueAsNumber !== percent) range.valueAsNumber = percent;
      }
    } catch {
      fallback();
      return;
    }
    if (capture === null && !still) invalidate();
  }

  async function boot(): Promise<void> {
    if (!idlePassed || failed || started || covered || document.hidden || (still && !shoot)) return;
    started = true;
    try {
      if (query.get('gl') === 'off' || hints.connection?.saveData) return fallback();
      const gl = context = canvas.getContext('webgl2', {
        alpha: false, antialias: false, stencil: false, depth: true,
        failIfMajorPerformanceCaveat: !allowSoftware, powerPreference: 'default',
      });
      if (!gl) return fallback();
      const info = gl.getExtension('WEBGL_debug_renderer_info');
      const gpu = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
      const software = /swiftshader|llvmpipe|softpipe|software rasterizer|basic render driver/i.test(gpu);
      if (software && !allowSoftware) return fallback();
      const low = software || (hints.deviceMemory ?? 8) <= 4 || (navigator.hardwareConcurrency || 4) <= 4;
      const cap = low ? 1 : matchMedia('(pointer:coarse)').matches || /Intel|Mali/i.test(gpu) ? 1.4 : 1.8;
      const { createWorld } = await import('../scene/world');
      graphics.signal.throwIfAborted();
      const next = await createWorld(canvas, gl, labels, cap, graphics.signal);
      if (graphics.signal.aborted) {
        next.dispose();
        return;
      }
      world = next;
      layout(!still);
      track();
      value = target;
      invalidate();
    } catch {
      fallback();
    }
  }

  function motion(): void {
    still = root.hasAttribute('data-still') || reduce.matches;
    stop();
    replayTime = -1;
    manual = null;
    host.toggleAttribute('data-paused', still);
    setControlsHidden(!live || still);
    layout(!!world && !still);
    track();
  }

  if (shoot) {
    window.__scene = {
      ready: false,
      show(id) {
        if (!world || !live) throw new Error('The scene is not ready');
        const index = world.indexOf(id);
        if (index < 0) throw new RangeError(`Unknown scene state ${id}`);
        capture = index;
        stop();
        host.setAttribute('data-capture', '');
        world.resize();
        world.draw(index, 0, 0, 0);
      },
      still() {
        if (!world || !live) throw new Error('The scene is not ready');
        capture ??= Math.round(value);
        stop();
        world.draw(capture, 0, 0, 0);
      },
    };
  }

  buttons.forEach((button, k) => button.addEventListener('click', () => {
    if (extended) {
      const act = acts[2]!;
      scrollTo({ top: act.top + act.length * ((k + 0.46) / blocks.length) - viewport * 0.5, behavior: 'instant' });
    } else flatBlock = k;
    track();
  }, { signal }));
  range.addEventListener('input', () => {
    replayTime = -1;
    manual = target = range.valueAsNumber / 100;
    invalidate();
  }, { signal });
  replay.addEventListener('click', () => {
    if (still) return;
    replayTime = manual = target = value = speed = 0;
    range.valueAsNumber = 0;
    invalidate();
  }, { signal });
  host.addEventListener('focusin', event => {
    if (!extended || !(event.target instanceof HTMLElement)) return;
    const section = event.target.closest<HTMLElement>('[data-act]');
    if (section && section !== acts[active]!.el) {
      section.scrollIntoView({ block: 'start', behavior: 'instant' });
      track();
    }
  }, { signal });
  addEventListener('scroll', () => {
    replayTime = -1;
    manual = null;
    track();
  }, { passive: true, signal });
  addEventListener('pointermove', event => {
    if (!live || still || covered || capture !== null || event.pointerType === 'touch') return;
    pointerX = clamp(2 * event.clientX / innerWidth - 1, -1, 1);
    pointerY = clamp(1 - 2 * event.clientY / viewport, -1, 1);
  }, { passive: true, signal });
  document.addEventListener('visibilitychange', track, { signal });
  document.addEventListener('site:still', motion, { signal });
  reduce.addEventListener('change', motion, { signal });
  canvas.addEventListener('webglcontextlost', fallback, { signal });

  const resize = () => {
    geometry();
    world?.resize();
    track();
  };
  function watchDensity(): void {
    const density = matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
    density.addEventListener('change', () => {
      resize();
      watchDensity();
    }, { once: true, signal });
  }
  watchDensity();
  const observer = new ResizeObserver(resize);
  observer.observe(host);
  observer.observe(canvas);
  for (const act of acts) {
    observer.observe(act.pin);
    observer.observe(act.copy);
  }
  addEventListener('resize', resize, { signal });
  addEventListener('pageshow', resize, { signal });
  addEventListener('pagehide', event => {
    stop();
    if (!event.persisted) {
      end.abort();
      observer.disconnect();
      releaseGraphics();
    }
  }, { signal });

  host.setAttribute('data-script', '');
  progress.hidden = false;
  setBlock(0);
  geometry();
  motion();

  const idle = () => requestAnimationFrame(() => requestAnimationFrame(() => {
    const begin = () => {
      if (signal.aborted) return;
      idlePassed = true;
      void boot();
    };
    if (typeof requestIdleCallback === 'function') requestIdleCallback(begin, { timeout: 2400 });
    else window.setTimeout(begin, 400);
  }));
  if (document.readyState === 'complete') idle();
  else addEventListener('load', idle, { once: true, signal });
}

const journey = document.getElementById('journey');
if (journey) mount(journey);
