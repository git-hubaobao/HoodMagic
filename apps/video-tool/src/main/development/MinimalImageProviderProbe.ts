import { randomUUID } from 'node:crypto'
import sharp from 'sharp'
import type { ImageArtifactStore } from '../images/imageArtifactStore'
import type { MainOnlyResolvedProviderRuntimeBinding } from '../media/mediaConfigurationV5Contracts'
import type { createMainProviderHttpTransportPolicy } from '../media/runtime/ProviderHttpTransportPolicy'

export const MINIMAL_IMAGE_PROBE_PROMPT =
  'A ceramic teapot on a wooden table beside a green plant, soft daylight, no text.'
export type MinimalImageProbeSize = '1536x2048' | '1024x1536' | '1024x1792'
type Evidence = {
  probeId: string
  startedAt: string
  status: 'not_submitted' | 'submission_unknown' | 'http_error' | 'invalid_response' | 'decoded' | 'save_failed'
  request: { model: string; prompt: string; size: MinimalImageProbeSize; n: 1 }
  method: 'POST'
  encoding: 'application/json'
  pathKind: 'images/generations'
  httpStatus?: number
  requestId?: string
  declaredSize?: string
  declaredQuality?: string
  actualWidth?: number
  actualHeight?: number
  exactSize?: boolean
  artifactId?: string
}
type Dependencies = {
  resolveRuntimeBinding(modelConfigId: string): Promise<MainOnlyResolvedProviderRuntimeBinding>
  transportPolicy: Pick<ReturnType<typeof createMainProviderHttpTransportPolicy>, 'fetch'>
  artifactStore: Pick<ImageArtifactStore, 'persist'>
  /** Persist the attempt before network submission; reject when the shared six-call budget is exhausted. */
  reserveAttempt(evidence: Evidence): Promise<void>
  recordEvidence(evidence: Evidence): Promise<void>
  timeoutMs?: number
}

/** Developer-only Main tool. It intentionally imports no production image compiler, endpoint builder, or response selector. */
export const createMinimalImageProviderProbe = (dependencies: Dependencies) => {
  let running = false
  return async (modelConfigId: string, size: MinimalImageProbeSize): Promise<Evidence> => {
    if (running) throw new Error('minimal_probe_already_running')
    if (size !== '1536x2048' && size !== '1024x1536' && size !== '1024x1792')
      throw new Error('minimal_probe_size_invalid')
    running = true
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const binding = await dependencies.resolveRuntimeBinding(modelConfigId)
      if (
        binding.mediaKind !== 'image' ||
        binding.adapterId !== 'openai.images' ||
        binding.contractVersion !== 1 ||
        !binding.transport
      ) {
        throw new Error('minimal_probe_contract_unsupported')
      }
      const target = new URL(binding.transport.endpoint)
      if (target.protocol !== 'https:' || target.username || target.password || target.search || target.hash) {
        throw new Error('minimal_probe_target_invalid')
      }
      const basePath = target.pathname.replace(/\/+$/u, '')
      if (/\/images(?:\/(?:generations|edits))?$/iu.test(basePath))
        throw new Error('minimal_probe_base_endpoint_required')
      target.pathname = `${basePath}${/\/v1$/iu.test(basePath) ? '' : '/v1'}/images/generations`
      const request = { model: binding.upstreamModel, prompt: MINIMAL_IMAGE_PROBE_PROMPT, size, n: 1 as const }
      const evidence: Evidence = {
        probeId: randomUUID(),
        startedAt: new Date().toISOString(),
        status: 'not_submitted',
        request,
        method: 'POST',
        encoding: 'application/json',
        pathKind: 'images/generations',
      }
      await dependencies.reserveAttempt(evidence)
      const controller = new AbortController()
      timer = setTimeout(() => controller.abort(), dependencies.timeoutMs ?? 240_000)
      evidence.status = 'submission_unknown'
      try {
        const response = await dependencies.transportPolicy.fetch(target, {
          method: 'POST',
          headers: { ...binding.transport.headers, 'Content-Type': 'application/json' },
          body: JSON.stringify(request),
          redirect: 'error',
          signal: controller.signal,
        })
        evidence.httpStatus = response.status
        const requestId = response.headers.get('x-request-id')
        if (requestId && /^[A-Za-z0-9._:-]{1,160}$/u.test(requestId)) evidence.requestId = requestId
        if (!response.ok) {
          evidence.status = 'http_error'
          await response.body?.cancel()
        } else {
          evidence.status = 'invalid_response'
          const reader = response.body?.getReader()
          if (!reader) throw new Error('missing_body')
          const chunks: Uint8Array[] = []
          let length = 0
          for (;;) {
            const chunk = await reader.read()
            if (chunk.done) break
            length += chunk.value.byteLength
            if (length > 72 * 1024 * 1024) {
              await reader.cancel()
              throw new Error('body_limit')
            }
            chunks.push(chunk.value)
          }
          const payload = JSON.parse(Buffer.concat(chunks).toString('utf8'))
          if (typeof payload?.size === 'string' && /^\d{1,5}x\d{1,5}$/u.test(payload.size))
            evidence.declaredSize = payload.size
          if (['auto', 'low', 'medium', 'high'].includes(payload?.quality)) evidence.declaredQuality = payload.quality
          if (!Array.isArray(payload?.data) || payload.data.length !== 1) throw new Error('single_image_required')
          const encoded = payload.data[0]?.b64_json
          if (
            typeof encoded !== 'string' ||
            !encoded ||
            encoded.length % 4 !== 0 ||
            !/^[A-Za-z0-9+/]*={0,2}$/u.test(encoded)
          )
            throw new Error('invalid_base64')
          const bytes = Buffer.from(encoded, 'base64')
          const { info } = await sharp(bytes, { limitInputPixels: 40_000_000 })
            .raw()
            .toBuffer({ resolveWithObject: true })
          evidence.actualWidth = info.width
          evidence.actualHeight = info.height
          evidence.exactSize = `${info.width}x${info.height}` === size
          evidence.status = 'save_failed'
          const artifact = await dependencies.artifactStore.persist(`minimal-probe-${evidence.probeId}`, 0, {
            b64Json: encoded,
          })
          evidence.artifactId = artifact.id
          evidence.status = 'decoded'
        }
      } catch {
        // Deliberately omit exception messages, URLs, headers, and provider payloads.
      }
      await dependencies.recordEvidence(evidence)
      return evidence
    } finally {
      if (timer !== undefined) clearTimeout(timer)
      running = false
    }
  }
}
