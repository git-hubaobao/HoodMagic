import { Unplug } from 'lucide-react'

// This is a view only. The owning node keeps its original data, ports and edges.
type Props = { language: 'zh' | 'en' } & (
  | { reason: 'unknown' | 'invalid'; retry?: never }
  | { reason: 'unavailable'; retry?: () => void }
)

export function PluginUnavailable({ language, reason, retry }: Props) {
  const zh = language === 'zh'
  const message = {
    unknown: zh ? '未知插件。已保留节点，无法执行。' : 'Unknown plugin. Cannot run this node.',
    invalid: zh ? '无法确认原作引用。已保留节点，无法执行。' : 'Unverified original reference. Node retained; execution blocked.',
    unavailable: zh ? '原作暂时无法读取，已保留引用。' : 'Could not load the original. Reference retained.',
  }
  return <>
    <small className="plugin-unavailable" role="status" data-reason={reason}>
      <Unplug size={16} aria-hidden />{message[reason]}
    </small>
    {reason === 'unavailable' && retry && <button type="button" className="nodrag nopan" onClick={retry}>
      {zh ? '重新读取' : 'Retry reading'}
    </button>}
  </>
}
