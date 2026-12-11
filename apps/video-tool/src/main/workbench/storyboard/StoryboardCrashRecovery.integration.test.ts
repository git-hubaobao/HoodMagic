import { spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const vitestRequire = createRequire(require.resolve('vitest/package.json'))
const runner = join(dirname(vitestRequire.resolve('vite-node/package.json')), 'vite-node.mjs')
const worker = resolve('src/test-support/storyboardCrashWorker.ts')

// Each child only self-exits at a bounded, durable test checkpoint. Keep failed profiles
// and reports under tmp/main-tests for diagnosis; never inspect production profiles.
describe('SB42/SB47 real subprocess crash recovery', () => {
  it.each(['prepared', 'submission_unknown', 'accepted', 'artifact', 'candidate', 'adopted', 'edited', 'graph', 'migration'])(
    'reopens the same isolated disk profile after abrupt %s exit without duplicate calls or nodes',
    async (stage) => {
      const root = resolve('..', '..', 'tmp', 'main-tests')
      await mkdir(root, { recursive: true })
      const directory = await mkdtemp(join(root, 'storyboard-crash-' + stage + '-'))
      await writeFile(join(directory, '.storyboard-crash-fixture'), 'Owned disposable acceptance fixture')
      const run = (action: string) =>
        spawnSync(process.execPath, [runner, worker, stage, action, directory], {
          cwd: process.cwd(),
          env: { ...process.env, NODE_OPTIONS: '' },
          windowsHide: true,
          encoding: 'utf8',
          timeout: 45_000,
          maxBuffer: 2 * 1024 * 1024,
        })
      const crash = run('crash')
      await writeFile(join(directory, 'crash.log'), crash.stdout + crash.stderr)
      expect(crash.error, directory + ': ' + crash.stderr).toBeUndefined()
      expect(crash.status, directory + ': ' + crash.stdout + crash.stderr).toBe(74)
      const reopened = run('recover')
      await writeFile(join(directory, 'recover.log'), reopened.stdout + reopened.stderr)
      expect(reopened.error, directory + ': ' + reopened.stderr).toBeUndefined()
      expect(reopened.status, directory + ': ' + reopened.stdout + reopened.stderr).toBe(0)
      const report = JSON.parse(await readFile(join(directory, 'report.json'), 'utf8'))
      console.log('STORYBOARD_CRASH_EVIDENCE ' + JSON.stringify({ directory, ...report }))
      if (stage === 'prepared' || stage === 'submission_unknown') {
        expect(report).toMatchObject({
          state: 'failed',
          originalProviderCalls: 0,
          explicitNewCommandAccepted: true,
          lookupFailurePreservedState: true,
          repeatedInitialize: true,
        })
      }
      if (['artifact', 'candidate', 'adopted'].includes(stage)) {
        expect(report).toMatchObject({
          state: 'succeeded',
          providerCalls: 1,
          runs: 1,
          artifacts: 1,
          valueRevision: 2,
          automaticPlacements: 1,
          directResultPreservedBeforeAdopt: true,
          artifactVersionCount: 1,
          bodyVersionCount: 2,
          savedCandidateReadable: true,
          candidatePreservedBeforeAdopt: true,
          explicitAdoption: true,
          adoptedHistoryReadable: true,
          adoptionCommandReplays: 3,
          coldAdoptionReplay: true,
          foreignKeys: 'passed',
        })
        expect(report.versions).toHaveLength(1)
      }
      if (stage === 'edited') {
        expect(report).toMatchObject({ state: 'succeeded', providerCalls: 1, runs: 1, artifacts: 1, valueRevision: 1, automaticPlacements: 0, editConflictProtected: true, lateResultHistoryOnly: true, artifactVersionCount: 1, foreignKeys: 'passed' })
        expect(report.versions).toHaveLength(1)
      }
    },
    120_000,
  )
})
