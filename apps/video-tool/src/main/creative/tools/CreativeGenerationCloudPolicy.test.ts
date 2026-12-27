import { describe, expect, it, vi } from 'vitest'
import type { MainCoreRuntime } from '../../bootstrap/MainCoreRuntime'
import type { MainWorkflowRuntime } from '../../bootstrap/MainWorkflowRuntime'
import type { CreativeProjectService } from '../CreativeProjectService'
import { CreativeGenerationCloudPolicy, requiresCreativeCloudUpload } from './CreativeGenerationCloudPolicy'
import { CreativeBusinessTools } from './CreativeBusinessTools'

const scope = { projectId: 'parent', sessionId: 'assistant', operationId: 'submit-once' }
describe('Main project cloud transfer admission', () => {
  it('checks the effective compiled snapshot, allowing text-only rows and empty frame slots while protecting real retained media', async () => {
    const getGrant = vi.fn(async () => null)
    const resolveRuntimeBinding = vi.fn(async () => ({ adapterId: 'volcengine.seedance', endpointSchemaId: 'endpoint.volcengine-ark.v1', upstreamModel: 'seedance' }))
    const policy = new CreativeGenerationCloudPolicy({
      core: { getMediaConfigurationV5Service: () => ({ resolveRuntimeBinding }) } as unknown as MainCoreRuntime,
      workflows: { getWorkflowRepository: () => { throw Error('Raw graph containers are not execution references.') } } as unknown as MainWorkflowRuntime,
      projects: { get: getGrant } as unknown as CreativeProjectService,
    })
    const effective = { kind: 'video' as const, modelConfigId: 'native-effective-model', hasReferences: false, hasVideoReferences: false }
    await expect(policy.authorizePrepared(effective, scope)).resolves.toBeUndefined()
    expect(resolveRuntimeBinding).not.toHaveBeenCalled()
    expect(getGrant).not.toHaveBeenCalled()
    await expect(policy.authorizePrepared({ ...effective, hasReferences: true }, scope)).rejects.toMatchObject({ code: 'creative_cloud_upload_denied' })
    expect(resolveRuntimeBinding).toHaveBeenLastCalledWith('native-effective-model', 'video')
    // Canvas admission is intentionally deferred until native start has compiled
    // its exact snapshot. The raw request cannot declare its own references.
    await expect(policy.authorize('canvas_generate', { workflowId: 'canvas', nodeId: 'shot', expectedWorkflowRevision: 12 }, scope)).resolves.toBeUndefined()
    expect(getGrant).toHaveBeenCalledTimes(1)
  })
  it('distinguishes native binary protocols from real object-storage upload paths', () => {
    const candidate = { kind: 'image' as const, modelConfigId: 'model', hasReferences: true, hasVideoReferences: false }
    const binding = { adapterId: 'openai.images', endpointSchemaId: 'endpoint.openai-compatible.v1', upstreamModel: 'gpt-image-2' }
    expect(requiresCreativeCloudUpload(candidate, binding)).toBe(false)
    expect(requiresCreativeCloudUpload(candidate, { ...binding, adapterId: 'google.gemini-images' })).toBe(false)
    expect(requiresCreativeCloudUpload(candidate, { ...binding, adapterId: 'volcengine.ark-images' })).toBe(true)
    expect(requiresCreativeCloudUpload(candidate, { ...binding, adapterId: 'volcengine.ark-images', endpointSchemaId: 'endpoint.volcengine-ark.v1' })).toBe(false)
    expect(requiresCreativeCloudUpload({ ...candidate, kind: 'video' }, { ...binding, adapterId: 'google.veo' })).toBe(false)
    expect(requiresCreativeCloudUpload({ ...candidate, kind: 'video' }, { ...binding, adapterId: 'volcengine.seedance' })).toBe(true)
    expect(requiresCreativeCloudUpload({ ...candidate, kind: 'audio' }, binding)).toBe(false)
    expect(requiresCreativeCloudUpload({ ...candidate, kind: 'audio', hasVideoReferences: true }, binding)).toBe(true)
    expect(requiresCreativeCloudUpload({ ...candidate, kind: 'video', hasReferences: false }, binding)).toBe(false)
  })
  it('rejects legacy tools before authorization, uploads, submission or journal writes', async () => {
    const submit = vi.fn(), upload = vi.fn(), authorize = vi.fn(), run = vi.fn()
    const ports = { authorizeGenerationCloudTransfer: upload, submitChatAudio: submit, submitChatImage: submit, submitChatVideo: submit }
    const tools = new CreativeBusinessTools({ ports, authorize, journal: { run } })
    expect(tools.catalog().some(tool => tool.name.startsWith('chat_'))).toBe(false)
    for (const name of ['chat_image_generate', 'chat_video_generate', 'chat_audio_generate', 'chat_text_generate']) {
      await expect(tools.execute(name, { workspaceItemId: 'chat' }, scope)).rejects.toMatchObject({ code: 'creative_tool_unavailable' })
    }
    for (const fn of [submit, upload, authorize, run]) expect(fn).not.toHaveBeenCalled()
  })
})
