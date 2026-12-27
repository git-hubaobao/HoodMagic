import { GlobalFonts } from '@napi-rs/canvas'

// Enumerate only usable family names, never host paths, font files or metadata.
export const validFamily = (name: string) =>
  name.length > 0 && name.length <= 128 && !/["\\/\p{Cc}]/u.test(name) && name === name.trim()
export function systemPhotoFonts() {
  return Array.from(new Set(GlobalFonts.families.map((f) => f.family).filter(validFamily))).sort((a, b) => a.localeCompare(b, 'zh-CN'))
}
export function requirePhotoFont(name: string) {
  if (!validFamily(name) || !systemPhotoFonts().includes(name)) {
    throw new Error('本机缺少所选字体，请换用已安装的字体。 / Select a font installed on this device.')
  }
}
