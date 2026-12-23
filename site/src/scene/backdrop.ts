import { Mesh, PlaneGeometry, ShaderMaterial, Vector2, Vector4 } from 'three';

const fragmentShader = `
varying vec2 st;
uniform vec2 viewport, foot;
uniform vec4 headBox;
uniform float clockTime, night, roomWidth, opening;

float hash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx)*0.1031);
  p3 += dot(p3,p3.yzx+33.33);
  return fract((p3.x+p3.y)*p3.z);
}
float box(vec2 p, vec2 halfSize, float feather) {
  vec2 d = abs(p)-halfSize;
  return 1.0-smoothstep(-feather,feather,max(d.x,d.y));
}
float strip(float d, float w, float aa) {
  return 1.0-smoothstep(w,w+aa,abs(d));
}
vec3 floorColour(vec2 q, vec2 tile, float aa) {
  vec3 wood = mix(vec3(0.19,0.135,0.113),vec3(0.36,0.241,0.155),
    exp(-2.5*length(q-vec2(-0.40,-0.10))));
  float seam = abs(fract(tile.x*0.35+0.31)-0.5);
  wood *= 0.91+0.09*smoothstep(0.004,0.032,seam);
  vec2 rug = vec2((q.x+0.012)/0.52,(q.y+0.014)/0.088);
  float radius = length(rug);
  float fringe = smoothstep(0.012,0.05,abs(fract(q.x*85.0)-0.5));
  float rim = 1.0-smoothstep(0.99,1.045+0.015*fringe,radius);
  if (rim > 0.0) {
    float angle = atan(rug.y,rug.x);
    float diamond = abs(fract(angle*4.45634+0.5)-0.5)*2.0+abs(radius-0.835)*12.0;
    float motif = 1.0-smoothstep(0.55,0.75,diamond);
    vec3 fibre = mix(vec3(0.307,0.176,0.132),vec3(0.47,0.309,0.194),motif);
    fibre += vec3(0.070,0.053,0.032)*
      (strip(radius-0.94,0.010,0.015)+strip(radius-0.727,0.009,0.015));
    fibre *= 1.0+0.027*sin(radius*170.0)*(1.0-smoothstep(0.006,0.03,fwidth(radius)));
    wood = mix(wood,fibre,rim*0.88);
  }

  // Broad amber light from a low lamp outside the frame, including the weave.
  vec2 pool = (q-vec2(-0.29,-0.031))*vec2(2.7,10.0);
  float lamp = exp(-dot(pool,pool));
  wood *= 1.0+0.17*lamp;
  wood += vec3(0.093,0.047,0.014)*lamp;
  float beamX = q.x-0.27-1.15*q.y;
  float light = exp(-12.0*abs(beamX))*exp(-5.8*abs(q.y));
  float sash = strip(beamX,0.008,0.016);
  float crossbar = strip(q.y+0.08+0.11*beamX,0.005,0.012);
  wood += vec3(0.105,0.118,0.145)*light*(1.0-0.77*max(sash,crossbar));
  wood *= 1.0-0.38*exp(-dot(q*vec2(3.7,31.0),q*vec2(3.7,31.0)));

  vec2 yarn = q-vec2(-0.415,-0.044);
  float thread = strip(yarn.y+0.021-0.006*sin(yarn.x*95.0),0.001,aa+0.001);
  wood = mix(wood,vec3(0.43,0.272,0.149),thread*smoothstep(0.0,0.018,yarn.x)*
    (1.0-smoothstep(0.11,0.135,yarn.x)));
  vec2 ball = yarn/vec2(0.031,0.029);
  float ballMask = 1.0-smoothstep(0.93,1.08,length(ball));
  float wrap = 0.032*cos(16.0*ball.x+7.0*ball.y+4.0*ball.y*ball.y);
  vec3 wool = vec3(0.48,0.291,0.159)*(0.86+0.19*ball.y-0.13*ball.x+wrap);
  return mix(wood,wool,ballMask);
}
void main() {
  vec2 q = (st-foot)*vec2(viewport.x/viewport.y,1.0)/roomWidth;
  float edge = 1.2/(viewport.y*roomWidth);
  float horizon = 0.067;
  vec2 floorUV = vec2(q.x,1.0)/max(0.045,horizon-q.y+0.045);
  vec3 col = vec3(0.051,0.071,0.098);
  if (night < 0.999) {
    float warm = exp(-1.25*length(q-vec2(-0.60,0.29)));
    vec3 room = mix(vec3(0.105,0.087,0.092),vec3(0.42,0.267,0.171),warm);
    room += vec3(0.11,0.053,0.018)*exp(-3.8*length(q-vec2(-0.49,0.33)));

    // The opening pane surrounds the dog's projected upper head. The extra
    // pane is on its right. Both cross rails fall outside the head box.
    vec2 hc = (headBox.xy+headBox.zw)*0.5;
    vec2 clearPane = max((headBox.zw-headBox.xy)*0.5,vec2(0.085,0.075))+vec2(0.030,0.035);
    vec2 centre = mix(vec2(0.29,0.57),hc+vec2(0.043,0.018),opening);
    vec2 pane = mix(vec2(0.145,0.253),clearPane+vec2(0.065,0.105),opening);
    vec2 win = q-centre;
    room += vec3(0.08,0.10,0.13)*exp(-4.8*length(win));
    room = mix(room,vec3(0.14,0.115,0.113),box(win,pane+0.022,edge));
    room = mix(room,vec3(0.38,0.32,0.29),box(win,pane+0.014,edge));
    room = mix(room,vec3(0.081,0.083,0.095),box(win,pane+0.009,edge));
    vec2 skyUV = win/pane;
    vec3 sky = mix(vec3(0.63,0.56,0.52),vec3(0.23,0.37,0.51),smoothstep(-1.0,0.80,skyUV.y));
    float ridge = -0.67+0.055*sin(win.x*27.0)+0.035*sin(win.x*53.0);
    sky = mix(vec3(0.25,0.31,0.36),sky,smoothstep(ridge-edge,ridge+edge,skyUV.y));
    float mullion = mix(0.0,clearPane.x-0.043,opening);
    float upper = mix(0.093,clearPane.y-0.018,opening);
    float lower = mix(-0.093,-clearPane.y-0.018,opening);
    float bars = max(strip(win.x-mullion,0.004,edge),
      max(strip(win.y-upper,0.0035,edge),strip(win.y-lower,0.0035,edge)));
    room = mix(room,mix(sky,vec3(0.135,0.146,0.155),bars),box(win,pane,edge));
    room = mix(room,vec3(0.32,0.27,0.23),
      box(win+vec2(0.0,pane.y+0.024),vec2(pane.x+0.034,0.006),edge));

    float shaftX = q.x-centre.x-0.53*(q.y-centre.y+0.13);
    float shaft = exp(-16.0*abs(shaftX))*(1.0-smoothstep(0.28,0.50,q.y));
    if (q.y < horizon) room = floorColour(q,floorUV,edge);
    room += vec3(0.107,0.118,0.127)*shaft;
    vec2 drift = q*vec2(29.0,23.0)+vec2(clockTime*0.019,-clockTime*0.045);
    vec2 cell = floor(drift);
    vec2 mote = fract(drift)-0.18-0.64*vec2(hash(cell),hash(cell+17.0));
    room += vec3(0.52,0.43,0.30)*(1.0-smoothstep(0.004,0.036,length(mote)))
      *step(0.66,hash(cell+3.1))*(0.12+shaft);
    col = mix(room,col,night);
  }
  if (night > 0.001 && q.y < horizon) {
    vec2 grid = floorUV*vec2(0.78,0.47);
    vec2 line = abs(fract(grid-0.5)-0.5)/max(fwidth(grid),vec2(0.001));
    float fade = smoothstep(0.0,0.19,horizon-q.y)*exp(-1.7*abs(q.x));
    col += vec3(0.09,0.115,0.125)*(1.0-smoothstep(0.1,1.1,min(line.x,line.y)))*fade*night;
  }
  float vignette = 1.0-0.26*smoothstep(0.25,0.76,length(st-0.5));
  gl_FragColor = vec4(col*vignette+(hash(floor(gl_FragCoord.xy))-0.5)*0.009,1.0);
}`;

export class Backdrop {
  private readonly uniforms = {
    viewport: { value: new Vector2(1, 1) }, foot: { value: new Vector2() },
    headBox: { value: new Vector4(0.1, 0.35, 0.35, 0.65) },
    clockTime: { value: 0 }, night: { value: 0 }, roomWidth: { value: 1 }, opening: { value: 0 },
  };
  private readonly geometry = new PlaneGeometry(2, 2);
  private readonly material = new ShaderMaterial({
    uniforms: this.uniforms, depthTest: false, depthWrite: false, toneMapped: false,
    vertexShader: `varying vec2 st;
      void main(){ st = uv; gl_Position = vec4(position.xy, 0.999, 1.0); }`,
    fragmentShader,
  });
  readonly object = new Mesh(this.geometry, this.material);

  constructor() {
    this.object.frustumCulled = false;
    this.object.renderOrder = -10;
  }

  set(w: number, h: number, x: number, y: number, scale: number, time: number,
    night: number, opening: number, head: Vector4): void {
    this.uniforms.viewport.value.set(w, h);
    this.uniforms.foot.value.set(x, y);
    this.uniforms.roomWidth.value = Math.max(0.05, scale);
    this.uniforms.clockTime.value = time;
    this.uniforms.night.value = night;
    this.uniforms.opening.value = opening;
    this.uniforms.headBox.value.copy(head);
  }

  dispose(): void {
    this.material.dispose();
    this.geometry.dispose();
  }
}
