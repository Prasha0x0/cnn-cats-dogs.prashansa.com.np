/** Slide the displayed kernel over the input. Repeat the nearest pixel at the border. */
export function applyFilter(
  gray: ArrayLike<number>, width: number, height: number,
  weights: ArrayLike<number>, mode: 'absolute' | 'signed'
): Uint8ClampedArray {
  if (![width, height].every(n => Number.isSafeInteger(n) && n > 0) ||
      width * height !== gray.length || weights.length !== 9 ||
      !Array.from(weights).every(Number.isFinite)) throw new RangeError('Invalid filter size or weights');
  const result = new Uint8ClampedArray(gray.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let sum = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const row = Math.min(height - 1, Math.max(0, y + dy)) * width;
        for (let dx = -1; dx <= 1; dx++) {
          const col = Math.min(width - 1, Math.max(0, x + dx));
          sum += gray[row + col] * weights[(dy + 1) * 3 + dx + 1];
        }
      }
      result[y * width + x] = Math.round(mode === 'absolute' ? Math.abs(sum) : sum);
    }
  }
  return result;
}
