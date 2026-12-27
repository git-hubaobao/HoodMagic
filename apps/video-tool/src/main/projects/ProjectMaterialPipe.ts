import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { lstat, readFile, realpath, unlink } from 'node:fs/promises'
import { createServer, request, type IncomingMessage } from 'node:http'
import { join } from 'node:path'
import { atomicWriteJson } from '../persistence/atomicJson'
import { MAX_LIBRARY_CLIPBOARD_BYTES } from '../workbench/library/LibrarySelectionAdmission'

// The host and each file window run in separate processes. Use HTTP framing on
// a local named pipe only (no TCP port, URL, proxy, renderer or remote fetch).
// A per-host-session rendezvous secret stays in the private app profile. Never
// send it over the pipe; authenticate both directions, including the raw bytes.
const endpoint = (host: string) => join(host, 'project-material-session.json')
const pipe = (host: string, key: string) => {
  const id = createHmac('sha256', key).update('pipe').digest('hex').slice(0, 32)
  return process.platform === 'win32' ? `\\\\.\\pipe\\hoodmagic-material-${id}` : join(host, `${id}.sock`)
}
const sign = (key: string, nonce: string, meta: string, bytes: Buffer) =>
  createHmac('sha256', key).update(nonce).update('\0').update(meta).update('\0').update(bytes).digest('hex')
function verify(expected: string, actual: unknown) {
  if (typeof actual !== 'string' || !/^[a-f0-9]{64}$/.test(actual) || !timingSafeEqual(Buffer.from(expected), Buffer.from(actual))) {
    throw Error('Material transfer rejected.')
  }
}
async function session(host: string) {
  const file = endpoint(host), info = await lstat(file)
  if (!info.isFile() || info.size > 128 || info.isSymbolicLink() || await realpath(file) !== file) throw Error('Invalid session.')
  const key = JSON.parse(await readFile(file, 'utf8'))
  if (typeof key !== 'string' || !/^[a-f0-9]{64}$/.test(key)) throw Error('Invalid session.')
  return key
}
async function body(message: IncomingMessage, max: number) {
  const size = Number(message.headers['content-length'])
  if (!Number.isSafeInteger(size) || size < 0 || size > max) throw Error('Invalid snapshot size.')
  const data = Buffer.alloc(size)
  let offset = 0
  for await (const chunk of message) {
    if (offset + chunk.length > size) throw Error('Unexpected snapshot bytes.')
    offset += chunk.copy(data, offset)
  }
  if (offset !== size) throw Error('Incomplete snapshot.')
  return data
}

type Reply = { meta: object; bytes?: Buffer }
export async function serveMaterials(host: string, handle: (input: unknown) => Promise<Reply>) {
  const key = randomBytes(32).toString('hex')
  const server = createServer({ requestTimeout: 10000, headersTimeout: 5000 }, (req, res) => {
    const respond = async () => {
      const nonce = req.headers['x-request-id']
      if (req.method !== 'POST' || req.url !== '/' || typeof nonce !== 'string' || nonce.length !== 36) throw Error('Invalid request.')
      const input = await body(req, 16384)
      verify(sign(key, nonce, 'request', input), req.headers['x-signature'])
      const { meta, bytes = Buffer.alloc(0) } = await handle(JSON.parse(input.toString('utf8')))
      const header = Buffer.from(JSON.stringify(meta)).toString('base64url')
      res.writeHead(200, { 'content-length': bytes.length, 'x-snapshot': header, 'x-signature': sign(key, nonce, header, bytes) })
      res.end(bytes)
    }
    void respond().catch(() => { res.writeHead(409); res.end() })
  })
  server.maxConnections = 8
  server.setTimeout(125000)
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(pipe(host, key), resolve)
  })
  server.unref()
  try { await atomicWriteJson(endpoint(host), key) }
  catch (error) { server.close(); throw error }
  return async () => {
    server.closeAllConnections()
    await new Promise<void>(resolve => server.close(() => resolve()))
    if (await session(host).catch(() => null) === key) await unlink(endpoint(host)).catch(() => {})
  }
}

export async function askMaterials(host: string, input: object, signal: AbortSignal) {
  const key = await session(host), nonce = randomUUID(), data = Buffer.from(JSON.stringify(input))
  const response = await new Promise<IncomingMessage>((resolve, reject) => {
    const req = request({ socketPath: pipe(host, key), method: 'POST', agent: false, signal,
      headers: { 'content-length': data.length, 'x-request-id': nonce, 'x-signature': sign(key, nonce, 'request', data) } }, resolve)
    req.on('error', reject)
    req.setTimeout(120000, () => req.destroy(Error('Selection expired.')))
    req.end(data)
  })
  const header = response.headers['x-snapshot']
  if (response.statusCode !== 200 || typeof header !== 'string') { response.destroy(); throw Error('Refresh the personal library.') }
  const bytes = await body(response, MAX_LIBRARY_CLIPBOARD_BYTES)
  verify(sign(key, nonce, header, bytes), response.headers['x-signature'])
  return { meta: JSON.parse(Buffer.from(header, 'base64url').toString('utf8')), bytes }
}
