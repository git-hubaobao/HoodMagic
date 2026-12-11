'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { createRequire } = require('node:module')

async function run() {
  const root = path.resolve(__dirname, '../..')
  const folder = path.resolve(process.argv[2] || '')
  const relative = path.relative(path.join(root, 'output'), folder)
  if (!relative || path.isAbsolute(relative) || relative === '..' || relative.startsWith(`..${path.sep}`)) {
    throw Error('Provide an existing actual App run directory inside repository output/')
  }
  const report = JSON.parse(fs.readFileSync(path.join(folder, 'report.json'), 'utf8'))
  const sharp = createRequire(path.join(root, 'apps/video-tool/package.json'))('sharp')
  const destination = fs.mkdtempSync(path.join(folder, 'visual-review-'))
  const escape = value => value.replace(/[&<>"']/g, character =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[character])
  const rows = []
  const sheets = []
  const width = 360, imageHeight = 230, labelHeight = 42, columns = 4, pageSize = 24
  for (let offset = 0; offset < report.captures.length; offset += pageSize) {
    const captures = report.captures.slice(offset, offset + pageSize)
    const composite = []
    for (const [index, capture] of captures.entries()) {
      const source = path.resolve(capture.file)
      const sourceRelative = path.relative(folder, source)
      if (path.isAbsolute(sourceRelative) || sourceRelative === '..' || sourceRelative.startsWith(`..${path.sep}`)) {
        throw Error('Screenshot must belong to the selected actual App run')
      }
      const bytes = fs.readFileSync(source)
      const image = await sharp(bytes).resize(width, imageHeight, {
        fit: 'contain', background: '#eeeeee',
      }).png().toBuffer()
      const left = (index % columns) * width, top = Math.floor(index / columns) * (imageHeight + labelHeight)
      const label = capture.name.match(/.{1,46}/g) || ['']
      const svg = Buffer.from(`<svg width="${width}" height="${labelHeight}">
        <rect width="100%" height="100%" fill="#eeeeee"/>
        <g fill="#171717" font-family="Segoe UI,Arial,sans-serif" font-size="11">
          ${label.slice(0, 2).map((line, i) => `<text x="6" y="${14 + 15 * i}">${escape(line)}</text>`).join('')}
        </g></svg>`)
      composite.push({ input: image, left, top }, { input: svg, left, top: top + imageHeight })
      rows.push({ source, name: capture.name, sha256: createHash('sha256').update(bytes).digest('hex'),
        sourceKind: 'Original Electron webContents.capturePage; contact sheet only resizes for review' })
    }
    const file = path.join(destination, `contact-${String(sheets.length + 1).padStart(2, '0')}.png`)
    await sharp({ create: { width: columns * width,
      height: Math.ceil(captures.length / columns) * (imageHeight + labelHeight),
      channels: 3, background: '#eeeeee' } }).composite(composite).png().toFile(file)
    sheets.push({ file, names: captures.map(capture => capture.name) })
  }
  fs.writeFileSync(path.join(destination, 'manifest.json'), JSON.stringify({
    report: path.join(folder, 'report.json'), sheets, rows,
    manualVisualReview: 'Unrun until reviewed; this script does not judge visuals',
  }, null, 2), { flag: 'wx' })
  console.log(JSON.stringify({ destination, screenshotCount: rows.length, sheets }, null, 2))
}
run().catch(error => { console.error(error); process.exitCode = 1 })
