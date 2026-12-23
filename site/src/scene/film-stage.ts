import {
  BufferAttribute, BufferGeometry, Mesh, OrthographicCamera, PlaneGeometry,
  Points, Scene, ShaderMaterial, Vector2, Vector4, WebGLRenderer,
} from 'three';
import { eye, paper, sceneScale, type FilmData, type FilmOptions, type FilmStage } from './film-data';
import type { FilmFrame } from './film-timeline';

const vertex = `
attribute vec3 target;
attribute vec4 sourceInk, targetInk, flight, dustPos;
uniform vec4 angles, sizes, view;
uniform vec2 viewport, motion;
uniform float scale;
varying vec3 colour;
varying float tile, opacity;
void main() {
  float u = clamp((motion.x-flight.x)/(1.-flight.x),0.,1.);
  float k = u*u*(3.-2.*u);
  float bow = 4.*k*(1.-k);
  vec3 p = mix(position,target,k) + flight.yzw*bow;
  float dust = smoothstep(0.,1.,clamp(motion.y*1.18-flight.x*.68,0.,1.));
  p = mix(p,dustPos.xyz,dust);
  float back = p.x*angles.y + p.z*angles.x;
  float x = p.x*angles.x - p.z*angles.y;
  float y = p.y*angles.z - back*angles.w;
  float depth = p.y*angles.w + back*angles.z;
  float px = scale*view.z*${eye.toFixed(1)}/(${eye.toFixed(1)}-depth);
  vec2 pixel = view.xy*viewport + vec2(x,-y)*px;
  gl_Position = vec4(2.*pixel.x/viewport.x-1.,1.-2.*pixel.y/viewport.y,-depth*.22,1.);
  float diameter = mix(sizes.x*sourceInk.a,sizes.y*targetInk.a,k)*(255./128.);
  tile = mix(sizes.z,sizes.w,k)*(1.-dust);
  float size = mix(diameter*px,1.2,dust);
  gl_PointSize = max(1.,size);
  opacity = min(1.,size)*clamp(1.-dust*(1.04+dustPos.w*2.),0.,1.);
  opacity = max(opacity,step(.996,dustPos.w)*dust*.65);
  colour = mix(mix(sourceInk.rgb,targetInk.rgb,k),vec3(.31,.32,.32),dust);
}`;
const fragment = `
varying vec3 colour;
varying float tile, opacity;
void main() {
  vec2 q = gl_PointCoord*2.-1.;
  float a = opacity*mix(1.-smoothstep(.63,1.,dot(q,q)),1.,tile);
  if (a < .018) discard;
  gl_FragColor = vec4(colour,a);
}`;
const shadeVertex = `
uniform vec4 shadowBox;
varying vec2 local;
void main(){
  local = position.xy*2.;
  gl_Position = vec4(shadowBox.xy + local*shadowBox.zw,.97,1.);
}`;
const shadeFragment = `
varying vec2 local;
void main(){
  float d = max(0.,1.-length(local));
  gl_FragColor = vec4(.20,.17,.13,.16*d*d);
}`;

export function createFilmStage(canvas: HTMLCanvasElement, data: FilmData, options: FilmOptions): FilmStage {
  const renderer = new WebGLRenderer({
    canvas, context: options.gl, alpha: false, antialias: false,
    powerPreference: 'low-power', stencil: false,
  });
  renderer.setClearColor(paper);
  renderer.autoClear = false;
  let dead = false;
  let shaderFailed = false;
  const lost = (event: Event) => {
    event.preventDefault();
    if (!dead) options.onTooSlow();
  };
  canvas.addEventListener('webglcontextlost', lost);
  renderer.debug.onShaderError = () => { shaderFailed = true; };
  const scene = new Scene();
  const camera = new OrthographicCamera(-1, 1, 1, -1, .01, 10);
  const uniforms = {
    angles: { value: new Vector4() }, sizes: { value: new Vector4() },
    view: { value: new Vector4() }, viewport: { value: new Vector2() },
    motion: { value: new Vector2() }, scale: { value: 1 },
  };
  const material = new ShaderMaterial({
    uniforms, vertexShader: vertex, fragmentShader: fragment, transparent: true,
  });
  const shadowBox = new Vector4();
  const shadowMaterial = new ShaderMaterial({
    uniforms: { shadowBox: { value: shadowBox } },
    vertexShader: shadeVertex, fragmentShader: shadeFragment,
    transparent: true, depthTest: false, depthWrite: false,
  });
  const quad = new Mesh(new PlaneGeometry(2, 2), shadowMaterial);
  quad.frustumCulled = false;
  quad.renderOrder = -1;
  scene.add(quad);

  const coords = data.states.map(s => new BufferAttribute(s.xyz, 3));
  const inks = data.states.map(s => new BufferAttribute(s.rgba, 4, true));
  const geom = new BufferGeometry();
  geom.setAttribute('flight', new BufferAttribute(data.flight, 4));
  geom.setAttribute('dustPos', new BufferAttribute(data.dust, 4));
  const points = new Points(geom, material);
  points.frustumCulled = false;
  scene.add(points);
  let first = -1, second = -1;
  function bind(a: number, b: number) {
    geom.setAttribute('position', coords[a]!);
    geom.setAttribute('target', coords[b]!);
    geom.setAttribute('sourceInk', inks[a]!);
    geom.setAttribute('targetInk', inks[b]!);
    const src = data.states[a]!, dst = data.states[b]!;
    uniforms.sizes.value.set(src.diameter, dst.diameter, src.square, dst.square);
    first = a;
    second = b;
  }
  const uploaded = new Uint8Array(data.states.length);
  let pixelScale = 1;
  function resize() {
    const ratio = options.quality.density;
    const w = Math.max(1, Math.round(canvas.clientWidth * ratio));
    const h = Math.max(1, Math.round(canvas.clientHeight * ratio));
    if (canvas.width !== w || canvas.height !== h) renderer.setSize(w, h, false);
    uniforms.viewport.value.set(w, h);
    pixelScale = sceneScale(w, h);
    uniforms.scale.value = pixelScale;
    shadowBox.set(0, -2.18 * pixelScale / h, 2.48 * pixelScale / w, .21 * pixelScale / h);
  }

  let last = 0, due = 0, samples = 0, sum = 0, warm = 20;
  const draw = (f: FilmFrame) => {
    if (dead) return;
    const now = performance.now();
    const delta = now - last;
    last = now;
    if (delta > 250) {
      samples = 0; sum = 0; due = now;
    } else if (warm > 0) {
      warm--;
    } else if (delta > 0) {
      sum += delta;
      if (++samples === 40) {
        const mean = sum / samples;
        samples = 0; sum = 0;
        if (mean > 22 && options.quality.density > .6) {
          options.quality.density = Math.max(.6, options.quality.density * .8);
          resize();
        } else if (mean > 34 && !options.quality.half) {
          options.quality.half = true;
          due = now;
        } else if (mean > 50 && options.quality.half) {
          options.onTooSlow();
          return;
        }
      }
    }
    if (options.quality.half && delta < 250 && now + 1 < due && f.time !== lastFilmTime) return;
    due = options.quality.half ? now + 1000 / 30 - Math.min(12, Math.max(0, now - due)) : now;
    lastFilmTime = f.time;
    if (first !== f.from || second !== f.to) bind(f.from, f.to);
    const v = f.camera;
    uniforms.angles.value.set(Math.cos(v.yaw), Math.sin(v.yaw), Math.cos(v.pitch), Math.sin(v.pitch));
    uniforms.view.value.set(v.x, v.y, v.zoom, 0);
    uniforms.motion.value.set(f.mix, f.dust);
    renderer.clear();
    renderer.render(scene, camera);
    if (shaderFailed) { options.onTooSlow(); return; }
    uploaded[f.from] = uploaded[f.to] = 1;
    // Upload the following destination during the hold. This draw writes no pixels.
    if (!uploaded[f.next] && (f.from === f.to || f.mix >= .99)) {
      bind(f.to, f.next);
      geom.setDrawRange(0, 1);
      material.colorWrite = material.depthWrite = false;
      quad.visible = false;
      renderer.render(scene, camera);
      uploaded[f.next] = 1;
      material.colorWrite = material.depthWrite = true;
      quad.visible = true;
      geom.setDrawRange(0, data.n);
      bind(f.from, f.to);
    }
  };
  let lastFilmTime = -1;
  resize();
  return {
    resize, draw,
    dispose() {
      dead = true;
      canvas.removeEventListener('webglcontextlost', lost);
      // Include detached attributes so three releases all uploaded buffers.
      coords.forEach((a, i) => geom.setAttribute(`oldPosition${i}`, a));
      inks.forEach((a, i) => geom.setAttribute(`oldInk${i}`, a));
      geom.dispose(); material.dispose();
      quad.geometry.dispose(); shadowMaterial.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}
