'use strict'
const { spawnSync } = require('node:child_process')
const { resolve } = require('node:path')

// Load from the packaged module tree with the packaged Electron runtime.
// A development node_modules fallback cannot satisfy this check.
function verifyPdfRuntime(executablePath, resourcesDirectory) {
  const program = String.raw`
    const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
    const createRequire = require('node:module').createRequire;
    const asarRoot = path.join(process.env.HOODMAGIC_PDF_SMOKE_RESOURCES, 'app.asar');
    const appRequire = createRequire(path.join(asarRoot, 'package.json'));
    const pdfPackage = appRequire.resolve('pdfjs-dist/package.json');
    const pdfRequire = createRequire(appRequire.resolve('pdfjs-dist/legacy/build/pdf.mjs'));
    const canvasModule = pdfRequire.resolve('@napi-rs/canvas');
    const nativeModule = pdfRequire.resolve('@napi-rs/canvas-win32-x64-msvc');
    for (const file of [pdfPackage, canvasModule, nativeModule]) assert(file.startsWith(asarRoot + path.sep), 'Packaged dependency resolved outside app.asar');
    assert(fs.existsSync(nativeModule.replace(asarRoot, asarRoot + '.unpacked')), 'Packaged native canvas is not unpacked');
    const { createCanvas } = pdfRequire('@napi-rs/canvas');
    const canvas = createCanvas(2, 2), context = canvas.getContext('2d');
    context.fillStyle = '#00ff00'; context.fillRect(0, 0, 2, 2);
    assert.deepEqual(Array.from(context.getImageData(0, 0, 1, 1).data), [0, 255, 0, 255]);
    assert(canvas.toBuffer('image/jpeg', 85).length > 0);
    const assets = ['standard_fonts', 'cmaps', 'wasm'].map(name => {
      const directory = path.join(path.dirname(pdfPackage), name);
      const files = fs.readdirSync(directory).filter(file => fs.statSync(path.join(directory, file)).isFile());
      assert(files.length > 0); assert(fs.readFileSync(path.join(directory, files[0])).length > 0);
      return { name, files: files.length };
    });
    console.log(JSON.stringify({ status: 'Passed', nativeCanvas: true, assets }));
  `
  const result = spawnSync(executablePath, ['-e', program], {
    encoding: 'utf8', timeout: 30_000, windowsHide: true,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', HOODMAGIC_PDF_SMOKE_RESOURCES: resolve(resourcesDirectory) },
    stdio: 'pipe',
  })
  if (result.error || result.status !== 0) throw new Error('Packaged PDF runtime is unavailable: ' + (result.error?.message || result.stderr || result.stdout))
  const evidence = JSON.parse(result.stdout.trim().split(/\r?\n/u).at(-1))
  if (evidence.status !== 'Passed' || !evidence.nativeCanvas) throw new Error('Packaged PDF runtime did not provide valid evidence.')
  return evidence
}
module.exports = { verifyPdfRuntime }
if (require.main === module) console.log(JSON.stringify(verifyPdfRuntime(process.argv[2], process.argv[3]), null, 2))
