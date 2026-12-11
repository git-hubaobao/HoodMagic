import { createBailianWanVideoProvider, createKlingVideoProvider, createGoogleVideoProvider, createMiniMaxH3VideoProvider, FetchProviderHttpClient, type ProviderFetch, VideoProviderError, VideoTaskService } from '@hoodmagic/provider-adapters'
import type { ProviderHttpClient, ProviderHttpRequest, VideoProviderType, VideoProviderConfig, VideoTask } from '@hoodmagic/video-core'
import type {OfficialVideoGenerationRequest,KlingMultiElementsSubmission} from '@hoodmagic/provider-adapters'
import { isBailianOfficialHost, isMiniMaxOfficialHost, isSafeOfficialServiceUrl } from '@hoodmagic/video-core'
import { createOfficialVolcengineVideoTaskService } from './OfficialVolcengineVideoTaskService'

import { VideoFaceDetectionService } from '../features/generation/video/VideoFaceDetectionService'

const validTask = (value: string): boolean => {
  try { const id = decodeURIComponent(value); return !!id && id !== '.' && id !== '..' && !/[/\\\u0000-\u001f]/u.test(id) } catch { return false }
}
/** Only reviewed official video operations, with no redirects. Main retains DNS/SSRF authority. */
const allowed = ({ url, method }: ProviderHttpRequest): boolean => {
  if (url.protocol !== 'https:' || url.port || url.username || url.password || url.hash) return false
  if (url.hostname === 'api-beijing.klingai.com') {
    if (url.pathname === '/tasks') return method === 'GET' && [...url.searchParams.keys()].every(key => key === 'task_ids') && validTask(url.searchParams.get('task_ids') ?? '')
    if (url.search) return false
    if (/^\/(?:text-to-video|image-to-video)\/kling-(?:3\.0(?:-turbo)?|2\.6|2\.5-turbo)$/u.test(url.pathname) || url.pathname === '/omni-video/kling-3.0-omni' || ['/motion-control/kling-3.0','/motion-control/kling-2.6'].includes(url.pathname)) return method === 'POST'
    if (/^\/v1\/videos\/multi-elements(?:\/(?:init-selection|add-selection|delete-selection|clear-selection|preview-selection))?$/u.test(url.pathname)) return method === 'POST'
    if (['/v1/videos/avatar/image2video', '/v1/videos/identify-face', '/v1/videos/advanced-lip-sync', '/v1/videos/omni-video'].includes(url.pathname)) return method === 'POST'
    const task = /^\/v1\/videos\/(?:avatar\/image2video|advanced-lip-sync|omni-video|multi-elements)\/([^/]+)$/u.exec(url.pathname)
    return !!task && validTask(task[1]!) && method === 'GET'
  }
  if (url.hostname === 'generativelanguage.googleapis.com') {
    if (/^\/v1beta\/files\/[^/]+:download$/u.test(url.pathname)) return method === 'GET' && url.search === '?alt=media'
    if (url.search) return false
    if (url.pathname === '/v1beta/interactions' || /^\/v1beta\/models\/veo-[A-Za-z0-9.-]+:predictLongRunning$/u.test(url.pathname)) return method === 'POST'
    return method === 'GET' && /^\/v1beta\/(?:interactions\/[^/]+|models\/veo-[A-Za-z0-9.-]+\/operations\/[^/]+)$/u.test(url.pathname)
  }
  if (isMiniMaxOfficialHost(url.hostname) && ['/v1/query/video_generation','/v1/files/retrieve'].includes(url.pathname)) {
    const key=url.pathname.includes('/files/')?'file_id':'task_id'
    return method==='GET' && [...url.searchParams.keys()].length===1 && validTask(url.searchParams.get(key)??'')
  }
  if (!isSafeOfficialServiceUrl(url)) return false
  if (url.origin === 'https://ark.cn-beijing.volces.com') {
    if (url.pathname === '/api/v3/contents/generations/tasks') return method === 'POST' || method === 'GET'
    const match = /^\/api\/v3\/contents\/generations\/tasks\/([^/]+)$/u.exec(url.pathname)
    return !!match && validTask(match[1]!) && (method === 'GET' || method === 'DELETE')
  }
  if (isMiniMaxOfficialHost(url.hostname)) {
    if (['/v2/video_generation','/v2/h3_context_ir','/v2/video_regeneration','/v1/video_generation','/v1/video_template_generation'].includes(url.pathname)) return method === 'POST'
    const match = /^\/v2\/(query\/)?video_generation\/([^/]+)$/u.exec(url.pathname)
    return !!match && validTask(match[2]!) && (match[1] ? method === 'GET' : method === 'DELETE')
  }
  if (isBailianOfficialHost(url.hostname)) {
    if (/^\/api\/v1\/services\/aigc\/image2video\/(?:aa-detect|aa-template-generation)\/?$/u.test(url.pathname)) return method === 'POST'
    if (['/api/v1/services/aigc/video-generation/video-synthesis', '/api/v1/services/aigc/image2video/video-synthesis', '/api/v1/services/aigc/image2video/face-detect'].includes(url.pathname)) return method === 'POST'
    const match = /^\/api\/v1\/tasks\/([^/]+)(\/cancel)?$/u.exec(url.pathname)
    return !!match && validTask(match[1]!) && (match[2] ? method === 'POST' : method === 'GET')
  }
  return false
}
const restrict = (client: ProviderHttpClient): ProviderHttpClient => ({ request(request) {
  if (!allowed(request)) throw new VideoProviderError('official_video_endpoint_required', 'An approved official video endpoint is required.', { retryable: false })
  return client.request(request)
} })
export const createOfficialVideoHttpClient = (fetch?: ProviderFetch): ProviderHttpClient =>
  restrict(new FetchProviderHttpClient({ ...(fetch ? { fetch } : {}), maxRedirects: 0 }))

const detectionServices = new WeakMap<ProviderHttpClient, VideoFaceDetectionService>()
let defaultDetectionService: VideoFaceDetectionService | undefined
export const getOfficialVideoFaceDetectionService = (client?: ProviderHttpClient): VideoFaceDetectionService => {
  if (!client) return defaultDetectionService ??= new VideoFaceDetectionService(createOfficialVideoHttpClient())
  let service = detectionServices.get(client)
  if (!service) { service = new VideoFaceDetectionService(restrict(client)); detectionServices.set(client, service) }
  return service
}

export type OfficialKlingVideoElementResolver = (
  modelConfigId: string,
  receiptIds: readonly string[],
  expected: Readonly<{ providerConnectionId: string; apiKey: string; baseUrl: string }>,
) => Promise<readonly Readonly<{ elementId: string; referenceType: 'image_refer' | 'video_refer' }>[]>
let resolveKlingElements: OfficialKlingVideoElementResolver | undefined
/** Main composition only; no Renderer transport or remote identifiers enter this hook. */
export const configureOfficialKlingVideoElements = (resolver: OfficialKlingVideoElementResolver): void => { resolveKlingElements = resolver }

export type OfficialAnimateAnyoneTemplateResolver = (
  modelConfigId: string, receiptId: string,
  expected: Readonly<{ providerConnectionId: string; apiKey: string; baseUrl: string }>,
) => Promise<Readonly<{ templateId: string; durationSeconds: number; sourceContentIdentity: string }>>
let resolveAnimateAnyoneTemplate: OfficialAnimateAnyoneTemplateResolver | undefined
export const configureOfficialAnimateAnyoneTemplates = (resolver: OfficialAnimateAnyoneTemplateResolver): void => { resolveAnimateAnyoneTemplate = resolver }

export type OfficialKlingEditSessionExecutor = (request:OfficialVideoGenerationRequest,config:VideoProviderConfig,submit:(proof:KlingMultiElementsSubmission)=>Promise<VideoTask>)=>Promise<VideoTask>
let executeKlingEditSession:OfficialKlingEditSessionExecutor|undefined
export const configureOfficialKlingEditSessions=(executor:OfficialKlingEditSessionExecutor|undefined):void=>{executeKlingEditSession=executor}

export const createOfficialVideoTaskService = (provider: VideoProviderType, client?: ProviderHttpClient): VideoTaskService => {
  const transport = client ? restrict(client) : createOfficialVideoHttpClient()
  if (provider === 'kling') return new VideoTaskService(createKlingVideoProvider(transport, { withMultiElements: async (request,config,submit) => {
    if(!executeKlingEditSession)throw new VideoProviderError('kling_edit_session_required','A current owned edit session is required.')
    return executeKlingEditSession(request,config,submit)
  }, resolveElements: async (request, config) => {
    if (!resolveKlingElements || !request.modelConfigId || !config.routingScope || !config.baseUrl) throw new VideoProviderError('kling_element_scope_required', 'A current scoped element library is required.')
    return resolveKlingElements(request.modelConfigId, (request.kling?.elements ?? []).map(element => element.receiptId), { providerConnectionId: config.routingScope, apiKey: config.apiKey, baseUrl: config.baseUrl })
  }, prepareLipSync: (request, config, options) => getOfficialVideoFaceDetectionService(client).prepare(request, config, options?.signal) }))
  if (provider === 'google') return new VideoTaskService(createGoogleVideoProvider(transport))
  if (provider === 'volcengine') return createOfficialVolcengineVideoTaskService(transport)
  if (provider === 'minimax') return new VideoTaskService(createMiniMaxH3VideoProvider(undefined, { httpClient: transport }))
  if (provider === 'bailian') return new VideoTaskService(createBailianWanVideoProvider(transport, { resolveAnimateAnyoneTemplate: async (request, config) => {
    if (!resolveAnimateAnyoneTemplate || !request.modelConfigId || !config.routingScope || !request.bailian?.animateAnyone?.templateReceiptId) throw new VideoProviderError('bailian_animate_anyone_template_required', 'A current scoped action template is required.')
    return resolveAnimateAnyoneTemplate(request.modelConfigId, request.bailian.animateAnyone.templateReceiptId, { providerConnectionId:config.routingScope, apiKey:config.apiKey, baseUrl:config.baseUrl })
  } }))
  throw new VideoProviderError('model_protocol_retired', 'This video protocol is retired.')
}
