import type { CreativeObjectOpener } from './creativeObjectNavigation'
import { useState } from 'react'
import type { CreativeConversationEvent, CreativeTarget } from '../../../../shared/creative/contracts'
import type { VideoToolApi } from '../../../../shared/video'
import { CreativeArtifactCard } from './CreativeArtifactCard'
import { CreativeArtifactLocator } from './CreativeArtifactLocator'
import { creativeRunStatusLabel, creativeToolLabel } from './creativeActivityLabel'
import { creativeObjectIdentity } from './creativeObjectNavigation'

export function CreativeToolSummary({ event, finalTargets = [], api, language, onOpen }: Readonly<{ event: CreativeConversationEvent; finalTargets?: readonly CreativeTarget[]; api: VideoToolApi; language: 'zh' | 'en'; onOpen: CreativeObjectOpener }>) {
  const [expanded, setExpanded] = useState(false)
  return <details className="creative-activity" data-session-id={event.sessionId} data-turn-id={event.turnId} data-part-id={event.partId ?? event.sequence} data-tool-id={event.tool} onToggle={change => setExpanded(change.currentTarget.open)}>
    <summary>{(language === 'zh' ? event.messageZh : event.messageEn) ?? event.text ?? (language === 'zh' ? '正在处理作品' : 'Working on your project')}</summary>
    <small>{event.tool ? creativeToolLabel(event.tool, language) : ''}{event.tool && event.state ? ' · ' : ''}{event.state ? creativeRunStatusLabel(event.state, language) : ''}</small>
    {expanded ? event.targetRefs?.map(reference => {
      const Presentation = finalTargets.some(target => creativeObjectIdentity(target) === creativeObjectIdentity(reference)) ? CreativeArtifactLocator : CreativeArtifactCard
      return <Presentation key={creativeObjectIdentity(reference)} api={api} projectId={event.projectId} target={reference} language={language} onOpen={onOpen} />
    }) : null}
  </details>
}
