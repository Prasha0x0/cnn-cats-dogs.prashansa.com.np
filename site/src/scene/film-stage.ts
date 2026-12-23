import {
  BufferAttribute, BufferGeometry, Mesh, OrthographicCamera, PlaneGeometry,
  Points, Scene, ShaderMaterial, Vector2, Vector4, WebGLRenderer,
} from 'three';
import { eye, ground, sceneScale, type FilmData, type FilmOptions, type FilmStage } from './film-data';
import type { FilmFrame } from './film-timeline';

const vertex = `
attribute vec3 target, across, down;
attribute vec4 sourceInk, targetInk, flight;
uniform vec4 angles, sizes, surface;
uniform vec2 viewport, centre, motion;
uniform float scale, pitch;
varying vec3 colour;
varying float tile, opacity;

vec3 rotateView(vec3 p) {
  float back = p.x*angles.y + p.z*angles.x;
  return vec3(p.x*angles.x-p.z*angles.y,
              p.y*angles.z-back*angles.w,
              p.y*angles.w+back*angles.z);
}

vec2 pixelStep(vec3 stepWorld, vec3 centreView, float px, float dist) {
  vec3 a = rotateView(stepWorld);
  return abs(px*(a.xy + centreView.xy*(a.z/dist))/(1.-a.z/dist));
}

void main() {
  float u = clamp((motion.x-flight.x)/(1.-flight.x),0.,1.);
  float k = u*u*(3.-2.*u);
  float bow = 4.*k*(1.-k)*(1.+motion.y);
  vec3 p = rotateView(mix(position,target,k) + flight.yzw*bow);
  float dist = ${eye.toFixed(1)}-p.z;
  float px = scale*${eye.toFixed(1)}/dist;
  vec2 pixel = centre*viewport + vec2(p.x,-p.y)*px;
  gl_Position = vec4(2.*pixel.x/viewport.x-1.,1.-2.*pixel.y/viewport.y,-p.z*.22,1.);
  float size = mix(sizes.x*sourceInk.a,sizes.y*targetInk.a,k)*(255./128.)*px;
  float square = mix(sizes.z,sizes.w,k);
  tile = smoothstep(.12,.76,square);
  if (tile > 0.) {
    float relief = mix(surface.x,surface.y,k)/max(square,.00001);
    vec3 dx = mix(vec3(pitch,0.,0.),across,relief);
    vec3 dy = mix(vec3(0.,-pitch,0.),down,relief);
    vec2 bounds = pixelStep(dx,p,px,dist) + pixelStep(dy,p,px,dist);
    size = mix(size,max(size,1.08*max(bounds.x,bounds.y)),tile);
  }
  gl_PointSize = max(1.,size);
  opacity = min(1.,size);
  colour = mix(sourceInk.rgb,targetInk.rgb,k);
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
  local = position.xy;
  gl_Position = vec4(shadowBox.xy + local*shadowBox.zw,.97,1.);
}`;
const shadeFragment = `
uniform vec4 shade;
varying vec2 local;
void main(){
  float d = max(0.,1.-length(local));
  gl_FragColor = vec4(shade.rgb,shade.a*d*d);
}`;

export function createFilmStage(canvas: HTMLCanvasElement, data: FilmData, options: FilmOptions): FilmStage {
  const renderer = new WebGLRenderer({
    canvas, context: options.gl, alpha: false, antialias: false,
    powerPreference: 'low-power', stencil: false,
  });
  let night = options.night;
  renderer.setClearColor(ground(night));
  renderer.autoClear = false;
  let dead = false, shaderFailed = false;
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
    surface: { value: new Vector4() }, centre: { value: new Vector2() },
    viewport: { value: new Vector2() }, motion: { value: new Vector2() },
    scale: { value: 1 }, pitch: { value: data.pitch },
  };
  const material = new ShaderMaterial({
    uniforms, vertexShader: vertex, fragmentShader: fragment, transparent: true,
  });
  const shadowBox = new Vector4();
  const shade = new Vector4();
  // A soft shadow on paper, a faint pool of lamp light at night.
  const setShade = () => { if (night) shade.set(.62, .52, .40, .17); else shade.set(.20, .17, .13, .15); };
  setShade();
  const shadowMaterial = new ShaderMaterial({
    uniforms: { shadowBox: { value: shadowBox }, shade: { value: shade } },
    vertexShader: shadeVertex, fragmentShader: shadeFragment,
    transparent: true, depthTest: false, depthWrite: false,
  });
  const quad = new Mesh(new PlaneGeometry(2, 2), shadowMaterial);
  quad.frustumCulled = false;
  quad.renderOrder = -1;
  scene.add(quad);

  const coords = data.states.map(s => new BufferAttribute(s.xyz, 3));
  const paperInks = data.states.map(s => new BufferAttribute(s.rgba, 4, true));
  const nightInks = data.states.map((s, i) => s.night === s.rgba ? paperInks[i]! : new BufferAttribute(s.night, 4, true));
  const geom = new BufferGeometry();
  geom.setAttribute('flight', new BufferAttribute(data.flight, 4));
  geom.setAttribute('across', new BufferAttribute(data.reliefAcross, 3));
  geom.setAttribute('down', new BufferAttribute(data.reliefDown, 3));
  const points = new Points(geom, material);
  points.frustumCulled = false;
  scene.add(points);

  let first = -1, second = -1;
  function bind(a: number, b: number) {
    const inks = night ? nightInks : paperInks;
    geom.setAttribute('position', coords[a]!);
    geom.setAttribute('target', coords[b]!);
    geom.setAttribute('sourceInk', inks[a]!);
    geom.setAttribute('targetInk', inks[b]!);
    const src = data.states[a]!, dst = data.states[b]!;
    uniforms.sizes.value.set(src.diameter, dst.diameter, src.square, dst.square);
    uniforms.surface.value.set(Number(a === 9), Number(b === 9), 0, 0);
    first = a; second = b;
  }
  const uploaded = new Uint8Array(data.states.length);
  let w = 1, h = 1;
  function resize() {
    w = Math.max(1, Math.round(canvas.clientWidth * options.quality.density));
    h = Math.max(1, Math.round(canvas.clientHeight * options.quality.density));
    if (canvas.width !== w || canvas.height !== h) renderer.setSize(w, h, false);
    uniforms.viewport.value.set(w, h);
    shadowBox.set(0, -.84, .72, .065);
  }

  let last = 0, due = 0, samples = 0, sum = 0, warm = 20;
  resize();
  return {
    resize,
    setNight(value) {
      if (dead || value === night) return;
      night = value;
      renderer.setClearColor(ground(night));
      setShade();
      first = second = -1;
      uploaded.fill(0);
    },
    draw(f, force = false) {
      if (dead) return;
      const now = performance.now(), delta = now - last;
      last = now;
      if (force || delta > 250) {
        samples = 0; sum = 0; due = now;
      } else if (warm > 0) {
        warm--;
      } else {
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
            options.onTooSlow(); return;
          }
        }
      }
      if (options.quality.half && !force && now + 1 < due) return;
      due = Math.max(due + 1000 / 30, now + 1);
      if (!options.quality.half) due = now;
      if (first !== f.from || second !== f.to) bind(f.from, f.to);
      const v = f.camera;
      uniforms.angles.value.set(Math.cos(v.yaw), Math.sin(v.yaw), Math.cos(v.pitch), Math.sin(v.pitch));
      uniforms.centre.value.set(v.x, v.y);
      uniforms.motion.value.set(f.mix, f.dust);
      uniforms.scale.value = sceneScale(w, h, v);
      renderer.clear();
      renderer.render(scene, camera);
      if (shaderFailed) { options.onTooSlow(); return; }
      uploaded[f.from] = uploaded[f.to] = 1;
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
    },
    dispose() {
      dead = true;
      canvas.removeEventListener('webglcontextlost', lost);
      coords.forEach((a, i) => geom.setAttribute(`oldPosition${i}`, a));
      paperInks.forEach((a, i) => geom.setAttribute(`oldInk${i}`, a));
      nightInks.forEach((a, i) => geom.setAttribute(`oldNight${i}`, a));
      geom.dispose(); material.dispose();
      quad.geometry.dispose(); shadowMaterial.dispose();
      renderer.dispose(); renderer.forceContextLoss();
    },
  };
}
