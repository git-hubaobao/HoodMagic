import { mkdir, mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'

import type { GenerationExecutor } from '@hoodmagic/generation-core'
import type { ProviderStreamingHttpClient } from '@hoodmagic/video-core'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { AudioArtifactStore } from './AudioArtifactStore'
import { registerAudioGenerationRuntime } from './registerAudioGenerationRuntime'

const temporaryDirectories: string[] = []
const registrationSource = await readFile(new URL('./registerAudioGenerationRuntime.ts', import.meta.url), 'utf8')
const temporaryDirectory = async (prefix: string): Promise<string> => {
  const root = join(process.cwd(), '..', '..', 'tmp')
  await mkdir(root, { recursive: true })
  return mkdtemp(join(root, prefix))
}

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((path) => rm(path, { force: true, recursive: true })))
})

describe('registerAudioGenerationRuntime', () => {
  it('registers only the V5 Volcengine Seed Audio adapter contract', () => {
    expect(registrationSource).toContain("adapterId: 'volcengine.seed-audio'")
    expect(registrationSource).toContain('contractVersion: 1')
    expect(registrationSource).not.toContain('LegacyOpenAiSpeechAdapter')
    expect(registrationSource).not.toContain('UnavailableAudioProviderAdapter')
    expect(registrationSource).not.toContain('openai-speech')
    expect(registrationSource).not.toContain('hoodmagic-speech')
    expect(registrationSource).not.toContain('volcengine-audio-generation')
  })

  it('registers one executor and reconciles abandoned audio temp files before run recovery', async () => {
    const root = await temporaryDirectory('hoodmagic-audio-registration-')
    temporaryDirectories.push(root)
    const artifactStore = new AudioArtifactStore(root)
    const staged = await artifactStore.createStagedSink({
      artifactId: 'audio-abandoned',
      runId: 'run-abandoned',
      format: 'mp3',
      correlationId: 'registration-test',
      createdAt: '2026-07-28T00:00:00.000Z',
    })
    await staged.write(Buffer.from([0xff, 0xfb, 0x90, 0x64]))
    await staged.close()
    const executors: GenerationExecutor<unknown>[] = []
    const hooks: Array<() => Promise<void>> = []
    const httpClient: ProviderStreamingHttpClient = {
      request: vi.fn(async () => {
        throw new Error('not used')
      }),
      stream: vi.fn(async () => {
        throw new Error('not used')
      }),
    }

    const executor = registerAudioGenerationRuntime({
      host: {
        registerExecutor: (candidate) => executors.push(candidate),
        registerPreRecoveryHook: (hook) => hooks.push(hook),
      },
      httpClient,
      artifactStore,
      resolveRuntimeBinding: async () => {
        throw new Error('not used')
      },
    })

    expect(executors).toEqual([executor])
    expect(hooks).toHaveLength(1)
    await hooks[0]?.()
    expect(await readdir(join(root, 'tmp'))).toEqual([])
  })
})
