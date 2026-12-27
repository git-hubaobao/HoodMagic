// From apps/video-tool run node brand/render-icons.mjs. Keep original/ immutable.
import { readFile, writeFile } from 'node:fs/promises'
import sharp from 'sharp'

const file = path => new URL(path, import.meta.url)
const mark = await readFile(file('../src/renderer/public/brand-mark.svg'), 'utf8')
const paths = mark.match(/<path [^>]+\/>/g)
if (paths?.length !== 2) throw new Error('Expected hood and sparkle paths')
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 800" width="1024" height="1024">
  <rect width="800" height="800" rx="172" fill="#e6fe15"/>
  <g transform="translate(120 96)">
    ${paths.join('\n    ').replaceAll('#fff', '#19191d')}
  </g>
</svg>\n`
await writeFile(file('desktop.svg'), svg)
const sizes = [16, 20, 24, 32, 36, 40, 48, 64, 96, 128, 256]
const png = size => sharp(Buffer.from(svg)).resize(size, size).png().toBuffer()
const frames = await Promise.all(sizes.map(png))
const directory = Buffer.alloc(6 + sizes.length * 16)
directory.writeUInt16LE(1, 2)
directory.writeUInt16LE(sizes.length, 4)
let offset = directory.length
frames.forEach((image, i) => {
  const entry = 6 + 16 * i
  directory[entry] = directory[entry + 1] = sizes[i] % 256
  directory.writeUInt16LE(1, entry + 4)
  directory.writeUInt16LE(32, entry + 6)
  directory.writeUInt32LE(image.length, entry + 8)
  directory.writeUInt32LE(offset, entry + 12)
  offset += image.length
})
const ico = Buffer.concat([directory, ...frames])
const large = await png(1024)
for (const folder of ['../build', '../src/renderer/public']) {
  await writeFile(file(folder + '/icon.ico'), ico)
  await writeFile(file(folder + '/icon.png'), large)
}
await writeFile(file('../src/renderer/public/icon-36.png'), frames[sizes.indexOf(36)])
