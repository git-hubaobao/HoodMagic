import { build as bundle } from 'esbuild'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import react from '@vitejs/plugin-react-swc'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin(), {
      name: 'trusted-remotion-title',
      async generateBundle() {
        for (const fileName of ['solid.wasm', 'solid-worker.mjs']) {
          this.emitFile({ type: 'asset', fileName, source: readFileSync(resolve(__dirname, 'src/main/workbench/director', fileName)) })
        }
        const result = await bundle({ entryPoints: [resolve(__dirname, 'src/main/animation/remotion/TitleComposition.tsx')],
          platform: 'browser', bundle: true, format: 'iife', jsx: 'automatic', write: false, minify: true,
          define: { 'process.env.NODE_ENV': '"production"' }, legalComments: 'inline' })
        this.emitFile({ type: 'asset', fileName: 'remotion-title.js', source: result.outputFiles[0]!.text })
      },
    }],
    build: {
      rollupOptions: {
        // PDF.js resolves its worker relative to import.meta.url. Keep its installed
        // module/worker layout intact in Main instead of moving only pdf.mjs to a chunk.
        external: ['electron', '@napi-rs/canvas', 'sharp', /^pdfjs-dist(?:\/|$)/],
        input: resolve(__dirname, 'src/main/index.ts'),
        // Electron's Main entry is a composition root with required side effects.
        treeshake: false,
      },
    },
  },
  preload: {
    plugins: [{
      name: 'sandbox-preload-non-tty-progress',
      configResolved() {
        // electron-vite 5's isolated-entry progress reporter calls TTY methods
        // even for piped build/package logs. Only supply missing no-op methods;
        // this config runs in the build host, never in the application.
        if (!process.stdout.isTTY) {
          process.stdout.clearLine ??= () => false
          process.stdout.cursorTo ??= () => false
          process.stdout.moveCursor ??= () => false
        }
      },
    }],
    build: {
      // Sandboxed preload require cannot load sibling chunks. Every window role
      // therefore needs a standalone bundle, including shared bridge contracts.
      isolatedEntries: true,
      externalizeDeps: false,
      rollupOptions: {
        external: ['electron'],
        input: { index: resolve(__dirname, 'src/preload/index.ts'), startupRecovery: resolve(__dirname, 'src/preload/startupRecovery.ts'), directorRender: resolve(__dirname, 'src/preload/directorRender.ts') },
        output: {
          entryFileNames: '[name].cjs',
          format: 'cjs',
        },
      },
    },
  },
  renderer: {
    plugins: [react()],
    root: resolve(__dirname, 'src/renderer'),
    build: {
      rollupOptions: { input: { index: resolve(__dirname, 'src/renderer/index.html'), directorRender: resolve(__dirname, 'src/renderer/director-render.html') } },
    },
  },
})
