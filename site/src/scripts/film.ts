import type { FilmData, FilmQuality, FilmStage } from '../scene/film-data';
import type { FilmFrame } from '../scene/film-timeline';

declare global {
  interface Window {
    __film?: { seek(seconds: number): Promise<void> };
  }
}

function saved(key: string) {
  try { return localStorage.getItem(key); } catch { return null; }
}

function mount(root: HTMLElement) {
  const get = <T extends HTMLElement>(selector: string) => root.querySelector<T>(selector)!;
  const art = get<HTMLElement>('.film-art');
  const slot = get<HTMLElement>('.film-scene');
  const panels = Array.from(root.querySelectorAll<HTMLElement>('.film-cue'));
  const heights = new Float32Array(panels.length);
  const levels = new Float32Array(panels.length).fill(-1);
  const button = get<HTMLButtonElement>('[data-film-toggle]');
  const action = get<HTMLElement>('[data-film-action]');
  const transport = get<HTMLElement>('.film-transport');
  const range = get<HTMLInputElement>('[data-film-range]');
  const label = get<HTMLElement>('[data-film-label]');
  const maps = get<HTMLElement>('[data-film-maps]');
  const pooling = get<HTMLElement>('[data-film-pooling]');
  const scratch = get<HTMLElement>('[data-film-count="scratch"]');
  const resnet = get<HTMLElement>('[data-film-count="resnet"]');
  const errorText = get<HTMLElement>('[data-film-error]');
  const phone = matchMedia('(max-width: 719px) and (min-height: 521px)');
  const mode = new URLSearchParams(location.search).get('film');
  const capture = mode !== null && mode.trim() !== '' && Number.isFinite(Number(mode));
  const duration = Number(range.max);
  const wrap = (v: number) => ((v % duration) + duration) % duration;
  let time = capture ? wrap(Number(mode)) : 0;
  let ownPause = saved('cats-dogs-film') === 'paused';
  let held = capture;
  let globalPause = saved('cats-dogs-still') === '1';
  let lite = mode === 'lite';
  let loaded = false, left = false, failed = false;
  let visible = false, journeyOwns = false;
  let gate = Boolean((navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData);
  const darkScheme = matchMedia('(prefers-color-scheme: dark)');
  // The header's theme choice comes first, then the system.
  const isNight = () => {
    const theme = document.documentElement.dataset.theme;
    return theme ? theme === 'dark' : darkScheme.matches;
  };
  const quality: FilmQuality = { density: Math.min(1.4, devicePixelRatio || 1), half: false };
  let stage: FilmStage | undefined, canvas: HTMLCanvasElement | undefined;
  let data: FilmData | undefined, timeline: typeof import('../scene/film-timeline') | undefined;
  let pending: Promise<void> | undefined, generation = 0;
  let raf = 0, previous = 0, releaseTimer = 0, lastTick = -1;
  let copyHeight = '', maxHeight = '';

  function words(el: HTMLElement, value: string) {
    if (el.textContent !== value) el.textContent = value;
  }
  const wantsPlay = () => !ownPause && !held && !globalPause;
  const canRun = () => loaded && !gate && !left && !failed && !document.hidden && visible && !journeyOwns;

  function controls() {
    root.dataset.state = wantsPlay() && canRun() && stage ? 'playing'
      : wantsPlay() && (!stage || gate || !loaded) && !failed ? 'waiting' : 'paused';
    const next = gate || !wantsPlay() ? 'Play' : 'Pause';
    words(action, next);
    button.dataset.action = next.toLowerCase();
    button.setAttribute('aria-label', `${next} film`);
    button.hidden = false;
    transport.hidden = false;
  }
  function layout(current: number, other: number, opacity: number) {
    const height = `${Math.ceil(heights[other]! * (1 - opacity) + heights[current]! * opacity)}px`;
    if (height !== copyHeight) {
      art.style.setProperty('--copy-height', height);
      copyHeight = height;
    }
  }
  function measure() {
    let max = 0;
    for (let i = 0; i < panels.length; i++) {
      heights[i] = panels[i]!.offsetHeight;
      max = Math.max(max, heights[i]!);
    }
    const maximum = `${max}px`;
    if (maximum !== maxHeight) {
      art.style.setProperty('--max-copy', maximum);
      maxHeight = maximum;
    }
    const frame = timeline?.filmAt(time, phone.matches);
    layout(frame?.cue ?? 0, frame?.otherCue ?? 0, frame?.opacity ?? 1);
  }
  const captions = new ResizeObserver(measure);
  for (const panel of panels) captions.observe(panel);

  function showFrame(frame: FilmFrame) {
    for (let i = 0; i < panels.length; i++) {
      const value = i === frame.cue ? Math.max(0, 2 * frame.opacity - 1) : i === frame.otherCue ? Math.max(0, 1 - 2 * frame.opacity) : 0;
      const level = Math.round(value * 1000);
      if (levels[i] === level) continue;
      levels[i] = level;
      const style = panels[i]!.style;
      style.opacity = String(level / 1000);
      style.visibility = level ? 'visible' : 'hidden';
      style.pointerEvents = level >= 500 ? 'auto' : 'none';
    }
    layout(frame.cue, frame.otherCue, frame.opacity);
    if (frame.cue === 3 || frame.otherCue === 3) {
      words(maps, frame.maps ? `${frame.maps} maps · ` : '');
    }
    if (frame.cue === 4 || frame.otherCue === 4) {
      words(pooling, frame.label === 'two scores' ? 'Two possible answers' : 'One average per map');
    }
    if (frame.cue === 5 || frame.otherCue === 5) {
      words(scratch, String(frame.scratch));
      words(resnet, String(frame.resnet));
    }
    words(label, frame.label);
    const tick = Math.round(frame.time * 100);
    if (tick !== lastTick) {
      lastTick = tick;
      range.value = String(frame.time);
      transport.style.setProperty('--played', `${frame.progress * 100}%`);
      range.setAttribute('aria-valuetext', `${frame.time.toFixed(1)} seconds, ${frame.label}`);
    }
  }
  function draw(force = false) {
    if (!stage || !timeline) return;
    const frame = timeline.filmAt(time, phone.matches);
    stage.draw(frame, force);
    showFrame(frame);
  }
  function stopClock() {
    cancelAnimationFrame(raf); raf = 0; previous = 0;
  }
  function animate(now: number) {
    raf = 0;
    if (!stage || !canRun() || !wantsPlay()) { previous = 0; return; }
    if (previous) time = wrap(time + Math.min(100, now - previous) / 1000);
    previous = now;
    draw();
    raf = requestAnimationFrame(animate);
  }
  function release() {
    generation++;
    stopClock();
    stage?.dispose();
    stage = undefined;
    canvas?.remove();
    canvas = undefined;
    delete art.dataset.live;
    controls();
  }
  function fallback() {
    if (lite) return;
    lite = true;
    generation++;
    stopClock();
    queueMicrotask(sync);
  }

  async function build(ticket: number) {
    const [api, clock] = await Promise.all([import('../scene/film-data'), import('../scene/film-timeline')]);
    timeline = clock;
    data ??= await api.loadFilmData();
    if (ticket !== generation || !canRun()) return;
    let fresh = document.createElement('canvas');
    fresh.setAttribute('aria-hidden', 'true');
    fresh.className = 'film-buffer';
    slot.append(fresh);
    let replacement: FilmStage | undefined;
    let gl: WebGL2RenderingContext | null = null;
    try {
      if (!lite) {
        gl = fresh.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'low-power' });
        const info = gl?.getExtension('WEBGL_debug_renderer_info');
        const renderer = gl ? String(gl.getParameter(info?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER)) : '';
        if (!gl || /swiftshader|llvmpipe|softpipe|basic render|software rasterizer/i.test(renderer)) lite = true;
      }
      if (!lite && gl) {
        try {
          const full = await import('../scene/film-stage');
          if (ticket !== generation || !canRun()) return;
          replacement = full.createFilmStage(fresh, data, { gl, quality, night: isNight(), onTooSlow: fallback });
          replacement.draw(clock.filmAt(time, phone.matches), true);
        } catch {
          replacement?.dispose();
          replacement = undefined;
          lite = true;
        }
      }
      if (lite && !replacement) {
        if (gl) {
          gl.getExtension('WEBGL_lose_context')?.loseContext();
          gl = null;
          const other = fresh.cloneNode(false) as HTMLCanvasElement;
          fresh.replaceWith(other);
          fresh = other;
        }
        const cpu = await import('../scene/film-lite');
        if (ticket !== generation || !canRun()) return;
        replacement = cpu.createFilmStage(fresh, data, { quality, night: isNight(), onTooSlow: fallback });
        replacement.draw(clock.filmAt(time, phone.matches), true);
      }
      if (!replacement || ticket !== generation || !canRun()) return;
      const old = stage, oldCanvas = canvas;
      stage = replacement; canvas = fresh;
      stage.setNight(isNight());
      root.dataset.tier = lite ? 'lite' : 'full';
      showFrame(clock.filmAt(time, phone.matches));
      fresh.classList.remove('film-buffer');
      art.dataset.live = '';
      old?.dispose(); oldCanvas?.remove();
    } finally {
      if (canvas !== fresh) {
        replacement?.dispose();
        if (!replacement) gl?.getExtension('WEBGL_lose_context')?.loseContext();
        fresh.remove();
      }
    }
  }

  function sync() {
    controls();
    if (!canRun()) { stopClock(); return; }
    if (!stage && (ownPause || globalPause) && time === 0 && !held && art.dataset.poster === 'yes') return;
    if (!stage || (lite && root.dataset.tier !== 'lite')) {
      if (!pending) {
        const ticket = generation;
        pending = build(ticket).catch(() => {
          if (ticket !== generation) return;
          failed = true;
          release();
          errorText.hidden = false;
        }).finally(() => { pending = undefined; sync(); });
      }
      return;
    }
    if (wantsPlay() && !raf) raf = requestAnimationFrame(animate);
    if (!wantsPlay()) stopClock();
    controls();
  }
  function toggle() {
    const play = gate || !wantsPlay();
    gate = false; held = false; ownPause = !play;
    if (play && globalPause) document.querySelector<HTMLButtonElement>('#still-toggle')?.click();
    try {
      if (ownPause) localStorage.setItem('cats-dogs-film', 'paused');
      else localStorage.removeItem('cats-dogs-film');
    } catch { /* Keep the choice on this page. */ }
    sync();
  }
  async function seek(value: number, review: boolean) {
    if (!Number.isFinite(value)) return;
    time = wrap(value);
    previous = 0;
    if (review) held = true;
    gate = false;
    sync();
    if (pending) await pending;
    draw(true);
    controls();
  }

  button.addEventListener('click', toggle);
  root.addEventListener('keydown', event => {
    if (event.target !== root || event.repeat || (event.key !== ' ' && event.key.toLowerCase() !== 'k')) return;
    event.preventDefault(); toggle();
  });
  range.addEventListener('input', () => { void seek(range.valueAsNumber, false); });
  if (mode !== null) window.__film = { seek: seconds => seek(seconds, true) };

  function onIntent(event: Event) {
    if (event.target instanceof Node && button.contains(event.target)) return;
    if (gate) { gate = false; sync(); }
  }
  window.addEventListener('pointerup', onIntent, { passive: true });
  window.addEventListener('scroll', onIntent, { passive: true });
  document.addEventListener('site:still', () => {
    globalPause = saved('cats-dogs-still') === '1'; sync();
  });
  document.addEventListener('visibilitychange', sync);
  window.addEventListener('pagehide', () => {
    left = true; clearTimeout(releaseTimer); release();
  });
  window.addEventListener('pageshow', () => { left = false; sync(); });

  const journey = document.querySelector<HTMLElement>('#journey');
  function checkJourney() {
    const owns = Boolean(journey?.hasAttribute('data-live') && !visible &&
      !journey.hasAttribute('data-offscreen') && !journey.hasAttribute('data-paused'));
    if (owns && !journeyOwns) release();
    journeyOwns = owns; sync();
  }
  if (journey) new MutationObserver(checkJourney).observe(journey, {
    attributes: true, attributeFilter: ['data-live', 'data-offscreen', 'data-paused'],
  });
  new IntersectionObserver(entries => {
    const ratio = entries[entries.length - 1]!.intersectionRatio;
    visible = ratio >= .30;
    clearTimeout(releaseTimer);
    if (ratio === 0) releaseTimer = window.setTimeout(release, 10000);
    checkJourney();
  }, { threshold: [0, .30, 1] }).observe(root.querySelector('.film-screen')!);

  const recolour = () => { stage?.setNight(isNight()); draw(true); };
  new MutationObserver(recolour).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  darkScheme.addEventListener('change', recolour);
  const resize = () => { stage?.resize(); draw(true); };
  new ResizeObserver(resize).observe(slot);
  phone.addEventListener('change', resize);
  function afterLoad() {
    const idle = () => { loaded = true; sync(); };
    requestAnimationFrame(() => {
      if ('requestIdleCallback' in window) window.requestIdleCallback(idle, { timeout: 1200 });
      else setTimeout(idle, 40);
    });
  }
  if (document.readyState === 'complete') afterLoad();
  else window.addEventListener('load', afterLoad, { once: true });
  controls();
}

const film = document.querySelector<HTMLElement>('#film');
if (film) mount(film);
