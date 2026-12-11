import { mkdir, mkdtemp, readFile, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { ImageReferenceStagingService } from './imageReferenceStagingService'
import { type ImageArtifactProtocolHandler, registerImageArtifactProtocol } from './registerImageArtifactProtocol'
import { projectStagedReference } from './registerImageIpcProjection'

const ID = '11111111-1111-4111-8111-111111111111'
const createHarness = async () => {
  const root = join(process.cwd(), '../../tmp/staged-preview-tests')
  await mkdir(root, { recursive: true })
  const directory = await mkdtemp(join(root, 'preview-'))
  let now = Date.parse('2026-10-06T00:00:00Z')
  let retained: string[] = []
  const service = new ImageReferenceStagingService({
    directory,
    createId: () => ID,
    now: () => now,
    readDraftReferenceIds: () => retained,
  })
  const bytes = await sharp({ create: { width: 1800, height: 900, channels: 4, background: '#ff3344' } })
    .png()
    .toBuffer()
  const reference = await service.stageBytes({ name: 'picked.png', mimeType: 'image/png', bytes })
  let handler!: ImageArtifactProtocolHandler
  registerImageArtifactProtocol(
    {
      rootDirectory: directory,
      handle: (_scheme, value) => {
        handler = value
      },
    },
    () => undefined,
    { lookupStagedPreview: (id) => service.readPreview(id) },
  )
  return {
    service,
    reference,
    bytes,
    directory,
    handler,
    setNow: (value: number) => {
      now = value
    },
    retain: () => {
      retained = [ID]
    },
    unretain: () => {
      retained = []
    },
  }
}

describe('staged image controlled preview complete chain', () => {
  it('projects a pathless preview, serves a bounded decoded image and never refreshes TTL or persists a URL', async () => {
    const h = await createHarness()
    const dto = projectStagedReference(h.reference)
    const previewUrl = `hoodmagic-image://staged-reference/${ID}`
    expect(dto.previewUrl).toBe(previewUrl)
    const before = await readFile(join(h.directory, 'image-reference-index.json'), 'utf8')
    const response = await h.handler(new Request(previewUrl))
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('image/webp')
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    const metadata = await sharp(Buffer.from(await response.arrayBuffer())).metadata()
    expect(metadata.width).toBeLessThanOrEqual(1024)
    expect(metadata.height).toBeLessThanOrEqual(1024)
    expect((metadata.width ?? 0) / (metadata.height ?? 1)).toBe(2)
    expect(await readFile(join(h.directory, 'image-reference-index.json'), 'utf8')).toBe(before)
    expect(before).not.toContain('previewUrl')
    expect(JSON.stringify(dto)).not.toContain(h.directory)
    const head = await h.handler(new Request(previewUrl, { method: 'HEAD' }))
    expect(head.status).toBe(200)
    expect((await head.arrayBuffer()).byteLength).toBe(0)
  })

  it('denies a redirected staging-root junction instead of exposing an indexed file from another directory', async () => {
    const h = await createHarness()
    const redirected = `${h.directory}-redirected`
    await symlink(h.directory, redirected, process.platform === 'win32' ? 'junction' : 'dir')
    const service = new ImageReferenceStagingService({ directory: redirected })
    expect(await service.readPreview(ID)).toBeUndefined()
  })

  it('denies expired, released, unknown, tampered and path-shaped handles even after a preview was cached', async () => {
    const h = await createHarness()
    const url = `hoodmagic-image://staged-reference/${ID}`
    expect((await h.handler(new Request(url))).status).toBe(200)
    h.setNow(Date.parse(h.reference.expiresAt))
    expect((await h.handler(new Request(url))).status).toBe(404)
    h.retain()
    expect((await h.handler(new Request(url))).status).toBe(200)
    await writeFile(join(h.directory, `${ID}.png`), Buffer.from('not an image'))
    expect((await h.handler(new Request(url))).status).toBe(404)
    h.unretain()
    await h.service.release([ID])
    expect((await h.handler(new Request(url))).status).toBe(404)
    for (const path of ['../../private.png', '%2e%2e%2fprivate.png', `${ID}?path=C:/private.png`, 'unknown']) {
      expect((await h.handler(new Request(`hoodmagic-image://staged-reference/${path}`))).status).toBe(400)
    }
    expect(
      (await h.handler(new Request('hoodmagic-image://staged-reference/22222222-2222-4222-8222-222222222222'))).status,
    ).toBe(404)
  })

  it('rehydrates legacy retained drafts, strips stale/forged previews and verifies the file even for retained IDs', async () => {
    const h = await createHarness()
    const legacy = { ...h.reference, previewUrl: 'file:///C:/private.png', retention: 'chat_draft' as const }
    h.retain()
    h.setNow(Date.parse(h.reference.expiresAt))
    const restored = await h.service.projectChatDraftReferences([legacy])
    expect(restored[0]?.previewUrl).toBe(`hoodmagic-image://staged-reference/${ID}`)
    expect(restored[0]?.retention).toBe('chat_draft')
    await writeFile(join(h.directory, `${ID}.png`), Buffer.from('tampered'))
    const missing = await h.service.projectChatDraftReferences([legacy])
    expect(missing[0]?.name).toBe('picked.png')
    expect(missing[0]?.previewUrl).toBeUndefined()
    expect(missing[0]?.retention).toBeUndefined()
  })
  it('whitelists only the matching controlled preview in IPC and refuses Renderer-retention overrides', async () => {
    const h = await createHarness()
    expect(projectStagedReference({ ...h.reference, previewUrl: 'file:///C:/private.png' })).not.toHaveProperty(
      'previewUrl',
    )
    expect(projectStagedReference({ ...h.reference, previewUrl: 'https://private.invalid/signed' })).not.toHaveProperty(
      'previewUrl',
    )
    h.setNow(Date.parse(h.reference.expiresAt))
    const forged = await h.service.projectChatDraftReferences([{ ...h.reference, retention: 'chat_draft' }])
    expect(forged[0]).not.toHaveProperty('retention')
    expect(forged[0]).not.toHaveProperty('previewUrl')
    const unknown = await h.service.projectChatDraftReferences([
      { ...h.reference, referenceId: 'unknown', retention: 'chat_draft' },
    ])
    expect(unknown[0]).not.toHaveProperty('retention')
    expect(unknown[0]).not.toHaveProperty('previewUrl')
  })
})
