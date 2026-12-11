'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')

const assertContained = (root, candidate, label) => {
  const relative = path.relative(root, candidate)
  if (path.isAbsolute(relative) || relative === '..' || relative.startsWith(`..${path.sep}`)) {
    throw Error(`${label} must stay within the repository`)
  }
}

const resolveOptionalAuditInput = (root, value, label, directory = false) => {
  if (!value) return null
  const file = path.resolve(root, value)
  assertContained(root, file, label)
  if (!fs.existsSync(file)) throw Error(`${label} does not exist: ${file}`)
  assertContained(fs.realpathSync(root), fs.realpathSync(file), label)
  const stat = fs.statSync(file)
  if (directory ? !stat.isDirectory() : !stat.isFile()) {
    throw Error(`${label} must be a ${directory ? 'directory' : 'file'}: ${file}`)
  }
  return file
}

const readReferenceImages = (root, value) => {
  const directory = resolveOptionalAuditInput(root, value, 'Reference directory', true)
  if (!directory) return []
  return ['reference-01-annotating.png', 'reference-02-dialog-input.png', 'reference-03-outer-input.png']
    .map(name => {
      const file = resolveOptionalAuditInput(root, path.join(directory, name), 'Reference image')
      return { file, sha256: createHash('sha256').update(fs.readFileSync(file)).digest('hex') }
    })
}

module.exports = { readReferenceImages, resolveOptionalAuditInput }
