import {spawn, spawnSync} from 'node:child_process';
import {mkdirSync, mkdtempSync, rmSync} from 'node:fs';
import {join} from 'node:path';
import {checkRuntime, checkTrustedSource, fixtureDir, repo, requireWindows, verifyChildDirectory} from './paths.mjs';

requireWindows();
if (process.argv.length !== 2) throw new Error('No source, dependency or output parameters are accepted.');
checkTrustedSource();
checkRuntime();
const scratchParent = join(repo, 'tmp', 'remotion-fixture');
const outputParent = join(repo, 'output', 'remotion-fixture');
for (const path of [scratchParent, outputParent]) mkdirSync(path, {recursive: true});
const scratch = verifyChildDirectory(mkdtempSync(join(scratchParent, '离线 验证-')), scratchParent);
const output = verifyChildDirectory(mkdtempSync(join(outputParent, '离线 验证-')), outputParent);
const systemRoot = process.env.SystemRoot;
const isolated = {
  SystemRoot: systemRoot,
  windir: systemRoot,
  ComSpec: join(systemRoot, 'System32', 'cmd.exe'),
  PATH: `${join(systemRoot, 'System32')};${systemRoot}`,
};
for (const name of ['TEMP', 'TMP', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA']) {
  isolated[name] = join(scratch, name);
  mkdirSync(isolated[name]);
}
const worker = spawn(process.execPath, [join(fixtureDir, 'verify-worker.mjs'), scratch, output], {
  cwd: fixtureDir,
  env: isolated,
  stdio: 'inherit',
  windowsHide: true,
});
let stopped = false;
function stop(reason) {
  if (stopped || !worker.pid) return;
  stopped = true;
  console.error(`Stopping trusted fixture (${reason}).`);
  const result = spawnSync(join(systemRoot, 'System32', 'taskkill.exe'), ['/PID', String(worker.pid), '/T', '/F'], {
    windowsHide: true, stdio: 'inherit',
  });
  if (result.status !== 0) console.error('Process-tree cleanup was not confirmed.');
}
const timeout = setTimeout(() => stop('240 s deadline'), 240_000);
const interrupt = () => stop('Ctrl+C');
process.on('SIGINT', interrupt);
try {
  const {code, signal} = await new Promise((resolve, reject) => {
    worker.once('error', reject);
    worker.once('exit', (code, signal) => resolve({code, signal}));
  });
  if (stopped || code !== 0) {
    console.error(`Verification failed (worker exit=${code}, signal=${signal}); scratch retained at ${scratch} and evidence (if any) at ${output}`);
    process.exitCode = 1;
  } else {
    rmSync(verifyChildDirectory(scratch, scratchParent), {recursive: true, force: true, maxRetries: 4, retryDelay: 100});
    console.log(`Evidence: ${output}`);
  }
} finally {
  clearTimeout(timeout);
  process.off('SIGINT', interrupt);
}
