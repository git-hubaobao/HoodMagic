import { FetchProviderHttpClient } from '@hoodmagic/provider-adapters'
import { MainProviderHttpTransportPolicy } from '../../../media/runtime/ProviderHttpTransportPolicy'

export const createElectronAudioProviderHttpClient = (): FetchProviderHttpClient =>
  new FetchProviderHttpClient({
    fetch: new MainProviderHttpTransportPolicy().fetch,
    maxRedirects: 0,
    // Volcengine's HTTP Chunked TTS returns JSON frames, despite transporting
    // the response as a stream. The adapter validates every frame separately.
    compatibleContentTypes: { binary: ['application/json', 'text/event-stream'] },
  })
