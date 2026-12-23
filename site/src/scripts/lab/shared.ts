export function find<T extends Element = HTMLElement>(root: ParentNode, selector: string): T {
  const element = root.querySelector<T>(selector);
  if (!element) throw new Error(`Missing lab control ${selector}`);
  return element;
}

export function all<T extends Element = HTMLElement>(root: ParentNode, selector: string): T[] {
  return Array.from(root.querySelectorAll<T>(selector));
}

export function announce(root: HTMLElement, message: string) {
  find(root, '[role=status]').textContent = message;
}

export function ready(root: HTMLElement) {
  root.dataset.ready = '';
}

export async function picture(src: string) {
  const image = new Image();
  image.src = src;
  await image.decode();
  return image;
}

export function clamp(value: number, low: number, high: number) {
  return Math.min(high, Math.max(low, value));
}
