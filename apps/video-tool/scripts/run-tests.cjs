'use strict'

const { spawn } = require('node:child_process')
const { createRequire } = require('node:module')
const { constants } = require('node:os')
const path = require('node:path')

function parseShardCount(value) {
  if (value === undefined) return null
  if (!/^(?:[2-9]|1[0-6])$/.test(value)) {
    throw new Error('HOODMAGIC_TEST_SHARDS must be an integer from 2 to 16.')
  }
  return Number(value)
}

function planRuns(cliArgs, shardValue) {
  const shardCount = parseShardCount(shardValue)
  if (shardCount === null) return [{ shard: null, args: ['run', ...cliArgs] }]
  if (cliArgs.some(arg => arg === '--shard' || arg.startsWith('--shard='))) {
    throw new Error('Pass either HOODMAGIC_TEST_SHARDS or --shard, not both.')
  }
  return Array.from({ length: shardCount }, (_, index) => {
    const shard = `${index + 1}/${shardCount}`
    return { shard, args: ['run', `--shard=${shard}`, ...cliArgs] }
  })
}

function resolveVitestBin() {
  const localRequire = createRequire(__filename)
  const packagePath = localRequire.resolve('vitest/package.json')
  const manifest = localRequire(packagePath)
  const bin = typeof manifest.bin === 'string' ? manifest.bin : manifest.bin?.vitest
  if (typeof bin !== 'string') throw new Error('The installed Vitest package has no CLI entry point.')
  return localRequire.resolve(path.resolve(path.dirname(packagePath), bin))
}

function signalExitCode(signal) {
  return 128 + (constants.signals[signal] || 1)
}

function waitForChild(child) {
  return new Promise(resolve => {
    const finish = outcome => {
      child.removeListener('error', onError)
      child.removeListener('close', onClose)
      resolve(outcome)
    }
    const onError = error => finish({ code: 1, signal: null, error })
    const onClose = (code, signal) => finish({ code, signal: signal || null })
    child.once('error', onError)
    child.once('close', onClose)
  })
}

async function runTestProcesses({
  runs,
  vitestBin,
  nodePath = process.execPath,
  cwd = process.cwd(),
  env = process.env,
  spawnImpl = spawn,
  signalSource = process,
  report = message => process.stdout.write(message),
}) {
  let activeChild = null
  let interruptedSignal = null
  let exitCode = 0
  const outcomes = []
  const forwardSignal = signal => {
    interruptedSignal ||= signal
    if (activeChild) {
      try { activeChild.kill(signal) } catch { /* Preserve the user's interruption. */ }
    }
  }
  const onSigint = () => forwardSignal('SIGINT')
  const onSigterm = () => forwardSignal('SIGTERM')
  signalSource.on('SIGINT', onSigint)
  signalSource.on('SIGTERM', onSigterm)
  try {
    for (const run of runs) {
      if (interruptedSignal) break
      if (run.shard) report(`[HoodMagic tests] shard ${run.shard}\n`)
      let outcome
      try {
        activeChild = spawnImpl(nodePath, [vitestBin, ...run.args], {
          cwd, env, stdio: 'inherit', shell: false, windowsHide: true,
        })
        outcome = await waitForChild(activeChild)
      } catch (error) {
        outcome = { code: 1, signal: null, error }
      } finally {
        activeChild = null
      }
      const runExitCode = outcome.signal
        ? signalExitCode(outcome.signal)
        : Number.isInteger(outcome.code) && outcome.code !== 0 ? outcome.code : outcome.code === 0 ? 0 : 1
      outcomes.push({ shard: run.shard, ...outcome, exitCode: runExitCode })
      if (exitCode === 0 && runExitCode !== 0) exitCode = runExitCode
      if (run.shard) {
        report(`[HoodMagic tests] shard ${run.shard} finished: code=${outcome.code ?? 'null'} signal=${outcome.signal || 'none'} exit=${runExitCode}\n`)
      }
    }
  } finally {
    signalSource.removeListener('SIGINT', onSigint)
    signalSource.removeListener('SIGTERM', onSigterm)
  }
  if (runs.some(run => run.shard)) {
    report(`[HoodMagic tests] summary: planned=${runs.length} completed=${outcomes.length} failed=${outcomes.filter(outcome => outcome.exitCode !== 0).length} interrupted=${interruptedSignal || 'none'}\n`)
  }
  return {
    exitCode: interruptedSignal ? signalExitCode(interruptedSignal) : exitCode,
    interruptedSignal,
    outcomes,
  }
}

async function main() {
  let runs
  try {
    runs = planRuns(process.argv.slice(2), process.env.HOODMAGIC_TEST_SHARDS)
  } catch (error) {
    process.stderr.write(`${error.message}\n`)
    process.exitCode = 2
    return
  }
  const result = await runTestProcesses({ runs, vitestBin: resolveVitestBin() })
  process.exitCode = result.exitCode
}

if (require.main === module) {
  main().catch(error => {
    process.stderr.write(`${error.message}\n`)
    process.exitCode = 1
  })
}

module.exports = { parseShardCount, planRuns, resolveVitestBin, runTestProcesses, signalExitCode }
