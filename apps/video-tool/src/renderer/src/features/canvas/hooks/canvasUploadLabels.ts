import type { CanvasAssetSaveTarget } from '../../../workflow/canvasAssetSaveTarget'

export const canvasUploadSuccessLabel = (library: CanvasAssetSaveTarget, language: 'zh' | 'en'): string => {
  const destination =
    language === 'zh'
      ? { local: '本地素材', public_url: '云端素材', portrait: '本地人像分类' }
      : { local: 'local assets', public_url: 'cloud assets', portrait: 'local portraits' }
  return language === 'zh'
    ? `已上传到${destination[library]}并添加到当前节点`
    : `Uploaded to ${destination[library]} and added to this node`
}
