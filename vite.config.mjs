import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function copyDirRecursive(src, dest) {
  if (!fs.existsSync(src)) return;
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(s, d);
    } else {
      fs.copyFileSync(s, d);
    }
  }
}

/**
 * Serves /assets/* and /assets/occt/* in dev mode and copies them verbatim into
 * dist/assets/* on build so static deployments work offline with zero CDN links.
 */
function windsimStaticAssetsPlugin() {
  const occtDist = path.resolve(__dirname, 'node_modules/occt-import-js/dist');
  const assetsSrc = path.resolve(__dirname, 'assets');

  return {
    name: 'windsim-static-assets',
    transformIndexHtml(html) {
      // Strip the zero-build raw-server importmap during Vite dev/build so Vite resolves local node_modules offline
      return html.replace(/<script\s+type="importmap"\s+data-windsim-raw-importmap>[\s\S]*?<\/script>\s*/gi, '');
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const cleanUrl = (req.url || '').split('?')[0];
        if (cleanUrl.startsWith('/assets/occt/')) {
          const rel = cleanUrl.slice('/assets/occt/'.length);
          const target = path.resolve(occtDist, rel);
          if (target.startsWith(occtDist) && fs.existsSync(target) && fs.statSync(target).isFile()) {
            const ext = path.extname(target).toLowerCase();
            const ct = ext === '.wasm'
              ? 'application/wasm'
              : ext === '.js'
                ? 'application/javascript; charset=utf-8'
                : 'application/octet-stream';
            res.setHeader('Content-Type', ct);
            res.setHeader('Cache-Control', 'public, max-age=3600');
            fs.createReadStream(target).pipe(res);
            return;
          }
        }
        next();
      });
    },
    closeBundle() {
      const outAssets = path.resolve(__dirname, 'dist/assets');
      copyDirRecursive(assetsSrc, outAssets);
      const outOcct = path.resolve(outAssets, 'occt');
      fs.mkdirSync(outOcct, { recursive: true });
      for (const file of ['occt-import-js.js', 'occt-import-js.wasm']) {
        const src = path.join(occtDist, file);
        if (fs.existsSync(src)) {
          fs.copyFileSync(src, path.join(outOcct, file));
        }
      }
      // Also keep legacy shared scripts available if referenced directly
      const legacyCopy = [
        ['src/shared/utils.js', 'dist/src/shared/utils.js'],
        ['src/shared/page-transition.js', 'dist/src/shared/page-transition.js'],
        ['src/shared/entry-launcher.js', 'dist/src/shared/entry-launcher.js']
      ];
      for (const [relSrc, relDst] of legacyCopy) {
        const s = path.resolve(__dirname, relSrc);
        const d = path.resolve(__dirname, relDst);
        if (fs.existsSync(s)) {
          fs.mkdirSync(path.dirname(d), { recursive: true });
          fs.copyFileSync(s, d);
        }
      }
    }
  };
}

export default defineConfig({
  base: './',
  publicDir: false,
  plugins: [windsimStaticAssetsPlugin()],
  assetsInclude: ['**/*.wgsl', '**/*.hdr', '**/*.glb', '**/*.gltf', '**/*.wasm'],
  worker: {
    format: 'es'
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: false
  },
  preview: {
    host: '127.0.0.1',
    port: 4175
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2022',
    sourcemap: false,
    chunkSizeWarningLimit: 1200,
    rollupOptions: {
      input: {
        main: path.resolve(__dirname, 'index.html'),
        sandbox: path.resolve(__dirname, 'pages/sandbox.html'),
        cfd: path.resolve(__dirname, 'pages/cfd.html')
      }
    }
  }
});
