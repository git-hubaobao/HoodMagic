import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

import { parseCreateTask } from './registerImageIpcValidation'

const sourcePath = fileURLToPath(new URL('./registerImageIpcValidation.ts', import.meta.url))

describe('registerImageIpcValidation V4 retirement', () => {
  it('accepts only image task and staged-reference input', () => {
    expect(() =>
      parseCreateTask([
        {
          providerProfileId: 'provider-1',
          modelConfigId: 'model-1',
          prompt: 'test',
          size: '1024x1024',
          quality: 'auto',
          outputFormat: 'png',
          count: 1,
          origin: { kind: 'chat', workspaceItemId: 'workspace-1' },
          protocol: 'openai.images',
        },
      ]),
    ).toThrow('request contains an unknown field.')
  })

  it('contains no V4 provider, model, credential, or protocol parser surface', () => {
    const source = readFileSync(sourcePath, 'utf8')

    expect(source).not.toMatch(
      /parse(Create|Update)(MediaModel|Profile|Model)|MEDIA_PROTOCOLS|parse(Credential|AudioCapabilities|TextCapabilities)|baseUrl/u,
    )
  })
})
