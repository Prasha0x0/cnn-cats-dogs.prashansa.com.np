import { defineConfig } from 'astro/config';
import { fileURLToPath } from 'node:url';
export default defineConfig({
  site: 'https://cnn-cats-dogs.prashansa.com.np',
  output: 'static',
  image: { service: { entrypoint: 'astro/assets/services/sharp', config: { webp: { lossless: true } } } },
  trailingSlash: 'always',
  outDir: './dist',
  build: { format: 'directory', inlineStylesheets: 'never' },
  devToolbar: { enabled: false },
  vite: { build: { assetsInlineLimit: 0 }, server: { fs: { allow: [fileURLToPath(new URL('../', import.meta.url))] } } }
});
