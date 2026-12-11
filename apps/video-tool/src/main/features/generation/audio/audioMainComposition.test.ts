import { readFile } from 'node:fs/promises'

import { describe, expect, it } from 'vitest'

const entrySource = await readFile(new URL('../../../index.ts', import.meta.url), 'utf8')
const coreSource = await readFile(new URL('../../../bootstrap/MainCoreRuntime.ts', import.meta.url), 'utf8')
const coreMediaDependenciesSource = await readFile(
  new URL('../../../bootstrap/MainCoreMediaDependencies.ts', import.meta.url),
  'utf8',
)
const ipcSource = await readFile(new URL('../../../bootstrap/MainIpcComposition.ts', import.meta.url), 'utf8')
const mainSource = [entrySource, coreSource, ipcSource].join('\n')
const compositionSource = await readFile(new URL('./audioGenerationComposition.ts', import.meta.url), 'utf8')
const desktopIpcSource = await readFile(new URL('./registerAudioGenerationDesktopIpc.ts', import.meta.url), 'utf8')
const lifecycleSource = await readFile(
  new URL('../../../bootstrap/MainApplicationLifecycle.ts', import.meta.url),
  'utf8',
)

describe('audio Main composition', () => {
  it('registers the executor and artifact reconciliation before generation recovery', () => {
    const runtimeOffset = lifecycleSource.indexOf('dependencies.initializeAudioRuntime()')
    const recoveryOffset = lifecycleSource.indexOf('await dependencies.recoverDurableGeneration(recoveryMode)')

    expect(runtimeOffset).toBeGreaterThan(-1)
    expect(recoveryOffset).toBeGreaterThan(runtimeOffset)
    expect(compositionSource).toContain('registerAudioGenerationRuntime({')
    expect(compositionSource).toContain('artifactStore,')
    expect(mainSource).not.toContain("from './features/generation/audio/registerAudioGenerationRuntime'")
  })

  it('exposes strict audio lifecycle IPC only after creating the shared facade', () => {
    expect(coreSource).toContain('registerAudioGenerationIpc: () => audioGenerationComposition.registerIpc()')
    expect(ipcSource).toContain('core.registerAudioGenerationIpc()')
    expect(compositionSource).toContain('registerAudioGenerationDesktopIpc(getRuntime(), artifactStore, resolveAssetWaveform)')
    expect(desktopIpcSource).toContain('registerAudioGenerationIpc(runtime, {')
  })

  it('exposes managed audio to the shared controlled media protocol after restart', () => {
    expect(mainSource).toContain('registerManagedMediaArtifactProtocol({')
    expect(mainSource).toContain(
      'resolveFallbackArtifact: (artifactId) => audioGenerationComposition.resolveArtifact(artifactId)',
    )
    expect(compositionSource).toContain("join(options.dataDirectory, 'generated-results', 'audio')")
    expect(compositionSource).toContain('artifactStore.resolve(artifactId)')
    expect(compositionSource).not.toContain("protocol.handle('hoodmagic-media', handler)")
  })

  it('requires an injected V5 Main-only runtime binding without restoring public catalog access', () => {
    expect(compositionSource).toContain('resolveRuntimeBinding?: AudioRuntimeBindingResolver')
    expect(compositionSource).toContain('Audio generation requires a V5 Main-only runtime binding resolver.')
    expect(compositionSource).toContain(
      'audioAdapterModelFromRuntimeBinding(await resolveRuntimeBinding(modelConfigId))',
    )
    expect(compositionSource).not.toContain('listMediaCatalog')
    expect(compositionSource).not.toContain('getMediaProviderCredential')
    expect(compositionSource).not.toContain('baseUrl')
    expect(mainSource).not.toContain('node.data.apiKey')
  })

  it('resolves connected prompt or text-generation output in Main before snapshotting', () => {
    expect(compositionSource).toContain("edge.targetHandle === 'prompt'")
    expect(compositionSource).toContain("source?.type === 'text_generation'")
    expect(compositionSource).toContain('resolveText,')
    expect(mainSource).not.toContain('resolveAudioGenerationText')
  })

  it('keeps the Main entry below its frozen architecture allowance without direct audio wiring fan-out', () => {
    expect(entrySource.split(/\r?\n/u).length).toBeLessThanOrEqual(300)
    expect(entrySource).toContain("from './bootstrap/MainProcessComposition'")
    expect(coreMediaDependenciesSource).toContain("from '../features/generation/audio/audioGenerationComposition'")
    expect(mainSource).not.toContain("from './features/generation/audio/AudioArtifactStore'")
    expect(mainSource).not.toContain("from './features/generation/audio/AudioGenerationRuntime'")
  })
})
