import * as THREE from 'three'
import type { DirectorAssetReference } from '../../../../../shared/workbench/director'

export type DirectorTextureBytes = Readonly<{ bytes: Uint8Array; mimeType: string }>
export type DirectorTextureRead = (asset: DirectorAssetReference) => Promise<DirectorTextureBytes>
export const DIRECTOR_TEXTURE_PIXELS = 32 * 1024 * 1024

/** The decoded image, object URL and GPU texture share one lifetime. GPU upload
 * may occur on a later frame or after context restoration, not at image onload. */
export async function loadDirectorTextures(assets: readonly DirectorAssetReference[], read: DirectorTextureRead, transport: 'blob' | 'data' = 'blob'): Promise<{ textures: ReadonlyMap<string, THREE.Texture>; dispose(): void }> {
  const textures = new Map<string, THREE.Texture>(), urls = new Set<string>()
  let pixels = 0
  const dispose = () => {
    for (const texture of textures.values()) texture.dispose()
    textures.clear()
    for (const url of urls) URL.revokeObjectURL(url)
    urls.clear()
  }
  try {
    for (const asset of assets) {
      const data = await read(asset)
      if (!(data.bytes instanceof Uint8Array) || data.bytes.byteLength !== asset.sizeBytes || data.mimeType !== asset.mimeType || !['image/png', 'image/jpeg', 'image/webp'].includes(data.mimeType)) throw new Error('The scene texture does not match its verified original.')
      const blob = new Blob([new Uint8Array(data.bytes)], { type: data.mimeType })
      const url = transport === 'blob' ? URL.createObjectURL(blob) : await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onerror = () => reject(reader.error ?? new Error('The verified texture could not be decoded.'))
        reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('The verified texture could not be decoded.'))
        reader.readAsDataURL(blob)
      })
      if (transport === 'blob') urls.add(url)
      const texture = await new THREE.TextureLoader().loadAsync(url)
      textures.set(asset.id, texture)
      const image = texture.image as HTMLImageElement
      await image.decode()
      pixels += image.naturalWidth * image.naturalHeight
      if (!image.naturalWidth || !image.naturalHeight || image.naturalWidth > 4096 || image.naturalHeight > 4096 || pixels > DIRECTOR_TEXTURE_PIXELS) { texture.dispose(); throw new Error('The scene texture dimensions exceed the render memory limit.') }
      texture.colorSpace = THREE.SRGBColorSpace; texture.anisotropy = 4
    }
    return { textures, dispose }
  } catch (error) { dispose(); throw error }
}
