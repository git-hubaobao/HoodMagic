import {describe,it,expect} from 'vitest'
import {specializedVideoIssue} from './specializedVideoReadiness'
import {videoReadinessLabel} from '../../views/generation/videoGenerationModel'
const editSession={receiptId:'local-receipt',selectionRevision:2,editMode:'removal' as const,quality:'std' as const}
describe('exact Kling edit session UI admission',()=>{
 it('requires an applied receipt independently of ordinary edit support',()=>{
  expect(specializedVideoIssue('edit',{},undefined,false,false,true)).toBe('kling_session_required')
  expect(videoReadinessLabel('kling_session_required',false)).toContain('selection')
 })
 it('allows only an exact typed receipt on the dedicated service',()=>{
  expect(specializedVideoIssue('edit',{kling:{editSession}},undefined,false,false,true)).toBeUndefined()
  expect(specializedVideoIssue('edit',{kling:{editSession}})).toBe('kling_unsupported')
  expect(specializedVideoIssue('reference',{kling:{editSession}},undefined,false,false,true)).toBe('kling_unsupported')
 })
 it('does not suppress stale native fields or malformed opaque receipts',()=>{
  expect(specializedVideoIssue('edit',{kling:{editSession,audio:'off'}},undefined,false,false,true)).toBe('kling_unsupported')
  expect(specializedVideoIssue('edit',{kling:{editSession:{...editSession,receiptId:'https://remote.invalid'}}},undefined,false,false,true)).toBe('kling_session_required')
 })
})
