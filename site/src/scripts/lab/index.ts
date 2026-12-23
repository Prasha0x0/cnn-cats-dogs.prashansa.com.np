import { convolution } from './convolution';
import { shapeWalk } from './shape-walk';
import { augmentation } from './augmentation';
import { matrix } from './matrix-explorer';
import { camReveal } from './cam-reveal';
import { curveViewer } from './curve-viewer';
import { announce } from './shared';

const viewers: Record<string,(root: HTMLElement) => void | Promise<void>> = {
  convolution, 'shape-walk':shapeWalk, augmentation, matrix, 'grad-cam':camReveal, curves:curveViewer
};
const stages = Array.from(document.querySelectorAll<HTMLElement>('.lab-stage'));
function start(stage: HTMLElement) {
  Promise.resolve().then(() => viewers[stage.id](stage)).catch(() => {
    stage.removeAttribute('data-ready');
    announce(stage,'The viewer could not open. You can still read the plate.');
  });
}
if ('IntersectionObserver' in window) {
  const near = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      near.unobserve(entry.target);
      start(entry.target as HTMLElement);
    }
  },{rootMargin:'240px 0px'});
  stages.forEach(s => near.observe(s));
} else stages.forEach(start);

const rail = document.querySelector<HTMLElement>('.lab-index');
if (rail) {
  const links = Array.from(rail.querySelectorAll('a'));
  let last = -1;
  let pending = false;
  function update() {
    pending = false;
    const line = Math.min(innerHeight*.47, Math.max(150,innerHeight*.29));
    const boxes = stages.map(s => s.getBoundingClientRect());
    let index = -1;
    boxes.forEach((box,i) => { if (box.top <= line) index = i; });
    if (index < 0 && boxes[0]?.top < innerHeight*.75) index = 0;
    if (index === last) return;
    last = index;
    links.forEach((link,i) => {
      if (i !== index) { link.removeAttribute('aria-current'); return; }
      link.setAttribute('aria-current','location');
      link.dataset.visited = '';
      link.setAttribute('aria-label',`${link.textContent?.trim()}, visited`);
      if (rail && rail.scrollWidth > rail.clientWidth) {
        rail.scrollLeft += link.getBoundingClientRect().left - rail.getBoundingClientRect().left - (rail.clientWidth-link.offsetWidth)/2;
      }
    });
  }
  function schedule() {
    if (pending) return;
    pending = true;
    requestAnimationFrame(update);
  }
  window.addEventListener('scroll',schedule,{passive:true});
  window.addEventListener('resize',schedule);
  window.addEventListener('pageshow',schedule);
  if ('ResizeObserver' in window) {
    const observer = new ResizeObserver(schedule);
    stages.forEach(stage => observer.observe(stage));
  }
  update();
}
