import type { CreativeAssistantError } from '../../shared/creative/contracts'
import { AgentInputRejectedBeforeSubmitError } from './runtime/AgentModelInputOutcome'
import { OpenCodeRuntimeTransportError } from './runtime/OpenCodeRuntimeConnection'

export class CreativeAssistantFailure extends Error {
  constructor(readonly detail: CreativeAssistantError) { super(detail.messageEn); this.name = 'CreativeAssistantFailure' }
}
const failure = (code:string,messageZh:string,messageEn:string,scope:CreativeAssistantError['scope'],action?:CreativeAssistantError['action'],retryable=false):CreativeAssistantError => ({code,messageZh,messageEn,scope,retryable,...(action?{action}:{})})
/** Persisted Main error DTO only. Never forward arbitrary operation/runtime fields. */
export function projectAssistantError(value:unknown):CreativeAssistantError|undefined {
  if(!value||typeof value!=='object'||Array.isArray(value))return undefined
  const error=value as Record<string,unknown>
  if(typeof error.code!=='string'||!/^[a-z][a-z0-9_]{0,100}$/u.test(error.code)||typeof error.messageZh!=='string'||typeof error.messageEn!=='string'||error.messageZh.length>4096||error.messageEn.length>4096||typeof error.retryable!=='boolean'||!['runtime','model','session','input','permission'].includes(String(error.scope)))return undefined
  const action=['install_runtime','choose_model','test_model','open_settings','review_operation'].includes(String(error.action))?error.action as CreativeAssistantError['action']:undefined
  return {code:error.code,messageZh:error.messageZh,messageEn:error.messageEn,retryable:error.retryable,scope:error.scope as CreativeAssistantError['scope'],...(action?{action}:{})}
}
export const assistantError = {
  runtimeMissing: () => failure('runtime_missing','请先安装助手环境，草稿已保留。','Install the assistant environment first. Your draft is preserved.','runtime','install_runtime'),
  runtimeCorrupt: () => failure('runtime_corrupt','助手环境校验失败，请修复安装。','Assistant environment verification failed. Repair the installation.','runtime','install_runtime'),
  runtimeInstalling: () => failure('runtime_installing','助手环境正在准备，请等待完成后发送；草稿已保留。','The assistant environment is being prepared. Wait for it to finish before sending; your draft is preserved.','runtime','install_runtime',true),
  modelMissing: () => failure('model_missing','请选择已配置的文本模型。','Choose a configured text model.','model','choose_model'),
  modelUnavailable: () => failure('model_unavailable','所选模型或连接不可用，请检查供应商设置。','The selected model or connection is unavailable. Check provider settings.','model','open_settings'),
  modelUnsupported: () => failure('model_protocol_unsupported','该模型协议尚未适配工具调用。','This model protocol does not support the adapted tool-calling path.','model','choose_model'),
  modelUntested: (retest=false) => failure(retest?'model_retest_required':'model_tool_test_required',retest?'模型或连接已变化，请重新测试工具能力。':'请测试所选模型的工具能力。',retest?'The model or connection changed. Retest tool calling.':'Test tool calling for the selected model.','model','test_model'),
  reconcile: (cause?:CreativeAssistantError) => failure('input_reconciliation_required',`${cause?`${cause.messageZh} `:''}上次提交结果未知，请先核对；不会自动重发。`,`${cause?`${cause.messageEn} `:''}A previous submission has an unknown outcome. Review it before continuing; it will not be resent.`,'session','review_operation'),
  paused: () => failure('session_paused','此会话已暂停，请继续此会话。','This conversation is paused. Resume this conversation.','session'),
  humanDecisionRequired: () => failure('human_decision_required','请先在当前会话中提交待决定事项，再继续。草稿已保留。','Wait for the saved human decision in this conversation before continuing. Your draft is preserved.','session'),
  humanDecisionReviewRequired: () => failure('human_decision_review_required','请先在当前会话中检查修改后的决定及已保留的成果，填写重审结论并确认，再明确继续。草稿已保留。','Review the changed human decision and retained results in this conversation, record and confirm your review, then explicitly continue. Your draft is preserved.','session'),
  controlScope: () => failure('creative_control_scope_invalid','控制范围或对象身份不正确；项目、会话和已有任务均未改变。请刷新后重试。','The control scope or target identity is invalid. The project, conversations and existing work are unchanged. Refresh and retry.','permission'),
  reference: () => failure('input_reference_changed','引用已变化、不可用或未获项目授权，请重新选择。','A reference changed, is unavailable or is not authorized for this project. Select it again.','permission'),
}
export function classifyAssistantError(error:unknown,origin:'runtime'|'input'='input'):CreativeAssistantError {
  if(error instanceof CreativeAssistantFailure)return error.detail
  if(error instanceof OpenCodeRuntimeTransportError)return error.phase==='starting'
    ?failure('runtime_start_failed','助手本地执行连接未能启动，输入和已有作品已保留。请重新打开应用后重试；这不是模型能力测试失败。','The local assistant connection could not start. Your input and saved work are preserved. Reopen the app and retry; this is not a model capability test failure.','runtime','open_settings')
    :failure('runtime_connection_interrupted','助手本地执行连接已中断，请核对当前会话的已有结果；原输入不会自动重发。','The local assistant connection was interrupted. Review the current conversation’s saved results; the original input will not be resent automatically.','runtime','review_operation')
  if(error instanceof AgentInputRejectedBeforeSubmitError){
    const code=error.observation.localRejections.at(-1)
    if(code==='agent_context_budget_exceeded')return failure(code,'当前输入与会话超出助手上下文预算，请缩短输入或新建会话；草稿已保留。','The input and conversation exceed the assistant context budget. Shorten the input or start a new conversation; your draft is preserved.','input')
    if(code==='agent_input_character_budget_exceeded')return failure(code,'输入超过所选模型的单次文字限制，请缩短输入；草稿已保留。','The input exceeds the selected model’s text limit. Shorten the input; your draft is preserved.','input')
    return failure('agent_token_budget_exceeded','当前请求的输出预算无效，请检查模型设置；草稿已保留。','The request output budget is invalid. Check the model settings; your draft is preserved.','input','open_settings')
  }
  const reason=error instanceof Error?error.message:String(error),code=(error as NodeJS.ErrnoException|undefined)?.code
  if(code==='human_decision_required')return assistantError.humanDecisionRequired()
  if(code==='human_decision_review_required')return assistantError.humanDecisionReviewRequired()
  if (code === 'session_deletion_outcome_unknown') return failure(code,'尚未收到删除回执，请重试原操作核对结果。','The delete operation was not acknowledged. Retry the original operation to check its outcome.','input',undefined,true)
  if (code === 'session_deletion_cleanup_pending') return failure(code,'会话删除已记录，本地运行数据尚未清理完成。请重试原操作。','Conversation removal is recorded, but local runtime cleanup is pending. Retry the original operation.','input',undefined,true)
  if (code === 'session_deletion_busy' || code === 'session_deletion_blocked') return failure(code,'这段会话暂不能删除，请先处理执行、队列或关联阻塞。','This conversation cannot be deleted yet. Settle the execution, queue or reference blockers.','input')
  if (code === 'session_deletion_impact_conflict' || code === 'session_deletion_revision_conflict' || code === 'project_deletion_impact_conflict' || code === 'project_deletion_revision_conflict') return failure(code,'此条目或其删除影响已变化，请刷新列表后再删除。','This item or its deletion impact changed. Refresh the list before deleting it.','input')
  if (code === 'session_deletion_owner_mismatch' || code === 'session_deletion_invalid_target' || code === 'session_deleted') return failure(code,'会话已不存在或不属于该项目，请刷新列表。','The conversation does not exist or does not belong to this project. Refresh the list.','input')
  if (code === 'project_deletion_blocked' || code === 'project_deletion_active_native_task') return failure(code,'暂不能删除此项目，请先处理关联引用或待核对的执行。','This project cannot be deleted yet. Resolve linked references or unreviewed execution first.','input')
  if (code === 'project_deletion_confirmation_required') return failure(code,'未能校验当前项目的删除影响，请刷新列表后再删除。','Could not verify the current project deletion impact. Refresh the list before deleting it.','input')
  if (code === 'session_deletion_confirmation_required') return failure(code,'永久删除需要确认当前影响。','Permanent deletion requires confirmation of the current impact.','input')
  if(code==='project_order_invalid')return failure(code,'请在未搜索的活动项目列表中重新排序；归档和回收站不参与排序。','Reorder the complete active project list with search cleared; archived and trashed projects are excluded.','input')
  if(code==='revision_conflict')return failure(code,'内容或项目列表已变化，请刷新后确认最新版本再操作。','The content or project list changed. Refresh and review its latest version before continuing.','input')
  if(code==='operation_identity_conflict')return failure(code,'原操作身份对应的内容不同，请保留原尝试并核对，不会自动重试。','The original operation identity belongs to different content. Keep and review the original attempt; it will not be retried automatically.','permission')
  if(code==='tool_approval_scope_invalid')return failure(code,'此审核属于其他项目或会话，请刷新相关会话。','This review belongs to another project or conversation. Refresh its owning conversation.','permission')
  if(code==='tool_approval_interrupted')return failure(code,'本次操作已停止或因重启中断，尚未执行；请发送新的明确指令。','This action stopped or was interrupted by a restart before execution. Send a new explicit instruction.','session')
  if(code==='tool_approval_rejected')return failure(code,'你已拒绝本次操作，作品未因该操作改变。','You rejected this action. It did not change the work.','session')
  if(code==='tool_approval_invalid'||code==='tool_approval_identity_changed')return failure(code,'审核身份或参数已变化，本次操作未执行，请刷新后核对。','The review identity or arguments changed. This action was not executed. Refresh and inspect it.','permission')
  const runtimeOrigin=origin==='runtime'||/opencode_|runtime_|invalid_runtime_zip|unexpected_runtime_archive_entry|duplicate_runtime_executable/.test(reason)
  if(/abort|cancel/i.test(reason))return runtimeOrigin?failure('runtime_install_cancelled','已取消安装，草稿已保留。','Installation cancelled. Your draft is preserved.','runtime','install_runtime',true):failure('assistant_operation_cancelled','操作已取消，草稿和已有作品已保留。','The operation was cancelled. Drafts and saved work are preserved.','input',undefined,true)
  if(/opencode_bundle_missing/.test(reason))return failure('runtime_bundle_missing','应用内置的助手环境文件缺失，请点击修复从官方来源下载当前应用兼容版本。','The bundled assistant environment is missing. Repair to download this app’s compatible version from the official source.','runtime','install_runtime',true)
  if(/opencode_bundle_corrupt/.test(reason))return failure('runtime_bundle_corrupt','应用内置的助手环境文件校验失败，请点击修复从官方来源重新获取兼容版本。','The bundled assistant environment failed verification. Repair to download the compatible version from the official source.','runtime','install_runtime',true)
  if(/opencode_runtime_in_use/.test(reason))return failure('runtime_in_use','助手环境正在使用中，未替换任何文件。请结束运行中的会话或模型测试后重试；如仍被占用，请重启应用。','The assistant environment is in use; no files were replaced. Finish running conversations or model tests and retry. Restart the app if it remains in use.','runtime','install_runtime',true)
  if(/opencode_runtime_maintenance/.test(reason))return assistantError.runtimeInstalling()
  if(/opencode_session_start_timeout/.test(reason))return failure('runtime_start_failed','助手本地会话准备超时，尚未提交模型请求，草稿和已有作品已保留。请重新打开应用后重试；这不是模型能力测试失败。','Local assistant session preparation timed out before any model request. Your draft and saved work are preserved. Reopen the app and retry; this is not a model capability test failure.','runtime','open_settings')
  if(/opencode_work_directory_too_long/.test(reason))return failure('runtime_work_directory_too_long','助手工作或临时目录超出 Windows 启动路径限制，输入已保留。请使用较短的应用数据目录。','The assistant work or temporary directory exceeds the Windows process-start path limit. Your input is preserved. Use a shorter application data directory.','runtime','open_settings')
  if(runtimeOrigin&&code==='ENOSPC')return failure('runtime_disk_full','助手环境无法写入：磁盘空间不足。请释放空间后重试，已有环境和草稿已保留。','The assistant environment could not be written because the disk is full. Free space and retry; the existing environment and draft are preserved.','runtime','install_runtime',true)
  if(runtimeOrigin&&code==='EACCES')return failure('runtime_file_access_denied','助手环境文件无法读取或写入，请检查目录权限和安全软件后重试。','The assistant environment files cannot be read or written. Check directory permissions and security software, then retry.','runtime','install_runtime',true)
  if(runtimeOrigin&&/hash|checksum|version_mismatch|invalid_runtime_zip|archive_entry/.test(reason))return assistantError.runtimeCorrupt()
  if(/download_failed/i.test(reason)||origin==='runtime'&&/fetch failed|network|ECONN|ENOTFOUND|ETIMEDOUT/i.test(reason))return failure('runtime_network_failed','下载连接失败，请检查网络后重试安装。','The download connection failed. Check the network and retry installation.','runtime','install_runtime',true)
  if(/fetch failed|network|ECONN|ENOTFOUND|ETIMEDOUT/i.test(reason))return failure('assistant_network_failed','网络请求未完成，请检查连接和当前操作状态。','The network request did not complete. Check the connection and current operation state.','input','open_settings',true)
  if(code==='EBUSY'||code==='EPERM'||/busy|locked/i.test(reason))return runtimeOrigin?failure('runtime_file_locked','环境文件被占用，请停止使用后重试。','Environment files are in use. Stop the active process and retry.','runtime','install_runtime',true):failure('input_original_locked','原件被占用或无法访问，请关闭占用程序或检查文件权限后重试。','The original is in use or inaccessible. Close the program using it or check file permissions, then retry.','input',undefined,true)
  if(/windows_x64_required/.test(reason))return failure('runtime_unsupported','助手环境需要 Windows x64。','The assistant environment requires Windows x64.','runtime','open_settings')
  if(/fixed OpenCode|runtime.*install/i.test(reason))return assistantError.runtimeMissing()
  if(/protocol.*adapted/i.test(reason))return assistantError.modelUnsupported()
  if(/model.*unavailable/i.test(reason))return assistantError.modelUnavailable()
  if(/Select an Agent model/.test(reason))return assistantError.modelMissing()
  if(/reconciliation|unknown.*outcome|no_resubmission/.test(reason))return assistantError.reconcile()
  return failure('assistant_operation_failed','操作未完成，请查看相关会话状态；草稿和已有作品已保留。','The operation did not complete. Review the conversation status; drafts and saved work are preserved.','input')
}
