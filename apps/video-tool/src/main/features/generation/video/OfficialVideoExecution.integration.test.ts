import { createAcceptedGenerationRun, type GenerationArtifact, type GenerationRun, type JsonObject } from '@hoodmagic/generation-core'
import { getReviewedVideoModelCapabilities } from '@hoodmagic/video-core'
import type { ProviderHttpClient, ProviderHttpRequest, VideoGenerationRequest, VideoResolution, VideoOperationParameters } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'

// Exercise the complete historical transport matrix below the new-create gate.
// VideoProductExecution.integration.test.ts uses the real gate, including rejection before media resolution.
vi.mock('./VideoCreationAdmission', () => ({ videoCreationDenial: () => undefined, videoSubmissionDenial: () => undefined }))
import { createOfficialVideoTaskService, configureOfficialKlingVideoElements, configureOfficialAnimateAnyoneTemplates, configureOfficialKlingEditSessions } from '../../../bootstrap/OfficialVideoTaskService'
import type { MainOnlyResolvedProviderRuntimeBinding } from '../../../media/mediaConfigurationV5Service'
import { officialVideoCapabilityValues } from '../../../media/registry/officialVideoManifests'
import type { VideoArtifactMaterializer } from './VideoArtifactMaterializer'
import { normalizeVideoGenerationReferences } from './VideoGenerationInputReferences'
import { VideoBoundTaskPreparer } from './VideoBoundTaskPreparer'
import { VideoGenerationExecutor } from './VideoGenerationExecutor'
import { VideoGenerationRequestPreparer, type CanonicalVideoGenerationReference } from './VideoGenerationRequestPreparer'
import { ContractBackedVideoProviderGateway } from './VideoProviderGateway'

const now = '2026-10-16T12:00:00.000Z'
const bytes = 'AAAAAGZ0eXBpc29t'
const hash = 'a'.repeat(64)
const cases: readonly (readonly [string, VideoGenerationRequest['mode'], string, VideoResolution, VideoOperationParameters?])[] = [
  ...['doubao-seedance-2-0-260128','doubao-seedance-2-0-fast-260128','doubao-seedance-2-0-mini-260615'].flatMap(model => [
    [model,'edit','/api/v3/contents/generations/tasks','720p'] as const,
    [model,'extend','/api/v3/contents/generations/tasks','720p',{extendDirection:'forward'}] as const,
  ]),
  ['minimax-video-agent','first_frame','/v1/video_template_generation','720p',{minimax:{videoAgent:{templateId:'392753057216684038'}}}],
  ['minimax-video-agent','text_only','/v1/video_template_generation','720p',{minimax:{videoAgent:{templateId:'394125185182695432'}}}],
  ['kling-multi-elements','edit','/v1/videos/multi-elements','720p',{kling:{editSession:{receiptId:'fixture-receipt',selectionRevision:0,editMode:'removal',quality:'std'}}}],
  ...(['reference','edit','extend'] as const).map(mode=>['kling-video-o1',mode,'/v1/videos/omni-video','720p',{kling:{elements:[{receiptId:'opaque-element',alias:'Hero'}]},...(mode==='extend'?{extendDirection:'forward' as const}:{})}] as const),
  ['MiniMax-H3','text_only','/v2/video_generation','768p'],
  ['MiniMax-H3','last_frame','/v2/video_generation','768p'],
  ['MiniMax-H3','reference','/v2/video_generation','768p'],
  ['MiniMax-H3-Max','text_only','/v2/video_generation','768p',{minimax:{promptExpansionMode:'quality'}}],
  ['MiniMax-H3-Max','last_frame','/v2/video_generation','768p',{minimax:{promptExpansionMode:'balanced'}}],
  ['MiniMax-H3-Max','reference','/v2/video_generation','480p',{minimax:{promptExpansionMode:'disabled'}}],
  ['MiniMax-Hailuo-02','first_frame','/v1/video_generation','512p'],
  ['MiniMax-Hailuo-02','last_frame','/v1/video_generation','768p'],
  ['animate-anyone-gen2','first_frame','/api/v1/services/aigc/image2video/video-synthesis','720p',{bailian:{animateAnyone:{templateReceiptId:'opaque-template',useReferenceImageBackground:false}}}],
  ['kling-3.0-omni','reference','/omni-video/kling-3.0-omni','720p',{kling:{elements:[{receiptId:'opaque-element',alias:'Hero'}],multiShot:false,audio:'off'}}],
  ['emoji-v1','first_frame','/api/v1/services/aigc/image2video/video-synthesis','512p',{bailian:{emojiPreset:'mengwa_kaixin'}}],
  ['emo-v1','avatar','/api/v1/services/aigc/image2video/video-synthesis','512p',{bailian:{emo:{styleLevel:'active'}}}],
  ['liveportrait','avatar','/api/v1/services/aigc/image2video/video-synthesis','720p',{bailian:{livePortrait:{pasteBack:false}}}],
  ['videoretalk','lip_sync','/api/v1/services/aigc/image2video/video-synthesis','720p',{bailian:{retalk:{faceMatchThreshold:150}}}],
  ['video-style-transform','edit','/api/v1/services/aigc/video-generation/video-synthesis','540p',{bailian:{style:{id:2}}}],
  ['wan2.7-videoedit','edit','/api/v1/services/aigc/video-generation/video-synthesis','720p',{bailian:{audioSetting:'origin'}}],
  ['wan2.1-vace-plus','reference','/api/v1/services/aigc/video-generation/video-synthesis','720p',{bailian:{vace:{function:'image_reference'}}}],
  ['wan2.1-vace-plus','edit','/api/v1/services/aigc/video-generation/video-synthesis','720p',{bailian:{vace:{function:'video_repainting',controlCondition:'depth'}}}],
  ['wan2.1-vace-plus','edit','/api/v1/services/aigc/video-generation/video-synthesis','720p',{bailian:{vace:{function:'video_edit',mask:{kind:'image',referenceIndex:0}}}}],
  ['wanx2.1-vace-plus','edit','/api/v1/services/aigc/video-generation/video-synthesis','720p',{bailian:{vace:{function:'video_outpainting',outpaint:{top:1.5}}}}],
  ['wan2.1-vace-plus','extend','/api/v1/services/aigc/video-generation/video-synthesis','720p',{extendDirection:'forward',bailian:{vace:{function:'video_extension',extensionMedia:[{kind:'first_clip',referenceIndex:0}]}}}],
  ['wan2.1-vace-plus','first_frame','/api/v1/services/aigc/video-generation/video-synthesis','720p',{bailian:{vace:{function:'video_extension'}}}],
  ['wan2.7-t2v', 'text_only', '/api/v1/services/aigc/video-generation/video-synthesis', '720p'],
  ['wan2.6-i2v', 'first_frame', '/api/v1/services/aigc/video-generation/video-synthesis', '720p'],
  ['wan2.2-kf2v-flash', 'first_last_frame', '/api/v1/services/aigc/image2video/video-synthesis', '720p'],
  ['wan2.7-r2v', 'reference', '/api/v1/services/aigc/video-generation/video-synthesis', '720p'],
  ['kling-3.0', 'text_only', '/text-to-video/kling-3.0', '720p'],
  ['kling-2.6', 'text_only', '/text-to-video/kling-2.6', '720p'],
  ['kling-2.5-turbo', 'text_only', '/text-to-video/kling-2.5-turbo', '720p'],
  ['kling-video-o1', 'text_only', '/v1/videos/omni-video', '720p'],
  ['kling-avatar', 'avatar', '/v1/videos/avatar/image2video', '720p'],
  ['kling-lip-sync', 'lip_sync', '/v1/videos/advanced-lip-sync', '720p'],
  ['veo-3.1-generate-preview', 'text_only', '/v1beta/models/veo-3.1-generate-preview:predictLongRunning', '720p'],
  ['gemini-omni-1.1-flash', 'text_only', '/v1beta/interactions', '360p'],
]
const reference = (mediaKind: 'image' | 'video' | 'audio', order: number): CanonicalVideoGenerationReference => ({
  kind: 'asset', origin: 'uploaded_asset', assetId: 'asset-' + mediaKind + order, contentHash: hash, contentIdentity: 'sha256:' + hash,
  mediaKind, role: mediaKind === 'image' ? 'first_frame' : mediaKind === 'video' ? 'reference_video' : 'reference_audio', order,
})
describe('actual official Main preparation, frozen routing and task recovery with fake HTTP', () => {
  it.each(cases.map(([model, mode, createPath, resolution, operation]) => ({model, mode, createPath, resolution, operation})))('$model $mode reaches its native contract and never repeats a generation POST', async ({model, mode, createPath, resolution, operation}) => {
    configureOfficialKlingVideoElements(async (catalog, receipts, expected) => {
      expect(catalog).toBe('model'); expect(receipts).toEqual(['opaque-element'])
      expect(expected.providerConnectionId).toBe('connection'); expect(expected.apiKey).toBe('fixture-only'); expect(new URL(expected.baseUrl).origin).toBe('https://api-beijing.klingai.com')
      return [{elementId:'829836802793406551',referenceType:'image_refer'}]
    })
    configureOfficialKlingEditSessions(async (request, config, submit) => {
      expect(request.editSessionOwner).toBe('canvas:workflow:node')
      expect(request.editSessionSubmissionId).toBe(original.id)
      expect(config.routingScope).toBe('connection')
      return submit({sessionId:'fixture-session',sourceIdentity:'sha256:'+hash,selectionRevision:0,selected:true,previewed:true})
    })
    configureOfficialAnimateAnyoneTemplates(async (catalog, receipt, expected) => {
      expect(catalog).toBe('model'); expect(receipt).toBe('opaque-template')
      expect(expected.providerConnectionId).toBe('connection'); expect(expected.apiKey).toBe('fixture-only')
      return {templateId:'AACT.private.1',durationSeconds:5,sourceContentIdentity:'sha256:'+hash}
    })
    const provider = model.startsWith('doubao-seedance-') ? 'volcengine' : (model.startsWith('MiniMax-') || model==='minimax-video-agent') ? 'minimax' : (model.startsWith('wan') || ['animate-anyone-gen2','emoji-v1','emo-v1','liveportrait','videoretalk','video-style-transform'].includes(model)) ? 'bailian' : model.startsWith('kling-') ? 'kling' : 'google'
    const baseUrl = provider === 'volcengine' ? 'https://ark.cn-beijing.volces.com/api/v3' : provider === 'minimax' ? 'https://api.minimax.cn' : provider === 'bailian' ? 'https://dashscope.aliyuncs.com' : provider === 'kling' ? 'https://api-beijing.klingai.com' : 'https://generativelanguage.googleapis.com'
    const runtime: MainOnlyResolvedProviderRuntimeBinding = {
      modelConfigId: 'model', providerProfileId: 'profile', providerConnectionId: 'connection', adapterId: provider === 'volcengine' ? 'volcengine.seedance' : provider === 'minimax' ? 'minimax.h3' : provider === 'bailian' ? 'bailian.wan' : provider === 'kling' ? 'kling.video' : 'google.video',
      contractVersion: 1, mediaKind: 'video', upstreamModel: model,
      endpointSchemaId: provider === 'volcengine' ? 'endpoint.volcengine-ark.v1' : provider === 'minimax' ? 'endpoint.minimax-h3.v1' : provider === 'bailian' ? 'endpoint.bailian-wan.v1' : provider === 'kling' ? 'endpoint.kling.v1' : 'endpoint.google-gemini.v1', endpointConfig: provider === 'volcengine' ? {region:'cn-beijing'} : { baseUrl },
      credentials: { apiKey: 'fixture-only' }, capabilitySchemaId: provider === 'volcengine' ? 'capability.volcengine.seedance.v1' : provider === 'minimax' ? 'capability.minimax.h3.v1' : provider === 'bailian' ? 'capability.bailian.wan.v1' : 'capability.' + provider + '.video.v1',
      capabilityValues: officialVideoCapabilityValues(model) ?? getReviewedVideoModelCapabilities(model)!,
    }
    const references = mode === 'edit' || mode === 'extend' ? [reference('video',0), ...(operation?.bailian?.vace?.function==='video_edit'?[{...reference('image',1),role:'reference_image' as const}]:[])] : mode === 'avatar' ? [reference('image', 0), reference('audio', 1)]
      : mode === 'lip_sync' ? [reference('video', 0), reference('audio', 1), ...(model==='videoretalk'?[{...reference('image',2),role:'reference_image' as const}]:[])]
      : mode === 'last_frame' ? [{...reference('image',0),role:'last_frame' as const}] : mode === 'first_frame' ? [reference('image', 0)] : mode === 'first_last_frame' ? [reference('image', 0), { ...reference('image', 1), role: 'last_frame' as const }]
      : mode === 'reference' && model.startsWith('MiniMax-H3') ? [reference('audio',0)] : mode === 'reference' && operation?.kling?.elements?.length ? [] : mode === 'reference' ? [{ ...reference('image',0), role:'reference_image' as const }, ...(operation?.bailian?.vace?[]:[reference('video',1)])] : []
    if (references.length) {
      const graphReferences = references.map(ref => ({ ...ref, sourceNodeId: 'source-' + ref.mediaKind, sourcePortId: ref.mediaKind,
        targetPortId: ref.mediaKind === 'image' ? 'referenceImages' as const : ref.mediaKind === 'video' ? 'referenceVideos' as const : 'referenceAudios' as const,
        source: { kind: 'asset' as const, assetId: ref.kind === 'asset' ? ref.assetId : '' } }))
      expect(normalizeVideoGenerationReferences(graphReferences, mode, true, model)).toHaveLength(references.length)
    }
    const original = createAcceptedGenerationRun({
      type: 'start_generation', commandId: 'command', workflowId: 'workflow', nodeId: 'node', mediaKind: 'video',
      inputSnapshot: { prompt: model==='video-style-transform'?'':'Synthetic paper bird', references: references as unknown as JsonObject['references'] },
      configurationSnapshot: { ...operation as JsonObject, ...(['edit','extend'].includes(mode)?{primarySource:{kind:'asset',assetId:'asset-video0'}}:{}), providerId: 'profile', modelId: model, modelConfigId: 'model', generationMode: mode,
        resolution, ratio: provider === 'volcengine' || model==='kling-video-o1'&&mode==='extend' ? '16:9' : ['emoji-v1','emo-v1'].includes(model)?'1:1': ['first_frame','last_frame','first_last_frame','edit','extend'].includes(mode) ? 'adaptive' : '16:9', duration: model==='MiniMax-Hailuo-02'?6:provider === 'google' ? 8 : 5, generateAudio: false, enableWebSearch: false,
        watermark: false, returnLastFrame: false }, submittedBy: 'user', expectedNodeRevision: 1,
    }, 1, { clock: { now: () => now }, ids: { nextId: scope => scope + '-1' } })
    const runtimeResolver = vi.fn(async () => runtime)
    const referenceResolver = vi.fn(async ({ reference: ref }: { reference: CanonicalVideoGenerationReference }) => {
      if (ref.kind !== 'asset') throw new Error('Only synthetic assets belong to this fixture')
      return { kind: 'asset' as const, origin: ref.origin, assetId: ref.assetId, contentIdentity: ref.contentIdentity,
        contentHash: ref.contentHash, mediaKind: ref.mediaKind, availability: 'available' as const,
        url: 'https://fixture.invalid/' + ref.assetId, mediaFacts: { sizeBytes: 100, mimeType: ref.mediaKind === 'image' ? 'image/png' : ref.mediaKind === 'video' ? 'video/mp4' : 'audio/mpeg',
          ...(ref.mediaKind === 'audio' ? { durationSeconds: 5 } : { width: 1280, height: 720, ...(ref.mediaKind === 'video' ? { durationSeconds: model==='kling-multi-elements'?2:model.includes('vace')?3:8, framesPerSecond:24, codec:'avc1' } : {}) }) } }
    })
    const preparer = new VideoGenerationRequestPreparer({ resolveRuntimeBinding: runtimeResolver,
      resolveMediaModel: async () => { throw new Error('Retired route must not execute') },
      getMediaProviderCredential: async () => { throw new Error('Retired route must not execute') }, references: { resolve: referenceResolver } })
    const id = provider === 'volcengine' ? 'ark_task_1' : provider === 'minimax' ? 'minimax_task_1' : provider === 'bailian' ? 'wan_task_1' : provider === 'kling' ? 'task_1' : model === 'gemini-omni-1.1-flash' ? 'interaction_1' : 'models/' + model + '/operations/op_1'
    const http = vi.fn(async (input: ProviderHttpRequest) => {
      const path = input.url.pathname
      let data: unknown
      if (path === '/v1/videos/identify-face') data = { code: 0, data: { session_id: 'private_session', face_data: [{ face_id: 'face_1', start_time: 0, end_time: 8000 }] } }
      else if (path.endsWith('/aa-detect')) data={output:{check_pass:true,bodystyle:'full'}}
      else if (path.endsWith('/face-detect')) data={output:model==='emoji-v1'?{bbox_face:[100,100,400,400],ext_bbox_face:[0,0,700,700]}:model==='emo-v1'?{check_pass:true,face_bbox:[100,100,400,400],ext_bbox:[0,0,700,700]}:{pass:true}}
      else if (input.method === 'POST') {
        expect(path).toBe(createPath)
        const submitted=JSON.parse(String(input.body))
        if(provider==='volcengine') {
          expect(submitted).toMatchObject({model,ratio:'16:9',duration:5})
          expect(submitted).not.toHaveProperty('omni_reference_task_type')
          expect(submitted.content[0].text).toContain(mode==='edit'?'编辑主源@视频1':'向后延长主源@视频1')
          expect(submitted.content[1]).toMatchObject({type:'video_url',role:'reference_video'})
        }
        if(model==='kling-3.0-omni') expect(submitted.contents).toContainEqual({type:'element',element_id:'829836802793406551',id:'Hero'})
        if(model==='animate-anyone-gen2') { expect(submitted.input.template_id).toBe('AACT.private.1'); expect(submitted.input.prompt).toBeUndefined() }
        if(operation?.minimax?.promptExpansionMode) expect(submitted.extra).toEqual({prompt_expansion_mode:operation.minimax.promptExpansionMode})
        if(model==='minimax-video-agent') {
          expect(submitted).toEqual({template_id:operation!.minimax!.videoAgent!.templateId,...(mode==='first_frame'?{media_inputs:[{value:'https://fixture.invalid/asset-image0'}]}:{text_inputs:[{value:'Synthetic paper bird'}]})})
        }
        if(model==='kling-video-o1'&&operation?.kling?.elements) {
          expect(String(input.body)).toContain('"element_id":829836802793406551')
          expect(String(input.body)).not.toContain('opaque-element')
          expect(submitted.model_name).toBe('kling-video-o1')
        }
        if(model==='kling-multi-elements') { expect(submitted.session_id).toBe('fixture-session'); expect(submitted).not.toHaveProperty('model_name'); expect(submitted.prompt).toContain('<<<video_1>>>'); expect(submitted.external_task_id).toBe('hm-'+original.id) }
        data = provider === 'volcengine' ? {id} : provider === 'minimax' ? {task_id:id,base_resp:{status_code:0}} : provider === 'bailian' ? { output: { task_id:id, task_status:'PENDING' } } : provider === 'kling' ? { code: 0, data: { task_id:id, status: 'submitted' } } : model === 'gemini-omni-1.1-flash' ? { id, status: 'in_progress' } : { name: id }
      } else {
        data = provider === 'volcengine' ? {id,model,status:'succeeded',content:{video_url:'https://fixture.invalid/output.mp4'}} : provider === 'minimax' ? ['MiniMax-Hailuo-02','minimax-video-agent'].includes(model)
          ? (path==='/v1/files/retrieve'?{base_resp:{status_code:0},file:{download_url:'https://fixture.invalid/output.mp4'}}:{base_resp:{status_code:0},task_id:id,status:'Success',file_id:'1234'})
          : {task:{id,model,status:'succeeded',task_type:'generation',modality:'video',resolution:resolution.toUpperCase(),content:{url:'https://fixture.invalid/output.mp4'}}}
          : provider === 'bailian' ? { output: { task_id:id, task_status:'SUCCEEDED', [model==='video-style-transform'?'output_video_url':'video_url']:'https://fixture.invalid/output.mp4' } } : provider === 'kling' ? { code: 0, data: { id, status: 'succeeded', outputs: [{ type: 'video', url: 'https://fixture.invalid/output.mp4' }] } }
          : model === 'gemini-omni-1.1-flash' ? { id, status: 'completed', steps: [{ type: 'model_output', content: [{ type: 'video', mime_type: 'video/mp4', data: bytes }] }] }
          : { name: id, done: true, response: { generateVideoResponse: { generatedSamples: [{ video: { data: bytes } }] } } }
      }
      return { status: 200, headers: {}, elapsedMs: 1, body: new TextEncoder().encode(JSON.stringify(data)) }
    })
    const client: ProviderHttpClient = { request: http }
    const gateway = new ContractBackedVideoProviderGateway({ createTaskService: route => createOfficialVideoTaskService(route.provider, client), now: () => now })
    let snapshot: JsonObject | undefined
    const bound = new VideoBoundTaskPreparer({ resolveRuntimeBinding: runtimeResolver, routingSnapshots: { getProviderTaskRoutingSnapshot: async () => snapshot } })
    const artifact: GenerationArtifact = { id: 'artifact', runId: original.id, workflowId: original.workflowId, nodeId: original.nodeId,
      mediaKind: 'video', role: 'primary', outputIndex: 0, isPrimary: true, availability: 'available', locator: { kind: 'controlled_local', url: 'hoodmagic-media://artifact/artifact' },
      contentIdentity: 'sha256:' + hash, metadata: { storage: 'managed_local' }, createdAt: now }
    const materialize = vi.fn<VideoArtifactMaterializer['materialize']>(async () => artifact)
    const executor = new VideoGenerationExecutor({ requestPreparer: preparer, boundTaskPreparer: bound, gateway, materializer: { materialize } })
    const context = (run: GenerationRun) => ({ run, clock: { now: () => now }, ids: { nextId: (scope: string) => scope + '-1' }, cancellation: { aborted: false, throwIfAborted: vi.fn() } })
    const prepared = await executor.prepare(context(original))
    if(operation?.minimax) expect(prepared.request.minimax).toEqual(operation.minimax)
    const accepted = await executor.submit(prepared, context(original))
    expect(accepted).toMatchObject({ disposition: 'provider_accepted', provider, providerTaskId: id })
    if (accepted.disposition !== 'provider_accepted') throw new Error(JSON.stringify(accepted))
    snapshot = accepted.providerTaskRoutingSnapshot
    expect(JSON.stringify(snapshot)).not.toMatch(/fixture-only|fixture.invalid|private_session|providerMedia/)
    const running: GenerationRun = { ...original, status: 'running', providerBinding: { provider, accountScope: 'connection', providerTaskId: id, boundAt: now } }
    const resolutionCount = referenceResolver.mock.calls.length
    expect(await executor.reconcile(running, context(running))).toEqual({ status: 'provider_succeeded' })
    expect(await executor.materialize(running, context(running))).toEqual([artifact])
    expect(referenceResolver).toHaveBeenCalledTimes(resolutionCount)
    expect(http.mock.calls.filter(([r]) => r.method === 'POST' && r.url.pathname !== '/v1/videos/identify-face' && !r.url.pathname.endsWith('/face-detect') && !r.url.pathname.endsWith('/aa-detect'))).toHaveLength(1)
    expect(http.mock.calls.filter(([r]) => r.url.pathname === '/v1/videos/identify-face')).toHaveLength(model === 'kling-lip-sync' ? 1 : 0)
    configureOfficialKlingEditSessions(undefined)
    expect(materialize).toHaveBeenCalledOnce()
    expect(materialize.mock.calls[0]?.[0]).toMatchObject(provider === 'google' ? { outputBase64: bytes, outputMimeType: 'video/mp4' } : { outputUrl: 'https://fixture.invalid/output.mp4' })
  })
})
