// Only the selected poster is requested. Detached pictures retain their
// responsive source and can be reused at either visit to the photo.
const backgrounds=import.meta.glob<string>('../assets/scene/posters/{room,night}-{wide,tall}.webp',
  {eager:true,query:'?url',import:'default'});

export class Plates {
  private readonly items=new Map<string,HTMLElement>();
  private current:HTMLElement|null=null;
  private wanted='';
  private ticket=0;
  readonly night=document.createElement('div');
  private readonly room=document.createElement('div');
  private prepared=false;

  constructor(private readonly host:HTMLElement,private readonly layer:HTMLElement) {
    for(const group of host.querySelectorAll<HTMLElement>('[data-act] > .j-plates')) {
      for(const picture of group.querySelectorAll<HTMLElement>('[data-poster]')) {
        const id=picture.dataset.poster!;
        if(!this.items.has(id)) {
          picture.remove();
          this.items.set(id,picture);
        }
      }
      group.remove();
    }
    this.room.className='j-room-plate';
    this.night.className='j-night-plate';
    layer.before(this.room,this.night);
  }

  prepare() {
    if(this.prepared) return;
    this.prepared=true;
    for(const [name,el] of [['room',this.room],['night',this.night]] as const) {
      for(const shape of ['wide','tall']) {
        const src=backgrounds[`../assets/scene/posters/${name}-${shape}.webp`];
        if(src) el.style.setProperty(`--${shape}`,`url("${src}")`);
      }
    }
  }

  show(id:string,requireImage=false) {
    const key=id+(requireImage?'!':'');
    if(this.wanted===key) return;
    this.wanted=key;
    const ticket=++this.ticket;
    const picture=this.items.get(id);
    if(!picture) return this.clear();
    const img=picture.querySelector('img');
    if(requireImage && !img) return this.clear();
    picture.hidden=false;
    if(img) img.loading='eager';
    const reveal=()=>{
      if(ticket!==this.ticket) return;
      const previous=this.current;
      if(previous!==picture) {
        this.layer.append(picture);
        // Establish the incoming opacity before changing its target.
        void picture.offsetWidth;
        picture.setAttribute('data-on','');
        previous?.removeAttribute('data-on');
        this.current=picture;
      }
      this.host.setAttribute('data-plate-visible','');
    };
    if(!img || (img.complete && img.naturalWidth)) reveal();
    else void img.decode().then(reveal,()=>{
      if(ticket!==this.ticket) return;
      if(requireImage) this.clear(); else reveal();
    });
  }

  clear() {
    if(!this.wanted && !this.current) return;
    this.ticket++;
    this.wanted='';
    this.host.removeAttribute('data-plate-visible');
    this.current?.removeAttribute('data-on');
    this.current=null;
  }
}
