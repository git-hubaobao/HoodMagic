import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import test from 'node:test';
import {checkCompositor, checkRuntime, checkTrustedSource, fixtureDir, repo, verifyChildDirectory} from './paths.mjs';
import {serve} from './loopback.mjs';

test('only pinned fixture inputs are accepted; editing source is not a supported execution path', () => {
  checkTrustedSource();
  assert.throws(() => checkTrustedSource((path) => {
    const content = readFileSync(join(fixtureDir, path), 'utf8');
    return path === 'fixture.tsx' ? `${content}\n// changed` : content;
  }), /Not the reviewed trusted fixture: fixture\.tsx/);
});

test('missing browser is actionable and fails before launching or downloading', () => {
  assert.throws(() => checkRuntime({browser: join(fixtureDir, 'missing-runtime.exe')}), /Missing repo-local Headless Shell.*No download attempted/);
});

test('missing Windows compositor is rejected without attempting a download', () => {
  assert.throws(() => checkCompositor(join(fixtureDir, 'missing-compositor')), /Missing offline compositor file.*No download attempted/);
});

test('fixture paths cannot target another directory for cleanup or output', () => {
  assert.equal(verifyChildDirectory(fixtureDir, repo), fixtureDir);
  assert.throws(() => verifyChildDirectory(repo, fixtureDir), /outside its intended repository directory/);
});

test('loopback server serves explicit paths only, rejects writes, never exposes a workspace root', async () => {
  const server = await serve({root: fixtureDir, routes: new Map([['/', 'player.html']]), csp: "default-src 'none'"});
  try {
    const response = await fetch(server.url);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-security-policy'), "default-src 'none'");
    assert.equal((await fetch(`${server.url}/package.json`)).status, 404);
    assert.equal((await fetch(`${server.url}/..%2F..%2FREADME.md`)).status, 404);
    assert.equal((await fetch(server.url, {method: 'POST'})).status, 405);
  } finally {
    await server.close();
  }
});
