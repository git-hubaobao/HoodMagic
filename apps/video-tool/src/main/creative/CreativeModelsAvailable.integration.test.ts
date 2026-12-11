import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { ProviderRuntimeCatalogPublicDto } from '../../shared/providerConfigurationV5Contracts'
import { validateNativeChatCanvasResult } from './tools/NativeChatCanvasResultSchemas'
import { createNativeTextVideoAudioChainFixture } from './tools/NativeTextVideoAudioChainFixture'

const output = resolve('../../output/creative-assistant-ux-2026-11-09/native-tools-2026-11-12/native/model-catalog')
const parameterKeys = (value: unknown): string[] => {
  if (!value || typeof value !== 'object') return []
  if (Array.isArray(value)) return value.flatMap(parameterKeys)
  return Object.entries(value).flatMap(([key, item]) => key === 'key' && typeof item === 'string' ? [item] : parameterKeys(item))
}

describe('production models_available transport keeps declared parameter identities', () => {
  it('returns the real configured native catalog through the business journal and closed result projection, preserving control keys and excluding added credentials', async () => {
    const f = await createNativeTextVideoAudioChainFixture()
    try {
      const catalog = await f.configuration.listRendererGenerationRuntimeCatalog()
      const keys = parameterKeys(catalog)
      expect(keys).toContain('speed')
      expect(keys).toContain('format')
      const before = { text: f.submissions.length, audio: f.audioSubmissions.length, video: f.videoRequests.length }
      const receipt = await f.execute('models_available', {}, 'exact-model-catalog-read')
      expect(receipt).toMatchObject({ phase: 'completed', effect: 'none', execution: 'succeeded', artifacts: [], delivery: 'not_required' })
      expect(receipt.result).toEqual(catalog)
      validateNativeChatCanvasResult('models_available', receipt.result)
      expect(parameterKeys(receipt.result)).toEqual(keys)
      expect(await f.execute('models_available', {}, receipt.operationId)).toEqual(receipt)
      expect((await f.projects.get('operation', receipt.operationId))?.value.phase).toBe('completed')

      // This boundary must project declared public fields positively. A raw
      // native `key` name is not sufficient to classify a value as a secret.
      const originalRead = f.ports.listProviderRuntimeCatalog!
      f.ports.listProviderRuntimeCatalog = vi.fn(async () => ({ ...catalog,
        apiKey: 'test-native-model-catalog-projection-only',
        models: catalog.models.map(model => ({ ...model, credential: 'test-native-model-private-only',
          capabilities: { ...model.capabilities, privateEndpoint: 'https://private.example.test' } })),
      }) as ProviderRuntimeCatalogPublicDto)
      const projected = await f.execute('models_available', {}, 'model-catalog-closed-public-projection')
      f.ports.listProviderRuntimeCatalog = originalRead
      expect(projected.result).toEqual(catalog)
      expect(JSON.stringify(projected)).not.toMatch(/apiKey|credential|privateEndpoint|private\.example/u)
      validateNativeChatCanvasResult('models_available', projected.result)
      expect({ text: f.submissions.length, audio: f.audioSubmissions.length, video: f.videoRequests.length }).toEqual(before)
      expect(f.f.notCalled).not.toHaveBeenCalled()
      await mkdir(output, { recursive: true })
      await writeFile(join(output, 'production-native-catalog-proof.json'), JSON.stringify({ status: 'Passed',
        boundary: { deterministicNativeMain: 'Passed', productionElectronMain: 'Unrun', packagedUi: 'Unrun', autonomousRealModel: 'Unrun', realMediaSupplier: 'Unrun' },
        profileDirectory: f.f.root, parameterKeys: keys, receipt, projected, generationRequestsBefore: before,
        generationRequestsAfter: { text: f.submissions.length, audio: f.audioSubmissions.length, video: f.videoRequests.length },
      }, null, 2))
    } catch (error) {
      await mkdir(output, { recursive: true })
      await writeFile(join(output, `failure-${Date.now()}.json`), JSON.stringify({ status: 'Failed', error: String(error), stack: error instanceof Error ? error.stack : undefined, profileDirectory: f.f.root }, null, 2))
      throw error
    } finally { await f.close() }
  }, 60000)
})
