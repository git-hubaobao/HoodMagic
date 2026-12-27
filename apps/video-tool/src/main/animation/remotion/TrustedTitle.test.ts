import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { expect, it } from 'vitest'
import { createAnimationContent } from '../../../shared/animation/model'
import { titlePage, titleProps } from './TrustedTitle'

const fixture = () => {
  const content = createAnimationContent('Hello </script><script>inert()</script>', 'remotion-title', key => key)
  const audio = { id:'track', assetId:'wav', startFrame:5, trimStartSeconds:0, durationFrames:20, volume:0.8 }
  const asset = { id:'wav', name:'private-track.wav', mimeType:'audio/wav', sha256:'a'.repeat(64), contentId:'a'.repeat(64) + '.wav' }
  return { ...content, assets:[asset], audio:[audio] }
}

it('keeps all audio identities and source details out of the composition', () => {
  const props = titleProps(fixture())
  expect(Object.keys(props).sort()).toEqual(['background','fps','frameCount','height','layers','width'])
  expect(JSON.stringify(props)).not.toContain('private-track')
})

it('rejects duplicate audio identities, undeclared assets, external compositions and nonaudio media', () => {
  const content = fixture()
  const original = content.assets[0]!
  for (const invalid of [{...content,audio:[...content.audio,...content.audio]}, {...content,assets:[]},
    {...content,source:'other'}, {...content,assets:[{...original,mimeType:'image/png'}],audio:[]}]) {
    expect(()=>titleProps(invalid)).toThrow()
  }
})

it('contains text in inert JSON, forbids connections and rejects a malformed built-in bundle', async () => {
  const root = resolve('../../tmp/f-animation')
  await mkdir(root,{recursive:true})
  const path = join(await mkdtemp(join(root,'title-')),'synthetic.js')
  await writeFile(path, 'void 0')
  const page = await titlePage(fixture(),path)
  expect(page).toContain("connect-src 'none'")
  expect(page).toContain("worker-src 'none'")
  expect(page).not.toContain('<script>inert()')
  expect(page).not.toContain('private-track')
  expect(page.match(/<script/g)).toHaveLength(2)
  await writeFile(path, '</script>')
  await expect(titlePage(fixture(),path)).rejects.toThrow('Invalid trusted composition bundle')
})
