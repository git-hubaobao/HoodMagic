import { createElement, type ComponentProps } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { KlingElementResourceSettings } from './KlingElementResourceSettings'

it.each([true, false])('localizes explicit Kling resource boundaries without reading accounts at mount (%s)', chinese => {
  const listKlingElementModels = vi.fn(async () => [])
  const unexpected = vi.fn(async () => { throw new Error('No resource operation is allowed during rendering') })
  const api = {
    listKlingElementModels, listKlingElements: unexpected, syncKlingElements: unexpected,
    createKlingElement: unexpected, refreshKlingElement: unexpected, deleteKlingElement: unexpected,
    getVoiceResourceScope: unexpected, syncVoiceResources: unexpected,
  } satisfies ComponentProps<typeof KlingElementResourceSettings>['api']
  const html = renderToStaticMarkup(createElement(KlingElementResourceSettings, { api, chinese }))
  expect(listKlingElementModels).not.toHaveBeenCalled()
  expect(unexpected).not.toHaveBeenCalled()
  expect(html).toContain(chinese ? '读取已配置账号' : 'Read configured accounts')
  expect(html).toContain(chinese ? '此操作可能产生供应商费用。' : 'Provider charges may apply.')
  expect(html).toContain(chinese ? '选择素材并创建主体' : 'Choose media and create subject')
  if (!chinese) expect(html).not.toContain('创建持久主体')
})
