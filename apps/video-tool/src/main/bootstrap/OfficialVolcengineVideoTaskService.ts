import {
  createVolcengineSeedanceProvider,
  FetchProviderHttpClient,
  type ProviderFetch,
  VideoProviderError,
  VideoTaskService,
} from '@hoodmagic/provider-adapters'
import type { ProviderHttpClient, ProviderHttpRequest } from '@hoodmagic/video-core'

const OFFICIAL_VOLCENGINE_ORIGIN = 'https://ark.cn-beijing.volces.com'
const OFFICIAL_TASKS_PATH = '/api/v3/contents/generations/tasks'

const officialEndpointRequired = (): VideoProviderError =>
  new VideoProviderError(
    'volcengine_official_endpoint_required',
    'Video generation requires the official Volcengine API endpoint.',
    { retryable: false },
  )

const isTaskPath = (pathname: string): boolean => {
  if (!pathname.startsWith(`${OFFICIAL_TASKS_PATH}/`)) return false
  const taskSegment = pathname.slice(OFFICIAL_TASKS_PATH.length + 1)
  try {
    const taskId = decodeURIComponent(taskSegment)
    return taskId.length > 0 && taskId !== '.' && taskId !== '..' && !/[/\\]/u.test(taskId)
  } catch {
    return false
  }
}

const assertOfficialVideoRequest = ({ url, method }: ProviderHttpRequest): void => {
  const isCollection = url.pathname === OFFICIAL_TASKS_PATH
  if (
    url.origin !== OFFICIAL_VOLCENGINE_ORIGIN ||
    url.username ||
    url.password ||
    url.hash ||
    !(isCollection || isTaskPath(url.pathname)) ||
    (isCollection ? method !== 'GET' && method !== 'POST' : method !== 'GET' && method !== 'DELETE')
  ) {
    throw officialEndpointRequired()
  }
}

const restrictToOfficialVideoRequests = (httpClient: ProviderHttpClient): ProviderHttpClient => ({
  async request(request) {
    assertOfficialVideoRequest(request)
    if (request.method === 'POST' && typeof request.body === 'string') {
      const body = JSON.parse(request.body) as Record<string, unknown>
      if (body.model === 'doubao-seedance-2-0-260128' && body.seed !== undefined) {
        throw new VideoProviderError(
          'video_parameter_unsupported',
          'The selected official video model does not support seed.',
          { retryable: false },
        )
      }
      // Supported intent must survive the last wrapper unchanged. Model-level
      // validation runs in Main before this official-origin transport boundary.
    }
    return httpClient.request(request)
  },
})

/**
 * Main supplies its existing DNS/SSRF-protected fetch. Video reads must not
 * follow redirects outside the approved origin or task operation path.
 */
export const createOfficialVolcengineVideoHttpClient = (fetch?: ProviderFetch): ProviderHttpClient =>
  restrictToOfficialVideoRequests(
    new FetchProviderHttpClient({ ...(fetch === undefined ? {} : { fetch }), maxRedirects: 0 }),
  )

/** Other media keep their own provider transport and configurable endpoints. */
export const createOfficialVolcengineVideoTaskService = (httpClient?: ProviderHttpClient): VideoTaskService =>
  new VideoTaskService(
    createVolcengineSeedanceProvider(undefined, {
      httpClient:
        httpClient === undefined
          ? createOfficialVolcengineVideoHttpClient()
          : restrictToOfficialVideoRequests(httpClient),
    }),
  )
