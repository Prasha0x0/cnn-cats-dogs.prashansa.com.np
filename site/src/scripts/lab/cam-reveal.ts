import { all, announce, clamp, find, picture, ready } from './shared';

export function camReveal(root: HTMLElement) {
  const frames = all<HTMLButtonElement>(root,'[data-frame]');
  const original = find<HTMLImageElement>(root,'[data-before]');
  const overlay = find<HTMLImageElement>(root,'[data-after]');
  const layer = find(root,'[data-layer]');
  const divider = find(root,'.lab-divider');
  const range = find<HTMLInputElement>(root,'.lab-wipe');
  const box = find(root,'.lab-compare');
  const picker = find<HTMLButtonElement>(root,'.spot-picker');
  const marker = find(root,'.spot-mark');
  const reveal = find<HTMLButtonElement>(root,'[data-reveal]');
  const caption = find(root,'[data-caption]');
  const reading = find(root,'[data-reading]');
  const alpha = Number(find(root,'[data-alpha]').dataset.alpha);
  let version = 0;
  let index = 0;
  let x = .5;
  let y = .5;
  let marked = false;
  let open = false;

  function move() {
    marker.hidden = false;
    marker.style.left = `${x*100}%`;
    marker.style.top = `${y*100}%`;
    picker.setAttribute('aria-label',`Mark spot at ${Math.round(x*100)}% across, ${Math.round(y*100)}% down. Use arrows to move. Press Enter to choose.`);
  }
  function width() {
    box.style.setProperty('--cut',`${range.value}%`);
    range.setAttribute('aria-valuetext',`${range.value}% saved overlay`);
  }
  function display() {
    frames.forEach((b,i) => b.setAttribute('aria-pressed',String(i===index)));
    find(root,'[data-answer]').textContent = frames[index].dataset.answer!;
    layer.hidden = divider.hidden = range.hidden = !open;
    picker.hidden = open;
    reveal.disabled = !marked;
    reveal.textContent = open?'Pick another spot':'Reveal map';
    reveal.setAttribute('aria-expanded',String(open));
    find(root,'#spot-help').textContent = open?'Drag the handle or use the arrows. Home shows the photo. End shows the map.':'Tap a spot, or focus the photo and use the arrows. Press Enter to mark it.';
    caption.textContent = open?frames[index].dataset.observation!:`Column ${index+1}. ${marked?'Your spot is marked.':'Where would you look?'}`;
    if (!open) reading.textContent = '';
    width();
  }
  picker.addEventListener('focus',move);
  picker.addEventListener('keydown',e => {
    const steps: Record<string,[number,number]> = {ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]};
    const delta = steps[e.key];
    if (!delta) return;
    e.preventDefault();
    ++version;
    x = clamp(x+delta[0]/32,0,1);
    y = clamp(y+delta[1]/32,0,1);
    marked = false;
    move(); display();
  });
  picker.addEventListener('click',e => {
    ++version;
    if (e.detail>0) {
      const rect = box.getBoundingClientRect();
      x = clamp((e.clientX-rect.left)/rect.width,0,1);
      y = clamp((e.clientY-rect.top)/rect.height,0,1);
    }
    marked=true;
    move(); display();
    announce(root,'Spot marked. Reveal the saved map.');
  });
  function resetSpot() {
    open=false; marked=false; x=y=.5;
    marker.hidden=true;
    picker.setAttribute('aria-label','Mark a spot. Tap the photo or use the arrows and Enter.');
    range.value='50';
  }
  async function choose(i:number) {
    const token=++version;
    const src=find<HTMLImageElement>(frames[i],'img').src;
    try {
      await picture(src);
      if (token!==version) return;
      index=i;
      original.src=src;
      original.alt=`${frames[i].dataset.actual} in column ${i+1} of the saved gallery.`;
      resetSpot(); display();
      announce(root,`Column ${i+1}. ${frames[i].dataset.answer} Pick a spot.`);
    } catch { if (token===version) announce(root,'Could not open this crop.'); }
  }
  function warmth(before:HTMLImageElement,after:HTMLImageElement) {
    const sample=document.createElement('canvas');
    sample.width=sample.height=1;
    const ctx=sample.getContext('2d',{willReadFrequently:true});
    if (!ctx) return 'The colour reading is unavailable.';
    function channels(img:HTMLImageElement) {
      const px=clamp(Math.floor(x*img.naturalWidth),0,img.naturalWidth-1);
      const py=clamp(Math.floor(y*img.naturalHeight),0,img.naturalHeight-1);
      ctx!.drawImage(img,px,py,1,1,0,0,1,1);
      return ctx!.getImageData(0,0,1,1).data;
    }
    const a=channels(before), b=channels(after);
    const difference=((b[0]-b[2])-(1-alpha)*(a[0]-a[2]))/alpha;
    if (difference>24) return 'Your spot looks warm. This area is linked to the chosen class score. Colour alone cannot show what caused the answer.';
    if (difference< -24) return 'Your spot looks cool. The warmer parts of this map have a stronger link to the chosen class score.';
    return 'Your spot falls between warm and cool. The estimated red and blue levels are close here.';
  }
  reveal.addEventListener('click',async () => {
    const token=++version;
    if (open) { resetSpot(); display(); picker.focus(); return; }
    if (!marked) return;
    try {
      const [before,after]=await Promise.all([picture(original.src),picture(frames[index].dataset.overlay!)]);
      if (token!==version) return;
      const text=warmth(before,after);
      overlay.src=after.src;
      open=true;
      range.value=String(Math.min(100,Math.max(50,Math.ceil(x*100)+5)));
      display(); reading.textContent=text;
      announce(root,text);
      range.focus();
    } catch { if (token===version) announce(root,'Could not read the saved map.'); }
  });
  frames.forEach((b,i) => b.addEventListener('click',() => void choose(i)));
  range.addEventListener('input',width);
  find(root,'[data-reset]').addEventListener('click',() => void choose(0));
  display(); ready(root);
}
