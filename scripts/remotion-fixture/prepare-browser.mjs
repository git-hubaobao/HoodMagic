import {ensureBrowser} from '@remotion/renderer';
import {browserExecutable, checkRuntime, fixtureDir, requireWindows} from './paths.mjs';
import {realpathSync} from 'node:fs';

requireWindows();
process.chdir(fixtureDir);
// This is the only step allowed to download Chromium, and must be invoked explicitly.
const browser = await ensureBrowser({chromeMode: 'headless-shell'});
if (!('path' in browser) || realpathSync(browser.path) !== realpathSync(browserExecutable)) {
  throw new Error('Remotion did not prepare the expected repo-local Headless Shell.');
}
checkRuntime();
console.log(browser.path);
