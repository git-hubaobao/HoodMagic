import type { ClipboardEvent, DragEvent, KeyboardEvent } from 'react'
import type { buildGenerationDerivedState } from './generationDerivedState'
import type { createImageGenerationActions } from './imageGenerationActions'
import type { useImageComposerState } from './useImageComposerState'
import type { useVideoComposerState } from './useVideoComposerState'
import type { createVideoGenerationActions } from './videoGenerationActions'

export function createGenerationInputActions(
  dependencies: ReturnType<typeof useImageComposerState> &
    ReturnType<typeof useVideoComposerState> &
    ReturnType<typeof buildGenerationDerivedState> &
    ReturnType<typeof createVideoGenerationActions> &
    ReturnType<typeof createImageGenerationActions>,
) {
  const {
    setPrompt,
    mentionOpen,
    setMentionOpen,
    setMentionTab,
    setAssetSearch,
    setDragActive,
    canSubmit,
    canSubmitImage,
    uploadFilesToAssetLibrary,
    submitVideo,
    submitImage,
  } = dependencies

  const handlePromptChange = (value: string): void => {
    setPrompt(value)
    if (value.endsWith('@')) {
      setMentionTab('library')
      setAssetSearch('')
      setMentionOpen(true)
    }
  }

  const handlePaste = (event: ClipboardEvent<HTMLTextAreaElement>): void => {
    const files = Array.from(event.clipboardData.files)
    const imageItems = Array.from(event.clipboardData.items)
      .filter((item) => item.kind === 'file')
      .map((item) => item.getAsFile())
      .filter((file): file is File => Boolean(file))
    const pastedFiles = files.length > 0 ? files : imageItems

    if (pastedFiles.length === 0) {
      return
    }

    event.preventDefault()
    void uploadFilesToAssetLibrary(pastedFiles)
  }

  const handleDrop = (event: DragEvent<HTMLDivElement>): void => {
    event.preventDefault()
    setDragActive(false)
    const files = Array.from(event.dataTransfer.files)
    void uploadFilesToAssetLibrary(files)
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.key === 'Escape' && mentionOpen) {
      event.preventDefault()
      setMentionOpen(false)
      return
    }

    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      event.preventDefault()
      if (canSubmit) {
        void submitVideo()
      }
    }
  }

  const handleImageKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      event.preventDefault()
      if (canSubmitImage) void submitImage()
    }
  }

  return {
    handlePromptChange,
    handlePaste,
    handleDrop,
    handleKeyDown,
    handleImageKeyDown,
  }
}
