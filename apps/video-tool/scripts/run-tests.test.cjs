'use strict'

const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const fs = require('node:fs')
const { test } = require('node:test')
const { parseShardCount, planRuns, resolveVitestBin, runTestProcesses } = require('./run-tests.cjs')

function fakeProcesses(results, signalSource = new EventEmitter()) {
  const calls = []
  let active = 0
  let maxActive = 0
  const spawnImpl = (command, args, options) => {
    const result = results[calls.length]
    calls.push({ command, args, options })
    if (result?.throw) throw result.throw
    const child = new EventEmitter()
    child.kill = signal => {
      calls.at(-1).killedWith = signal
      queueMicrotask(() => { active -= 1; child.emit('close', null, signal) })
      return true
    }
    active += 1
    maxActive = Math.max(maxActive, active)
    queueMicrotask(() => {
      if (result?.interrupt) {
        signalSource.emit(result.interrupt)
      } else {
        active -= 1
        if (result?.error) child.emit('error', result.error)
        child.emit('close', result?.code ?? 0, result?.signal ?? null)
      }
    })
    return child
  }
  return { calls, spawnImpl, signalSource, maxActive: () => maxActive }
}

function execute(runs, fakes, overrides = {}) {
  return runTestProcesses({
    runs,
    vitestBin: 'C:/installed/vitest/vitest.mjs',
    nodePath: 'C:/runtime/node.exe',
    cwd: 'C:/project/apps/video-tool',
    env: { TEST_VALUE: 'inherited' },
    report: () => {},
    ...fakes,
    ...overrides,
  })
}

test('without the environment setting, preserves vitest run and every CLI argument', () => {
  const args = ['src/example.test.ts', '--maxWorkers=1', '--shard', '1/3', '--reporter=json']
  assert.deepEqual(planRuns(args, undefined), [{ shard: null, args: ['run', ...args] }])
  assert.equal(parseShardCount(undefined), null)
})

test('accepts only explicit integer shard counts from 2 through 16', () => {
  for (let count = 2; count <= 16; count += 1) assert.equal(parseShardCount(String(count)), count)
  for (const value of ['', '1', '0', '17', '-2', '2.0', '02', '2.5', ' 2', '2 ', 'true']) {
    assert.throws(() => parseShardCount(value), /integer from 2 to 16/)
  }
})

test('plans exactly one native invocation for every shard while preserving CLI arguments', () => {
  for (let count = 2; count <= 16; count += 1) {
    const runs = planRuns(['--maxWorkers=1', 'src/with space.test.ts'], String(count))
    assert.equal(runs.length, count)
    assert.deepEqual(runs, Array.from({ length: count }, (_, index) => ({
      shard: `${index + 1}/${count}`,
      args: ['run', `--shard=${index + 1}/${count}`, '--maxWorkers=1', 'src/with space.test.ts'],
    })))
  }
})

test('inserts the shard option before an original positional-argument separator', () => {
  assert.deepEqual(planRuns(['--', 'src/example.test.ts'], '2')[0].args,
    ['run', '--shard=1/2', '--', 'src/example.test.ts'])
})

test('rejects conflicting native shard arguments only when environment sharding is enabled', () => {
  for (const args of [['--shard=1/2'], ['--shard', '1/2']]) {
    assert.throws(() => planRuns(args, '2'), /not both/)
    assert.deepEqual(planRuns(args, undefined)[0].args, ['run', ...args])
  }
})

test('resolves the actual installed Vitest CLI through package resolution', () => {
  const bin = resolveVitestBin()
  assert.match(bin, /vitest\.mjs$/)
  assert.equal(fs.statSync(bin).isFile(), true)
})

test('runs all shards sequentially with inherited IO and no shell', async () => {
  const fakes = fakeProcesses([{ code: 0 }, { code: 0 }, { code: 0 }])
  const reports = []
  const result = await execute(planRuns(['--maxWorkers=1'], '3'), fakes, { report: text => reports.push(text) })
  assert.equal(result.exitCode, 0)
  assert.equal(result.outcomes.length, 3)
  assert.equal(fakes.maxActive(), 1)
  assert.deepEqual(fakes.calls.map(call => call.args[2]), ['--shard=1/3', '--shard=2/3', '--shard=3/3'])
  assert.deepEqual(reports, [
    '[HoodMagic tests] shard 1/3\n',
    '[HoodMagic tests] shard 1/3 finished: code=0 signal=none exit=0\n',
    '[HoodMagic tests] shard 2/3\n',
    '[HoodMagic tests] shard 2/3 finished: code=0 signal=none exit=0\n',
    '[HoodMagic tests] shard 3/3\n',
    '[HoodMagic tests] shard 3/3 finished: code=0 signal=none exit=0\n',
    '[HoodMagic tests] summary: planned=3 completed=3 failed=0 interrupted=none\n',
  ])
  for (const call of fakes.calls) {
    assert.equal(call.command, 'C:/runtime/node.exe')
    assert.equal(call.args[0], 'C:/installed/vitest/vitest.mjs')
    assert.deepEqual(call.options, {
      cwd: 'C:/project/apps/video-tool', env: { TEST_VALUE: 'inherited' },
      stdio: 'inherit', shell: false, windowsHide: true,
    })
  }
  assert.equal(fakes.signalSource.listenerCount('SIGINT'), 0)
  assert.equal(fakes.signalSource.listenerCount('SIGTERM'), 0)
})

test('default mode starts one unchanged command without shard progress output', async () => {
  const fakes = fakeProcesses([{ code: 0 }])
  const reports = []
  const result = await execute(planRuns(['--help'], undefined), fakes, { report: text => reports.push(text) })
  assert.equal(result.exitCode, 0)
  assert.deepEqual(fakes.calls[0].args, ['C:/installed/vitest/vitest.mjs', 'run', '--help'])
  assert.deepEqual(reports, [])
})

test('continues after failures without retries and preserves the first failing exit code', async () => {
  const fakes = fakeProcesses([{ code: 5 }, { code: 0 }, { code: 2 }])
  const reports = []
  const result = await execute(planRuns([], '3'), fakes, { report: text => reports.push(text) })
  assert.equal(fakes.calls.length, 3)
  assert.equal(result.exitCode, 5)
  assert.deepEqual(result.outcomes.map(outcome => outcome.exitCode), [5, 0, 2])
  assert.equal(reports.at(-1), '[HoodMagic tests] summary: planned=3 completed=3 failed=2 interrupted=none\n')
})

test('collects child signals and spawn errors as failures and still covers remaining shards', async () => {
  const fakes = fakeProcesses([{ signal: 'SIGTERM' }, { error: new Error('spawn failed') }, { throw: new Error('spawn threw') }, { code: 0 }])
  const result = await execute(planRuns([], '4'), fakes)
  assert.equal(result.exitCode, 143)
  assert.equal(fakes.calls.length, 4)
  assert.deepEqual(result.outcomes.map(outcome => outcome.exitCode), [143, 1, 1, 0])
  assert.equal(fakes.signalSource.listenerCount('SIGINT'), 0)
  assert.equal(fakes.signalSource.listenerCount('SIGTERM'), 0)
})

for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143]]) {
  test(`${signal} forwards to the active child, stops scheduling, and preserves interruption status`, async () => {
    const fakes = fakeProcesses([{ code: 0 }, { interrupt: signal }, { code: 0 }])
    const reports = []
    const result = await execute(planRuns([], '3'), fakes, { report: text => reports.push(text) })
    assert.equal(result.exitCode, code)
    assert.equal(result.interruptedSignal, signal)
    assert.equal(fakes.calls.length, 2)
    assert.equal(fakes.calls[1].killedWith, signal)
    assert.equal(fakes.signalSource.listenerCount('SIGINT'), 0)
    assert.equal(fakes.signalSource.listenerCount('SIGTERM'), 0)
    assert.equal(reports.at(-1), `[HoodMagic tests] summary: planned=3 completed=2 failed=1 interrupted=${signal}\n`)
  })
}
