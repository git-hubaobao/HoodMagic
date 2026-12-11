import {createHash} from 'node:crypto';
import {readFileSync, realpathSync, statSync} from 'node:fs';
import {dirname, isAbsolute, join, relative, resolve, sep} from 'node:path';
import {fileURLToPath} from 'node:url';

export const fixtureDir = dirname(fileURLToPath(import.meta.url));
export const repo = resolve(fixtureDir, '..', '..');
export const chromeVersion = '157.0.8080.0';
const browserSha256 = 'c4d6a64a7af8db5081de3d66bd6957b8999b08064ce8254bb4f99d33d9170e3c';
export const chromeDir = join(fixtureDir, 'node_modules', '.remotion', 'chrome-headless-shell');
export const browserExecutable = join(chromeDir, 'win64', 'chrome-headless-shell-win64', 'chrome-headless-shell.exe');
export const binariesDirectory = join(fixtureDir, 'node_modules', '@remotion', 'compositor-win32-x64-msvc');

export function requireWindows() {
  if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('Run this fixture on Windows x64.');
}

export function checkRuntime({browser = browserExecutable} = {}) {
  if (!statSync(browser, {throwIfNoEntry: false})?.isFile()) {
    throw new Error('Missing repo-local Headless Shell. Run npm run prepare:browser explicitly while online. No download attempted.');
  }
  if (readFileSync(join(chromeDir, 'VERSION'), 'utf8').trim() !== chromeVersion) throw new Error(`Expected Headless Shell ${chromeVersion}. No download attempted.`);
  if (sha256(readFileSync(browser)) !== browserSha256) throw new Error('Headless Shell executable hash mismatch. No download attempted.');
  checkCompositor();
}

export function checkCompositor(compositor = binariesDirectory) {
  for (const name of ['remotion.exe', 'ffmpeg.exe', 'ffprobe.exe', 'avcodec-61.dll']) {
    if (!statSync(join(compositor, name), {throwIfNoEntry: false})?.isFile()) {
      throw new Error(`Missing offline compositor file ${name}; restore the pinned Windows npm dependencies. No download attempted.`);
    }
  }
}

export function verifyChildDirectory(child, parent) {
  // Use an absolute, resolved target, not a string prefix or a caller-supplied junction.
  const realChild = realpathSync(child);
  const within = relative(resolve(parent), realChild);
  if (!within || within === '..' || within.startsWith('..' + sep) || isAbsolute(within)) {
    throw new Error('Fixture path is outside its intended repository directory: ' + realChild);
  }
  return realChild;
}

export function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

export function checkTrustedSource(read = (path) => readFileSync(join(fixtureDir, path), 'utf8')) {
  // Review and update these pins together with the fixed checked-in sources. Normalise Git CRLF.
  const pins = {
    "composition.tsx": "db0d82d736a50ad18eb754ebb23674034b51cb2a921b0ab8c19a0ce08ea138ef",
    "fixture.tsx": "cccd97a216b86ca4282b93df0e63ddfb9e0b3027009025e4d7859a690431e415",
    "player.tsx": "bbb3c23c96aa7f61dfca7722309425ee16f1cbdda1fb5c6aab38055190c78b4f",
    "player.html": "02986495497a880b92d4d62c450bd17e4f08c0a8d8b480f875084772333596b8",
    "public/fixture-mark.svg": "03cc3918488d86d3aac5baba6822713fb9346c51657f0954bd2d817fb034bbac"
  };
  for (const [file, hash] of Object.entries(pins)) {
    if (sha256(read(file).replaceAll('\r\n', '\n')) !== hash) throw new Error(`Not the reviewed trusted fixture: ${file}`);
  }
}
