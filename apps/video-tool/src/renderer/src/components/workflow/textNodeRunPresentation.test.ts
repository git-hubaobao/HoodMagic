import { describe, expect, it } from 'vitest'
import { textNodeRunPresentation } from './textNodeRunPresentation'

describe('text activity comes from per-run Main capabilities', () => {
  it('does not restore a historical unknown lock from a stale running set', () => {
    expect(textNodeRunPresentation([{ status: 'submission_unknown' }], true)).toMatchObject({ active: false, canCancel: false, submissionUnknown: true })
  })
  it('honors explicit inactivity even while the persisted phase is submitting', () => {
    expect(textNodeRunPresentation([{ status: 'submitting', execution: { localActive: false, canCancel: false, canRecoverLocal: false, canQueryProvider: false } }], true)).toMatchObject({ active: false, canCancel: false })
  })
  it('retains local cancellation only while Main projects a live execution', () => {
    expect(textNodeRunPresentation([{ status: 'submission_unknown', execution: { localActive: true, canCancel: true, canRecoverLocal: false, canQueryProvider: false } }])).toMatchObject({ active: true, canCancel: true })
  })
})
