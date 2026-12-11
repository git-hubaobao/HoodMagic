import { extractTextDocumentContext, TEXT_DOCUMENT_EXTENSIONS } from '../../documents/TextDocumentContext'
import { StoryboardInputError } from '../../../shared/workbench/storyboardValidation'

export const STORYBOARD_DOCUMENT_EXTENSIONS: readonly string[] = [...TEXT_DOCUMENT_EXTENSIONS]
/** Both surfaces use the same cancellable Main document compiler, including all PDF page images. */
export async function extractStoryboardDocumentContext(filePath: string, name: string, signal?: AbortSignal) {
  try { return await extractTextDocumentContext(filePath, name, signal) } catch (error) {
    signal?.throwIfAborted()
    throw new StoryboardInputError('storyboard_document_invalid', error instanceof Error ? error.message : 'The document could not be read.')
  }
}
/** Compatibility text-only reader; generation must use original document attachments. */
export async function extractStoryboardDocumentText(filePath: string, name: string): Promise<string> {
  const context = await extractStoryboardDocumentContext(filePath, name)
  if (!context.text) throw new StoryboardInputError('storyboard_document_invalid', 'This PDF has visual pages; use a document reference to include its page images.')
  return context.text
}
