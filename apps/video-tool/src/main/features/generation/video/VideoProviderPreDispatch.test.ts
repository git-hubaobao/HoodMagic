import {describe,it,expect} from 'vitest'
import {VideoProviderError} from '@hoodmagic/provider-adapters'
import {isVideoPreDispatchFailure} from '../../../videoTaskCoordinatorContracts'
import {toVideoProviderGatewayError} from './VideoProviderGatewayErrors'
describe('shared Chat and Canvas known pre-dispatch classification',()=>{
 it.each(['kling_edit_video_invalid','kling_edit_session_required','kling_edit_selection_required','kling_edit_parameter_invalid','kling_edit_image_count','kling_edit_image_invalid','kling_edit_prompt_invalid','kling_edit_submission_required','kling_edit_preparation_invalid','minimax_video_agent_input_invalid'])('%s is rejected before a generation POST',code=>{
  const error=new VideoProviderError(code,'Synthetic validation')
  expect(isVideoPreDispatchFailure(error)).toBe(true)
  const result=toVideoProviderGatewayError(error,'create')
  expect(result.code).toBe('video_provider_create_rejected')
  expect(result.submissionOutcomeUnknown).toBe(false)
 })
 it.each(['kling_edit_session_mismatch','kling_response_invalid','kling_api_error','kling_task_identity_missing','minimax_video_agent_response_invalid','minimax_video_agent_task_missing'])('%s cannot prove that creation did not execute',code=>{
  const error=new VideoProviderError(code,'Synthetic after-dispatch error')
  expect(isVideoPreDispatchFailure(error)).toBe(false)
  expect(toVideoProviderGatewayError(error,'create').submissionOutcomeUnknown).toBe(true)
 })
 it('a transport failure remains unknown rather than becoming safe to resubmit',()=>{
  expect(toVideoProviderGatewayError(new Error('synthetic timeout'),'create').submissionOutcomeUnknown).toBe(true)
 })
})
