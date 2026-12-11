import type { ComponentProps, ReactNode } from 'react'
import { GenerationComposerContent } from './GenerationComposerContent'
import './audio-generation-content.css'

/** Shared audio writing layout. Host state and supplier actions stay outside this content layer. */
export function AudioGenerationComposerContent({ music, dormantDescription, language, authoringControls,
  lyrics, lyricsTemplate, musicActions, prompt, references, hasReferences, toolbarExtras, ...props }: Omit<ComponentProps<typeof GenerationComposerContent>, 'topContent' | 'prompt'> & {
  music: boolean
  dormantDescription: boolean
  language: 'zh' | 'en'
  authoringControls?: ReactNode
  lyrics?: ReactNode
  lyricsTemplate?: ReactNode
  musicActions?: ReactNode
  prompt: ReactNode
}) {
  return <div className="audio-generation-composer">
    <GenerationComposerContent {...props}
      hasReferences={!music && Boolean(hasReferences)} references={music ? null : references}
      toolbarExtras={toolbarExtras || music && lyricsTemplate ? <div className="audio-generation-composer__templates">{toolbarExtras}{music ? lyricsTemplate : null}</div> : null}
      topContent={music ? authoringControls : null}
      prompt={music ? <div className="audio-generation-composer__writing">
        {!dormantDescription ? <label className="canvas-music-description"><span>{language === 'zh' ? '音乐描述' : 'Music description'}</span>{prompt}</label> : null}
        {lyrics}
        {hasReferences || musicActions ? <div className="audio-generation-composer__references-actions">
          {hasReferences ? references : null}
          {musicActions}
        </div> : null}
      </div> : prompt} />
  </div>
}
