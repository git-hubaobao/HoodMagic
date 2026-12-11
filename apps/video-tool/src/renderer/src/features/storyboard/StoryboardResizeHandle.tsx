import { useEffect, useRef } from 'react'

/** Preview geometry locally during a drag; persist one final value through the host's existing queue. */
export function StoryboardResizeHandle({axis,value,label,onPreview,onCommit,onCancel,disabled}:Readonly<{
  axis:'column'|'row';value:number;label:string;disabled:boolean
  onPreview(value:number):void;onCommit(value:number):void;onCancel():void
}>){
  const active=useRef<{pointerId:number;origin:number;value:number;latest:number;target:HTMLElement}|undefined>(undefined)
  const callbacks=useRef({onPreview,onCommit,onCancel});callbacks.current={onPreview,onCommit,onCancel}
  useEffect(()=>{
    const cancel=()=>{if(!active.current)return;active.current=undefined;callbacks.current.onCancel()}
    const key=(event:KeyboardEvent)=>{if(event.key==='Escape'&&active.current){event.preventDefault();event.stopPropagation();cancel()}}
    window.addEventListener('keydown',key,true);window.addEventListener('blur',cancel)
    return()=>{window.removeEventListener('keydown',key,true);window.removeEventListener('blur',cancel);cancel()}
  },[])
  // biome-ignore lint/a11y/useSemanticElements: This focusable pointer/keyboard splitter exposes adjustable value semantics; it is not a document rule.
  return <span role="separator" aria-label={label} aria-orientation={axis==='column'?'vertical':'horizontal'} aria-valuenow={Math.round(value)}
    tabIndex={disabled?-1:0} aria-disabled={disabled} data-storyboard-resize={axis} className={'storyboard-resize-handle storyboard-resize-'+axis}
    onClick={event=>{event.preventDefault();event.stopPropagation()}}
    onDoubleClick={event=>{event.preventDefault();event.stopPropagation()}}
    onPointerDown={event=>{if(disabled||event.button!==0)return;event.preventDefault();event.stopPropagation();event.currentTarget.setPointerCapture(event.pointerId);active.current={pointerId:event.pointerId,origin:axis==='column'?event.clientX:event.clientY,value,latest:value,target:event.currentTarget}}}
    onPointerMove={event=>{const drag=active.current;if(!drag||drag.pointerId!==event.pointerId)return;event.preventDefault();event.stopPropagation();drag.latest=drag.value+(axis==='column'?event.clientX:event.clientY)-drag.origin;callbacks.current.onPreview(drag.latest)}}
    onPointerUp={event=>{const drag=active.current;if(!drag||drag.pointerId!==event.pointerId)return;event.preventDefault();event.stopPropagation();active.current=undefined;callbacks.current.onCommit(drag.latest);if(drag.target.hasPointerCapture(event.pointerId))drag.target.releasePointerCapture(event.pointerId)}}
    onLostPointerCapture={()=>{if(active.current){active.current=undefined;callbacks.current.onCancel()}}}
    onPointerCancel={()=>{if(active.current){active.current=undefined;callbacks.current.onCancel()}}}
    onKeyDown={event=>{if(disabled)return;const negative=axis==='column'?'ArrowLeft':'ArrowUp',positive=axis==='column'?'ArrowRight':'ArrowDown';if(event.key!==negative&&event.key!==positive)return;event.preventDefault();event.stopPropagation();callbacks.current.onCommit(value+(event.key===positive?1:-1)*(event.shiftKey?20:4))}}/>
}
