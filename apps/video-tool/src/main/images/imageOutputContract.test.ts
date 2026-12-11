import { IMAGE_TASK_OUTPUT_CONTRACT_VERSION, type ImageTask } from '@hoodmagic/image-core'
import { describe, expect, it } from 'vitest'

import {
  freezeImageOutputContract,
  freezeImageOutputContractForPersistence,
  ImageOutputContractError,
  validateImageOutputContract,
} from './imageOutputContract'

const task = (request: Record<string, unknown>): Pick<ImageTask, 'request'> =>
  ({
    request: {
      size: '1536x2048',
      ...request,
    },
  }) as Pick<ImageTask, 'request'>

describe('freezeImageOutputContract', () => {
  it('freezes an exact target from the Main-created generation snapshot', () => {
    const contract = freezeImageOutputContract(task({}))

    expect(contract).toEqual({
      kind: 'fixed',
      mode: 'generation',
      expected: { width: 1536, height: 2048 },
    })
    expect(Object.isFrozen(contract)).toBe(true)
    expect(contract.kind === 'fixed' && Object.isFrozen(contract.expected)).toBe(true)
  })

  it('treats reference generation as a fixed request-size contract', () => {
    expect(freezeImageOutputContract(task({ referenceImageCount: 1 }))).toEqual({
      kind: 'fixed',
      mode: 'reference',
      expected: { width: 1536, height: 2048 },
    })
  })

  it('uses an explicit masked-edit override instead of the general request size', () => {
    expect(
      freezeImageOutputContract(
        task({
          editMode: 'masked_edit',
          editSizeOverride: '1024x1536',
        }),
      ),
    ).toEqual({
      kind: 'fixed',
      mode: 'masked_edit',
      expected: { width: 1024, height: 1536 },
    })
  })

  it('does not invent a default fixed size for a masked edit that sends no size', () => {
    expect(freezeImageOutputContract(task({ editMode: 'masked_edit' }))).toEqual({
      kind: 'provider_defined',
      mode: 'masked_edit',
    })
  })

  it('retains a succeeded pre-contract task as historical during read-only materialization', () => {
    const contract = freezeImageOutputContract({
      ...task({}),
      status: 'succeeded',
    })

    expect(contract).toEqual({
      kind: 'historical',
      mode: 'generation',
    })
    expect(Object.isFrozen(contract)).toBe(true)
    expect(validateImageOutputContract(contract, { width: 1536, height: 1024 })).toBeUndefined()
  })

  it('restores strict validation for a succeeded task marked by output persistence', () => {
    const contract = freezeImageOutputContract({
      ...task({}),
      status: 'succeeded',
      result: {
        artifactIds: ['artifact-portrait'],
        outputContractVersion: IMAGE_TASK_OUTPUT_CONTRACT_VERSION,
      },
    })

    expect(contract).toEqual({
      kind: 'fixed',
      mode: 'generation',
      expected: { width: 1536, height: 2048 },
    })
    expect(validateImageOutputContract(contract, { width: 1536, height: 1024 })).toEqual({
      expected: { width: 1536, height: 2048 },
      actual: { width: 1536, height: 1024 },
    })
  })

  it('keeps the write-time contract strict for a newly completing snapshot', () => {
    expect(freezeImageOutputContractForPersistence(task({}))).toEqual({
      kind: 'fixed',
      mode: 'generation',
      expected: { width: 1536, height: 2048 },
    })
  })

  it('rejects an invalid frozen size instead of rounding or selecting a fallback', () => {
    expect(() => freezeImageOutputContract(task({ size: 'auto' }))).toThrow(
      new ImageOutputContractError('image_output_contract_invalid'),
    )
  })
})

describe('validateImageOutputContract', () => {
  it('requires exact pixels rather than accepting a matching ratio', () => {
    const contract = freezeImageOutputContract(task({}))

    expect(validateImageOutputContract(contract, { width: 768, height: 1024 })).toEqual({
      expected: { width: 1536, height: 2048 },
      actual: { width: 768, height: 1024 },
    })
  })
})
