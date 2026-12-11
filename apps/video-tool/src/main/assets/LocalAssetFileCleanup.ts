import { dirname, unlink } from './LocalAssetUploadInfrastructure'

const sleep = (milliseconds: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, milliseconds))

export const removeOwnedLocalAssetFiles = async (
  localDirectory: string,
  filePaths: readonly string[],
): Promise<void> => {
  const uniquePaths = [...new Set(filePaths.filter((filePath) => dirname(filePath) === localDirectory))]
  await Promise.all(
    uniquePaths.map(async (filePath) => {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        try {
          await unlink(filePath)
          return
        } catch (error) {
          const fileError = error as NodeJS.ErrnoException
          if (fileError.code === 'ENOENT') return
          if (attempt === 2) {
            console.warn('[asset-library] local asset file cleanup failed')
            return
          }
          await sleep(150 * (attempt + 1))
        }
      }
    }),
  )
}
