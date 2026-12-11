import { unlink } from 'node:fs/promises'

export const removeAudioArtifactFileBestEffort = async (path: string): Promise<void> => {
  try {
    await unlink(path)
  } catch {
    // Cleanup is idempotent and best effort.
  }
}
