const { existsSync, readdirSync } = require('node:fs')
const { join } = require('node:path')

function verifySharpRuntime(resourcesDirectory) {
  const runtimeDirectory = join(resourcesDirectory, 'app.asar.unpacked', 'node_modules', '@img', 'sharp-win32-x64')
  const libDirectory = join(runtimeDirectory, 'lib')

  if (!existsSync(runtimeDirectory) || !existsSync(libDirectory)) {
    throw new Error(`Packaged sharp Windows x64 runtime is missing: ${runtimeDirectory}`)
  }

  const files = readdirSync(libDirectory)
  const sharpNativeFile = files.find((file) => /^sharp-win32-x64-\d+\.\d+\.\d+\.node$/.test(file))
  const requiredFiles = [
    sharpNativeFile,
    files.includes('libvips-42.dll') ? 'libvips-42.dll' : undefined,
    files.find((file) => /^libvips-cpp-.*\.dll$/.test(file)),
  ]
  const missingFiles = requiredFiles.filter((file) => !file)

  if (missingFiles.length > 0) {
    throw new Error(
      `Packaged sharp Windows x64 runtime is incomplete in ${libDirectory}; ` +
        `expected a sharp .node file and libvips DLLs.`,
    )
  }

  return requiredFiles
}

if (require.main === module) {
  const resourcesDirectory = process.argv[2]
  if (!resourcesDirectory) {
    throw new Error('Usage: node verify-sharp-runtime.cjs <resources-directory>')
  }

  console.log(verifySharpRuntime(resourcesDirectory).join('\n'))
}

module.exports = { verifySharpRuntime }
