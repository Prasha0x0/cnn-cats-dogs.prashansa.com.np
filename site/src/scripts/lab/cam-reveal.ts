import { all, announce, clamp, find, picture, ready } from './shared';

export function camReveal(root:HTMLElement) {
  const frames=all<HTMLButtonElement>(root,'[data-frame]');
  const original=find<HTMLImageElement>(root,'[data-before]');
  const overlay=find<HTMLImageElement>(root,'[data-after]');
  const layer=find(root,'[data-layer]');
  const divider=find(root,'.lab-divider');
  const range=find<HTMLInputElement>(root,'.lab-wipe');
  const box=find(root,'.lab-compare');
  const picker=find<HTMLButtonElement>(root,'.spot-picker');
  const marker=find(root,'.spot-mark');
  const reveal=find<HTMLButtonElement>(root,'[data-reveal]');
  const caption=find(root,'[data-caption]');
  const reading=find(root,'[data-reading]');
  const plate=find(root,'[data-alpha]');
  const alpha=Number(plate.dataset.alpha);
  const side=plate.dataset.mapSide;
  let version=0;
  let index=0;
  let x=.5, y=.5;
  let marked=false, open=false;

  function move() {
    marker.hidden=false;
    marker.style.left=`${x*100}%`;
    marker.style.top=`${y*100}%`;
    picker.setAttribute('aria-label',`Mark spot at ${Math.round(x*100)}% across, ${Math.round(y*100)}% down. Use arrows to move. Press Enter to choose.`);
  }
  function width() {
    box.style.setProperty('--cut',`${range.value}%`);
    range.setAttribute('aria-valuetext',`${range.value}% saved overlay`);
  }
  function display() {
    const frame=frames[index];
    frames.forEach((b,i) => b.setAttribute('aria-pressed',String(i===index)));
    find(root,'[data-answer]').textContent=frame.dataset.answer!;
    find(root,'[data-challenge]').textContent=frame.dataset.question!;
    layer.hidden=divider.hidden=range.hidden=!open;
    picker.hidden=open;
    reveal.disabled=!marked;
    reveal.textContent=open?'Pick another spot':'Reveal map';
    reveal.setAttribute('aria-expanded',String(open));
    find(root,'#spot-help').textContent=open?'Drag the handle or use the arrows. Home shows the photo. End shows the map.':'Tap a spot, or focus the photo and use the arrows. Press Enter to mark it.';
    caption.textContent=open ? `${frame.dataset.observation} Source map ${side} × ${side}.` :
      `Column ${index+1}. ${marked?'Your spot is marked.':frame.dataset.question}`;
    if (!open) reading.textContent='';
    width();
  }
  picker.addEventListener('focus',move);
  picker.addEventListener('keydown',e => {
    const steps:Record<string,[number,number]>={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]};
    const delta=steps[e.key];
    if (!delta) return;
    e.preventDefault(); ++version;
    x=clamp(x+delta[0]/32,0,1);
    y=clamp(y+delta[1]/32,0,1);
    marked=false;
    move(); display();
  });
  picker.addEventListener('click',e => {
    ++version;
    if (e.detail>0) {
      const rect=box.getBoundingClientRect();
      x=clamp((e.clientX-rect.left)/rect.width,0,1);
      y=clamp((e.clientY-rect.top)/rect.height,0,1);
    }
    marked=true; move(); display();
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
      index=i; original.src=src;
      original.alt=`${frames[i].dataset.actual} in column ${i+1} of the saved gallery.`;
      resetSpot(); display();
      announce(root,`Column ${i+1}. ${frames[i].dataset.question}`);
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
    if (difference>24) return 'Your spot looks warm. This area has a stronger Grad-CAM response for the predicted class.';
    if (difference< -24) return 'Your spot looks cool. Warmer regions have a stronger Grad-CAM response for the predicted class.';
    return 'Your spot has a middle colour on this overlay. Its estimated red and blue levels are close.';
  }
  reveal.addEventListener('click',async () => {
    const token=++version;
    if (open) { resetSpot(); display(); picker.focus(); return; }
    if (!marked) return;
    try {
      const revealHadFocus=document.activeElement===reveal;
      const [before,after]=await Promise.all([picture(original.src),picture(frames[index].dataset.overlay!)]);
      if (token!==version) return;
      const text=warmth(before,after);
      overlay.src=after.src; open=true;
      range.value='100';
      display();
      reading.textContent=`${text} The probability applies to the whole crop.`;
      announce(root,`${caption.textContent} ${reading.textContent}`);
      if (revealHadFocus && document.activeElement===reveal) range.focus();
    } catch { if (token===version) announce(root,'Could not read the saved map.'); }
  });
  frames.forEach((b,i) => b.addEventListener('click',() => void choose(i)));
  range.addEventListener('input',width);
  find(root,'[data-reset]').addEventListener('click',() => void choose(0));
  display(); ready(root);
}
