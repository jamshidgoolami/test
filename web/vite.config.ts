import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const rootDir = path.dirname(fileURLToPath(import.meta.url));

// Mermaid ships its ELK layout as one ~1.5 MB self-contained chunk even though
// our documentation diagrams use the default dagre layout. Mermaid's own tiny
// build falls back to dagre when ELK is unavailable, so resolve that internal
// lazy import to dagre: this removes the oversized chunk and keeps diagrams
// working without raising the build warning limit.
const mermaidChunksDir = path.resolve(rootDir, '../node_modules/mermaid/dist/chunks/mermaid.core');
let mermaidDagreChunk: string | null = null;
try {
  const chunkFiles = fs.readdirSync(mermaidChunksDir);
  const dagre = chunkFiles.find((name) => /^dagre-.*\.mjs$/.test(name));
  mermaidDagreChunk = dagre ? path.join(mermaidChunksDir, dagre) : null;
} catch {
  mermaidDagreChunk = null;
}

function mermaidElkFallbackPlugin() {
  return {
    name: 'mermaid-elk-fallback',
    enforce: 'pre' as const,
    resolveId(source: string, importer?: string) {
      if (!mermaidDagreChunk) return null;
      const cleanImporter = importer?.replace(/^file:\/\//, '') || '';
      const sourcePath = source.startsWith('.') && cleanImporter
        ? path.resolve(path.dirname(cleanImporter), source)
        : source;
      if (/mermaid[\\/]dist[\\/]chunks[\\/]mermaid\.core[\\/]elk-[^/\\]+\.mjs$/.test(sourcePath)) {
        return mermaidDagreChunk;
      }
      if (/^\.\/elk-[^/]+\.mjs$/.test(source) && cleanImporter.startsWith(mermaidChunksDir + path.sep)) {
        return mermaidDagreChunk;
      }
      return null;
    },
  };
}

const extraHosts = (process.env.__VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS || '')
  .split(',')
  .map((h) => h.trim())
  .filter(Boolean);

export default defineConfig({
  root: rootDir,
  // Tailwind 4 از طریق پلاگین اختصاصی Vite اجرا می‌شود؛ postcss و autoprefixer لازم نیستند.
  plugins: [react(), tailwindcss(), mermaidElkFallbackPlugin()],
  resolve: {
    alias: { '@': path.resolve(rootDir, 'src') },
  },
  server: {
    host: '0.0.0.0',
    port: 3000,
    strictPort: true,
    allowedHosts: [...new Set(['localhost', '127.0.0.1', ...extraHosts])],
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
    chunkSizeWarningLimit: 1400,
    // Vite 8 با Rolldown کار می‌کند و شکل شیءگونهٔ manualChunks را نمی‌پذیرد؛
    // groups معادل همان تفکیک است: کتابخانه‌های کم‌تغییر جدا می‌مانند تا با هر
    // به‌روزرسانی برنامه، مرورگر لازم نباشد آن‌ها را دوباره دریافت کند.
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: 'react',
              test: /node_modules[\\/](react|react-dom|react-router|react-router-dom)[\\/]/,
              priority: 20,
            },
            { name: 'charts', test: /node_modules[\\/](recharts|victory-vendor)[\\/]/, priority: 15 },
            { name: 'leaflet', test: /node_modules[\\/]leaflet[\\/]/, priority: 15 },
            // کتابخانهٔ نقشهٔ برداری فقط وقتی لایهٔ وکتور استفاده شود بارگذاری می‌شود
            {
              name: 'maplibre',
              test: /node_modules[\\/](maplibre-gl|@maplibre)[\\/]/,
              priority: 20,
            },
          ],
        },
      },
    },
  },
});
