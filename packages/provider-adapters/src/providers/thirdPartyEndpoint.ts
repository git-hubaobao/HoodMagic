import { assertProviderImageBaseUrl } from './imageGenerationContract'
import { Image2AdapterError } from '../image2/types'

/** A declared compatibility root, never an inferred operation or a domain special case. */
export const thirdPartyOperationUrl = (baseUrl: string, operation: `/${string}`): string => {
  const url = assertProviderImageBaseUrl(baseUrl, 'third_party_endpoint_invalid', 'Use an HTTPS service root or version root.')
  const path = url.pathname.replace(/\/+$/u, '')
  if (/\/(?:v1|v1beta|api\/v3)\//u.test(path) || /:(?:generateContent|streamGenerateContent)$/u.test(path)) {
    throw new Image2AdapterError({ code: 'third_party_endpoint_invalid', message: 'Use a service root or version root without an operation path.' })
  }
  url.pathname = `${path.replace(/\/(?:v1|v1beta|api\/v3)$/u, '')}${operation}`
  return url.toString()
}
