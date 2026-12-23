import url from '../assets/scene/cloud.bin?url';
import manifest from '../data/scene.json';

export interface Frame {
  id: string;
  center: number[];
  size: number[];
  point: number;
  positions: Float32Array;
  ink: Uint8Array;
  labels: { id: string; text: string; at: number[] }[];
  lattice: { across: Float32Array; down: Float32Array } | null;
}

const ids = ['pets','photo','block1','block2','block3','block4','pooled','scores','answers','relief'];

function lattice(p: Float32Array, side: number) {
  const across = new Float32Array(p.length);
  const down = new Float32Array(p.length);
  for (let i = 0; i < side * side; i++) {
    const col = i % side, row = Math.floor(i / side);
    const l = i - Number(col > 0), r = i + Number(col < side - 1);
    const u = i - side * Number(row > 0), d = i + side * Number(row < side - 1);
    for (let k = 0; k < 3; k++) {
      across[3*i+k] = (p[3*r+k]! - p[3*l+k]!) / (r-l);
      down[3*i+k] = (p[3*d+k]! - p[3*u+k]!) / ((d-u)/side);
    }
  }
  return { across, down };
}

export async function loadRoute(signal: AbortSignal): Promise<Frame[]> {
  const { n, states, version } = manifest;
  if (n !== 9216 || version !== 2 || states.length !== ids.length) throw Error('Unsupported scene');
  const res = await fetch(url, { signal });
  if (!res.ok) throw Error(`Cloud request failed (${res.status})`);
  const bytes = await res.arrayBuffer();
  if (bytes.byteLength !== n * states.length * 10) throw Error('Unexpected cloud length');
  const view = new DataView(bytes);
  const frames = states.map((state, index): Frame => {
    if (state.id !== ids[index] || !(state.point > 0 && state.scale > 0)) throw Error('Invalid scene state');
    for (const v of [state.center, state.size, ...state.labels.map(l => l.at)]) {
      if (v.length !== 3 || !v.every(Number.isFinite)) throw Error('Invalid scene coordinates');
    }
    const start = index * n * 10;
    const p = new Float32Array(n * 3);
    for (let k = 0; k < p.length; k++) p[k] = view.getInt16(start + 2*k, true) * state.scale / 32767;
    return {
      ...state, positions: p, ink: new Uint8Array(bytes, start + n*6, n*4),
      lattice: state.id === 'photo' || state.id === 'relief' ? lattice(p, Math.sqrt(n)) : null,
      labels: state.labels.map(l => ({ ...l, text: l.text.replace(/(\d)\s*x\s*(?=\d)/gi, '$1 × ') })),
    };
  });
  for (const row of document.querySelectorAll<HTMLElement>('#answers [data-answer-label]')) {
    const label = frames[8]!.labels.find(l => l.id === row.dataset.model);
    if (label && row.dataset.answerLabel) label.text = row.dataset.answerLabel;
  }
  return [...frames.slice(0, -1), frames[1]!, frames[9]!];
}
