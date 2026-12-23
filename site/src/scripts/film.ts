import type { FilmData, FilmQuality, FilmStage } from '../scene/film-data';
import type { filmAt as sampleTimeline } from '../scene/film-timeline';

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
  const button = get<HTMLButtonElement>('[data-film-toggle]');
  const range = get<HTMLInputElement>('[data-film-range]');
  const label = get<HTMLElement>('[data-film-label]');
  const title = get<HTMLElement>('[data-film-title]');
  const detail = get<HTMLElement>('[data-film-detail]');
  const results = get<HTMLElement>('[data-film-results]');
  const scratch = get<HTMLElement>('[data-film-scratch]');
  const resnet = get<HTMLElement>('[data-film-resnet]');
  const errorText = get<HTMLElement>('[data-film-error]');
  const copy = get<HTMLElement>('.film-copy');
  const phone = matchMedia('(max-width: 719px)');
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
  let visible = false, ratio = 0, journeyOwns = false;
  let gate = Boolean((navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData);
  const quality: FilmQuality = { density: Math.min(1.4, devicePixelRatio || 1), half: false };
  let stage: FilmStage | undefined, canvas: HTMLCanvasElement | undefined;
  let data: FilmData | undefined, timeline: typeof import('../scene/film-timeline') | undefined;
  let pending: Promise<void> | undefined, generation = 0;
  let raf = 0, previous = 0, releaseTimer = 0;
  let cue = -1, lastOpacity = '', lastTick = -1;

  function words(el: HTMLElement, value: string) {
    if (el.textContent !== value) el.textContent = value;
  }
  const wantsPlay = () => !ownPause && !held && !globalPause;
  const canRun = () => loaded && !gate && !left && !failed && !document.hidden && visible && !journeyOwns;
  function controls() {
    const waiting = !stage || gate || !loaded;
    root.dataset.state = wantsPlay() && canRun() && stage ? 'playing'
      : wantsPlay() && waiting && !failed ? 'waiting' : 'paused';
    words(button, gate || !wantsPlay() ? 'Play' : 'Pause');
    button.setAttribute('aria-label', `${button.textContent} film`);
    button.hidden = false;
  }

  function draw() {
    if (!stage || !timeline) return;
    const frame: ReturnType<typeof sampleTimeline> = timeline.filmAt(time, phone.matches);
    stage.draw(frame);
    if (cue !== frame.cue) {
      cue = frame.cue;
      words(title, timeline.cues[cue]!);
      results.hidden = cue !== 5;
      detail.hidden = ![3, 4, 5, 7, 8].includes(cue);
      words(detail, cue === 4 ? 'Two possible answers' : cue === 5 ? 'One split, one seed'
        : cue === 7 ? 'ResNet18 Grad-CAM' : cue === 8 ? 'Scroll to follow one photo' : '');
    }
    if (cue === 3) words(detail, `${frame.maps} maps · Illustration with example filters`);
    if (cue === 5) {
      words(scratch, `${frame.scratch} right`);
      words(resnet, `${frame.resnet} right`);
    }
    const opacity = frame.opacity.toFixed(3);
    if (lastOpacity !== opacity) {
      copy.style.opacity = opacity;
      copy.style.transform = `translateY(${(1 - frame.opacity) * 5}px)`;
      lastOpacity = opacity;
    }
    words(label, frame.label);
    const tick = Math.floor(frame.time * 30);
    if (tick !== lastTick) {
      lastTick = tick;
      range.value = String(frame.time);
      range.style.setProperty('--played', `${frame.progress * 100}%`);
      range.setAttribute('aria-valuetext', `${frame.time.toFixed(1)} seconds, ${frame.label}`);
    }
  }
  function stopClock() {
    cancelAnimationFrame(raf);
    raf = 0; previous = 0;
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
    // Keep the last drawn canvas on the plate until the replacement has drawn.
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
          replacement = full.createFilmStage(fresh, data, { gl, quality, onTooSlow: fallback });
          replacement.draw(clock.filmAt(time, phone.matches));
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
        replacement = cpu.createFilmStage(fresh, data, { quality, onTooSlow: fallback });
      }
      if (!replacement || ticket !== generation || !canRun()) return;
      const old = stage, oldCanvas = canvas;
      stage = replacement; canvas = fresh;
      root.dataset.tier = lite ? 'lite' : 'full';
      draw();
      fresh.classList.remove('film-buffer');
      art.dataset.live = '';
      old?.dispose();
      oldCanvas?.remove();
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
    // Keep a saved pause on the opening poster until an explicit seek or play.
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
    if (stage) {
      // A still must bypass both renderers' frame pacing.
      stage.resize();
      draw();
    }
    controls();
  }

  button.addEventListener('click', toggle);
  root.addEventListener('keydown', event => {
    if (event.target !== root || event.repeat || (event.key !== ' ' && event.key.toLowerCase() !== 'k')) return;
    event.preventDefault(); toggle();
  });
  range.addEventListener('input', () => { void seek(range.valueAsNumber, false); });
  range.hidden = false;
  if (mode !== null) window.__film = { seek: seconds => seek(seconds, true) };

  function onIntent(event: Event) {
    if (event.target instanceof Node && button.contains(event.target)) return;
    if (gate) { gate = false; sync(); }
  }
  window.addEventListener('pointerup', onIntent, { passive: true });
  window.addEventListener('scroll', onIntent, { passive: true });
  document.addEventListener('site:still', () => {
    globalPause = saved('cats-dogs-still') === '1';
    sync();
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
    journeyOwns = owns;
    sync();
  }
  if (journey) new MutationObserver(checkJourney).observe(journey, {
    attributes: true, attributeFilter: ['data-live', 'data-offscreen', 'data-paused'],
  });
  new IntersectionObserver(entries => {
    ratio = entries[entries.length - 1]!.intersectionRatio;
    visible = ratio >= .30;
    clearTimeout(releaseTimer);
    if (ratio === 0) releaseTimer = window.setTimeout(release, 10000);
    checkJourney();
  }, { threshold: [0, .30, 1] }).observe(root.querySelector('.film-screen')!);
  const resize = () => { stage?.resize(); draw(); };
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
