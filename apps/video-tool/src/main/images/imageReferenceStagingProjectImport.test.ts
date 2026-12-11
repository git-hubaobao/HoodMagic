import { createHash, randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, symlink, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import sharp from 'sharp'
import { expect, it } from 'vitest'
import type { ImageArtifact } from '@hoodmagic/image-core'
import { ImageReferenceStagingService } from './imageReferenceStagingService'

it('stages canonical imported project originals and rejects hash changes, arbitrary directories and junction escapes', async () => {
  const parent = resolve('../../tmp/canvas-import-image-staging'); await mkdir(parent, {recursive: true})
  const root = await mkdtemp(join(parent, 'case-')), imports = join(root, 'local-assets', 'project-imports')
  const workspace = randomUUID(), assetId = randomUUID(), directory = join(imports, workspace)
  await mkdir(directory, {recursive: true})
  const png = await sharp({create: {width: 3, height: 2, channels: 4, background: '#123456'}}).png().toBuffer()
  const filePath = join(directory, `${assetId}.png`); await writeFile(filePath, png)
  const hash = createHash('sha256').update(png).digest('hex')
  const canonical: ImageArtifact = {id: assetId, taskId: `local-asset:${assetId}`, outputId: assetId, outputIndex: 0, filePath, fileUrl: `hoodmagic-image://artifact/${assetId}`, mimeType: 'image/png', width: 3, height: 2, sizeBytes: png.length, source: 'provider_base64', contentHash: hash, contentIdentity: `sha256:${hash}`, promotions: [], createdAt: ''}
  const service = new ImageReferenceStagingService({directory: join(root, 'staging'), artifactDirectory: join(root, 'generated'), projectImportDirectory: imports, lookupArtifact: id => id === assetId ? canonical : undefined, readArtifact: artifact => readFile(artifact.filePath)} as ConstructorParameters<typeof ImageReferenceStagingService>[0])
  await expect(service.stageArtifact({...canonical, filePath: join(root, 'caller-forged.png')})).resolves.toMatchObject({source: 'staged_file', mimeType: 'image/png'})
  await writeFile(filePath, await sharp({create: {width: 3, height: 2, channels: 4, background: '#654321'}}).png().toBuffer())
  await expect(service.stageArtifact(canonical)).rejects.toMatchObject({code: 'image_artifact_invalid'})
  await writeFile(filePath, png)
  const outside = join(root, 'outside'); await mkdir(outside); await writeFile(join(outside, `${assetId}.png`), png)
  canonical.filePath = join(outside, `${assetId}.png`)
  await expect(service.stageArtifact(canonical)).rejects.toMatchObject({code: 'image_artifact_invalid'})
  const junction = join(imports, randomUUID()); await symlink(outside, junction, 'junction')
  canonical.filePath = join(junction, `${assetId}.png`)
  await expect(service.stageArtifact(canonical)).rejects.toMatchObject({code: 'image_artifact_invalid'})
})
