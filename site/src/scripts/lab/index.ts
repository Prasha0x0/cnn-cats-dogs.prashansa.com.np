import { convolution } from './convolution';
import { shapeWalk } from './shape-walk';
import { augmentation } from './augmentation';
import { matrix } from './matrix-explorer';
import { camReveal } from './cam-reveal';
import { curveViewer } from './curve-viewer';
import { announce } from './shared';

const viewers: Record<string, (root: HTMLElement) => void | Promise<void>> = {
  convolution, 'shape-walk': shapeWalk, augmentation, matrix, 'grad-cam': camReveal, curves: curveViewer
};
const stages = Array.from(document.querySelectorAll<HTMLElement>('.lab-stage'));
function start(stage: HTMLElement) {
  Promise.resolve().then(() => viewers[stage.id]?.(stage)).catch(() => {
    stage.removeAttribute('data-ready');
    announce(stage, 'The viewer could not open. You can still read the plate.');
  });
}
if ('IntersectionObserver' in window) {
  const near = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (entry.isIntersecting) {
        near.unobserve(entry.target);
        start(entry.target as HTMLElement);
      }
    }
  }, { rootMargin: '240px 0px' });
  stages.forEach(stage => near.observe(stage));
  const links = Array.from(document.querySelectorAll<HTMLAnchorElement>('.lab-index a'));
  const current = new IntersectionObserver(entries => {
    const visible = entries.find(e => e.isIntersecting);
    if (!visible) return;
    for (const link of links) {
      if (link.hash === `#${visible.target.id}`) {
        link.setAttribute('aria-current','location');
        const rail = link.parentElement!;
        if (rail.scrollWidth > rail.clientWidth) rail.scrollLeft = link.offsetLeft - rail.clientWidth / 2 + link.offsetWidth / 2;
      } else link.removeAttribute('aria-current');
    }
  }, { rootMargin: '-22% 0px -52% 0px' });
  stages.forEach(stage => current.observe(stage));
} else stages.forEach(start);
