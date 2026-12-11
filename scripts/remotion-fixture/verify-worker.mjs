import assert from 'node:assert/strict';
import {copyFile, mkdir, readdir, readFile, rename, writeFile} from 'node:fs/promises';
import {Socket} from 'node:net';
import {join} from 'node:path';
import {binariesDirectory, browserExecutable, checkTrustedSource, chromeVersion, fixtureDir, repo, sha256, verifyChildDirectory} from './paths.mjs';
import {installLoopbackGuard, serve} from './loopback.mjs';
import {expectedVideo, fixedFrames, verifyPngs, verifyVideo} from './media-check.mjs';

const [, , scratchArg, outputArg] = process.argv;
const scratch = verifyChildDirectory(scratchArg, join(repo, 'tmp', 'remotion-fixture'));
const output = verifyChildDirectory(outputArg, join(repo, 'output', 'remotion-fixture'));
checkTrustedSource();
const denied = installLoopbackGuard();
assert.throws(() => new Socket().connect({host: 'offline-probe.invalid', port: 443}), /refused non-loopback/);
assert.equal(denied.pop(), 'offline-probe.invalid');
// Import after installing the trusted-runner guard; the only allowed bootstrap is prepare-browser.mjs.
const [{build}, {chromium}, {bundle}, renderer] = await Promise.all([
  import('esbuild'), import('playwright-core'), import('@remotion/bundler'), import('@remotion/renderer'),
]);
const compositionId = 'TrustedFixture';
const csp = "default-src 'none'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; font-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const options = {
  browserExecutable,
  onBrowserDownload: () => { throw new Error('Implicit browser download forbidden.'); },
  logLevel: 'warn',
  chromeMode: 'headless-shell',
};

async function verifyPlayer() {
  const root = join(scratch, 'preview');
  await mkdir(root);
  await copyFile(join(fixtureDir, 'player.html'), join(root, 'index.html'));
  await writeFile(join(root, 'fixture-mark.svg'), await readFile(join(fixtureDir, 'public', 'fixture-mark.svg')));
  await build({
    entryPoints: [join(fixtureDir, 'player.tsx')],
    bundle: true, platform: 'browser', outfile: join(root, 'player.js'),
    define: {'process.env.NODE_ENV': '"production"'},
  });
  const server = await serve({root, routes: new Map([['/', 'index.html'], ['/player.js', 'player.js'], ['/fixture-mark.svg', 'fixture-mark.svg']]), csp: `${csp}; script-src 'self'`});
  try {
    const browser = await chromium.launch({
      executablePath: browserExecutable,
      chromiumSandbox: true,
      args: ['--force-color-profile=srgb', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1', '--no-proxy-server'],
    });
    try {
      assert.equal(browser.version(), chromeVersion);
      const context = await browser.newContext({viewport: {width: 320, height: 180}, deviceScaleFactor: 1, serviceWorkers: 'block'});
      const denied = [];
      await context.route('**/*', (route) => {
        const url = new URL(route.request().url());
        if (url.origin === server.url) return route.continue();
        denied.push(url.origin);
        return route.abort('blockedbyclient');
      });
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.goto(server.url);
      await page.waitForFunction(() => window.fixturePlayer && Array.from(document.images).some((img) => img.naturalWidth === 24));
      const playback = page.getByRole('button', {name: 'Play video', exact: true});
      await playback.focus();
      assert.ok(await playback.evaluate((node) => node === document.activeElement), 'Player control accepts keyboard focus');
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => window.fixturePlayer.getCurrentFrame() >= 3);
      await page.evaluate(() => window.fixturePlayer.pause());
      await page.evaluate(() => window.hideFixtureControls());
      await page.getByRole('button', {name: /^(Play|Pause) video$/}).waitFor({state: 'detached'});
      for (const frame of fixedFrames) {
        await page.evaluate((frame) => window.fixturePlayer.seekTo(frame), frame);
        await page.waitForFunction((frame) => window.fixturePlayer.getCurrentFrame() === frame, frame);
        await page.screenshot({path: join(output, `player-${frame}.png`)});
      }
      assert.deepEqual(errors, []);
      assert.deepEqual(denied, []);
      assert.ok(server.requested.has('/fixture-mark.svg'));
      return [...server.requested].sort();
    } finally {
      await browser.close();
    }
  } finally {
    await server.close();
  }
}

async function bundleRoutes(root, path = '') {
  const routes = [];
  for (const entry of await readdir(join(root, path), {withFileTypes: true})) {
    const file = path ? `${path}/${entry.name}` : entry.name;
    if (entry.isDirectory()) routes.push(...await bundleRoutes(root, file));
    else if (entry.isFile()) routes.push([`/${file}`, file]);
    else throw new Error(`Unexpected special file in render bundle: ${file}`);
  }
  return routes;
}

const previewRequests = await verifyPlayer();
console.log('Trusted fixture Player: playback, keyboard focus and frames captured.');
const renderPublic = join(scratch, 'render-public');
await mkdir(renderPublic);
await copyFile(join(fixtureDir, 'public', 'fixture-mark.svg'), join(renderPublic, 'fixture-mark.svg'));
const renderDir = await bundle({
  entryPoint: join(fixtureDir, 'composition.tsx'), rootDir: fixtureDir,
  publicDir: renderPublic, outDir: join(scratch, 'render-bundle'),
  enableCaching: false, askAIEnabled: false, interactivityEnabled: false,
});
const files = await bundleRoutes(renderDir);
const renderServer = await serve({
  root: renderDir, routes: new Map([['/', 'index.html'], ...files]),
  csp: `${csp}; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; worker-src 'self' blob:`,
});
let renderBrowser;
try {
  renderBrowser = await renderer.openBrowser('chrome', options);
  const baseRender = {...options, puppeteerInstance: renderBrowser, serveUrl: renderServer.url, inputProps: {background: '#13243a'}, binariesDirectory, timeoutInMilliseconds: 20_000};
  const composition = await renderer.selectComposition({...baseRender, id: compositionId});
  assert.deepEqual(Object.fromEntries(Object.keys(expectedVideo).map((key) => [key, composition[key]])), expectedVideo);
  for (const frame of fixedFrames) {
    await renderer.renderStill({...baseRender, composition, frame, output: join(output, `render-${frame}.png`), imageFormat: 'png'});
  }
  await verifyPngs(output);
  const media = {...baseRender, composition, codec: 'h264', pixelFormat: 'yuv420p', colorSpace: 'bt709', imageFormat: 'png', concurrency: 1, muted: true, licenseKey: null};
  const cancelledPath = join(scratch, 'cancelled-attempt.mp4');
  const signal = renderer.makeCancelSignal();
  let renderStarted = false;
  await assert.rejects(renderer.renderMedia({
    ...media, outputLocation: cancelledPath, cancelSignal: signal.cancelSignal,
    onStart: () => { renderStarted = true; signal.cancel(); },
  }), /renderMedia\(\) got cancelled/);
  assert.equal(renderStarted, true);
  const pending = join(scratch, 'pending.mp4');
  await renderer.renderMedia({...media, outputLocation: pending});
  const video = await verifyVideo(pending, scratch);
  assert.ok([...renderServer.requested].some((path) => path.endsWith('/fixture-mark.svg')));
  assert.deepEqual(denied, [], 'no unexpected attempts to use non-loopback Node sockets');
  await rename(pending, join(output, 'trusted-fixture.mp4'));
  await writeFile(join(output, 'evidence.json'), `${JSON.stringify({
    runtime: {node: process.version, browser: chromeVersion, browserSha256: sha256(await readFile(browserExecutable)), remotion: '4.0.534'},
    playerKeyboardPlayback: true, matchingPngFrames: fixedFrames, decodedMp4Frames: fixedFrames,
    cancellation: 'render started and rejected as cancelled; no publication',
    network: {nodeOutbound: 'loopback-only guard', previewRequests, renderRequests: [...renderServer.requested].sort(), osOfflineAndSandboxVerified: false},
    video,
  }, null, 2)}\n`);
  console.log(JSON.stringify(video));
} finally {
  try {
    await renderBrowser?.close({silent: false});
  } finally {
    await renderServer.close();
  }
}
