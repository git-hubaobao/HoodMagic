declare module 'ali-oss' {
  type PutResult = {
    url?: string
    res?: {
      headers?: Record<string, string | undefined>
    }
  }
  type HeadResult = { res?: { headers?: Record<string, string | undefined> } }

  type OssClientOptions = {
    region?: string | undefined
    endpoint?: string | undefined
    bucket?: string | undefined
    accessKeyId: string
    accessKeySecret: string
    stsToken?: string | undefined
    cname?: boolean
    secure?: boolean
    timeout?: number
    /** ali-oss 6.23.0 lib/client.js: request retry count; 0 disables retries. */
    retryMax?: number
    /** ali-oss 6.23.0 lib/client.js: official urllib request override. */
    urllib?: {
      request(url: string, params: {
        method?: string
        headers?: Readonly<Record<string, string>>
        content?: unknown
        stream?: unknown
        timeout?: number
        customResponse?: boolean
      }): Promise<{
        status: number
        headers: Record<string, string>
        data: Buffer
        res: { status: number; statusCode: number; headers: Record<string, string> }
      }>
    }
  }

  export default class OSS {
    constructor(options: OssClientOptions)
    put(
      name: string,
      file: string | import('node:stream').Readable,
      options?: {
        headers?: Record<string, string>
        /** Used by putStream for the signed stream's Content-Length. */
        contentLength?: number
      },
    ): Promise<PutResult>
    head(name: string): Promise<HeadResult>
    delete(name: string): Promise<unknown>
    list(options?: Record<string, unknown>): Promise<unknown>
  }
}
