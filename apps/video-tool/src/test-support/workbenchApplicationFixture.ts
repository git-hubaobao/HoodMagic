import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ImportedResultContent } from '../shared/workbench/importedResults'
import { SqliteGenerationRepository } from '../main/features/generation/sqlite/SqliteGenerationRepository'
import { ManagedContentStore } from '../main/workbench/library/ManagedContentStore'
import { portableProjectTestFixture } from '../main/workbench/projects/PortableProjectTestFixture'
import { assemblePortableProject } from '../main/workbench/projects/PortableProjectAssembly'
import { writeProjectContainer } from '../main/workbench/projects/ProjectContainerWriter'
import { DirectorRawVideoEncoder, verifyDirectorVideo } from '../main/workbench/director/DirectorEncoder'

/** Reuses the reference-closure fixture, replacing its header-only container probe
 * with an actually encoded and decoded movie for the production-window audit. */
export async function createWorkbenchApplicationFixture(root: string) {
  await mkdir(root, { recursive: true })
  const dataDirectory = join(root, 'source-profile'); await mkdir(dataDirectory)
  const database = new SqliteGenerationRepository(join(dataDirectory, 'generation.sqlite'))
  try {
    const fixture = await portableProjectTestFixture(dataDirectory, database)
    const movie = join(root, 'Playable original.mov')
    const spec = { width: 320, height: 180, fps: 24 as const, frameCount: 24 }
    const encoder = new DirectorRawVideoEncoder(spec, movie)
    try {
      const pixels = new Uint8Array(spec.width * spec.height * 4)
      for (let frame = 0; frame < spec.frameCount; frame += 1) {
        for (let y = 0; y < spec.height; y += 1) for (let x = 0; x < spec.width; x += 1) {
          const index = (y * spec.width + x) * 4
          pixels[index] = x < 160 ? 230 : 30; pixels[index + 1] = frame * 8; pixels[index + 2] = y < 90 ? 210 : 40; pixels[index + 3] = 255
        }
        await encoder.writeFrame(frame, pixels)
      }
      await encoder.finish()
    } finally { await encoder.cancel() }
    const videoFacts = await verifyDirectorVideo(movie, spec)
    const managed = new ManagedContentStore(dataDirectory, database), imported = await managed.importFile(movie), video = await managed.resolve(imported.content.id)
    const previous = fixture.bundle.results.find((snapshot) => snapshot.mediaKind === 'video')!.outputs[0]!.content
    if (previous.kind !== 'managed') throw new Error('The original closure fixture must contain video')
    const replace = (content: ImportedResultContent): ImportedResultContent => content.kind === 'managed' && content.contentId === previous.contentId
      ? { ...content, contentId: video.content.id, sha256: video.content.sha256, mimeType: video.content.mimeType, sizeBytes: video.content.sizeBytes, width: spec.width, height: spec.height, durationMs: 1000 }
      : content
    const bundle = { ...fixture.bundle, materials: fixture.bundle.materials.map((item) => ({ ...item, content: replace(item.content) })), results: fixture.bundle.results.map((snapshot) => ({ ...snapshot, outputs: snapshot.outputs.map((output) => ({ ...output, content: replace(output.content) })) })) }
    const assembled = assemblePortableProject(bundle, [...fixture.originals, video])
    const folder = join(root, 'Full original project.hoodproject'), archive = join(root, 'Full original project.zip')
    await writeProjectContainer({ destination: folder, format: 'folder', entries: assembled.entries, protectedDataDirectory: dataDirectory })
    await writeProjectContainer({ destination: archive, format: 'zip', entries: assembled.entries, protectedDataDirectory: dataDirectory })
    const textNode = bundle.canvas.nodes.find((node) => node.type === 'text_generation')!
    const expected = { folder, archive, originalMovie: movie, videoFacts, nodeCount: bundle.canvas.nodes.length, edgeCount: bundle.canvas.edges.length, body: textNode.type === 'text_generation' ? textNode.data.documentText : '', originals: assembled.bundle.manifest.files.filter((file) => file.path.startsWith('blobs/')).map((file) => ({ ...file, contentId: file.path.slice('blobs/'.length) })), sourceCanvas: bundle.canvas }
    await writeFile(join(root, 'expected.json'), JSON.stringify(expected, null, 2), { flag: 'wx' })
    if (!(await readFile(movie)).length) throw new Error('The encoded fixture movie is empty')
    return expected
  } finally { await database.close() }
}
