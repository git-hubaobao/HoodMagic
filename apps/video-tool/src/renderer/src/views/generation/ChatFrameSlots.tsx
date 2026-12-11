import { ArrowLeftRight, Plus, X } from 'lucide-react'
import { MaterialPreview } from '../../components/generation/ComposerMaterialStack'
import type { GenerateViewController } from './useGenerateViewController'

export function ChatFrameSlots({ controller: c }: { controller: GenerateViewController }) {
  const zh = c.language === 'zh'
  const roles: ('first_frame' | 'last_frame')[] =
    c.videoGenerationMode === 'first_last_frame'
      ? ['first_frame', 'last_frame']
      : c.videoGenerationMode === 'last_frame'
        ? ['last_frame']
        : ['first_frame']
  const first = c.selectedMedia.filter((item) => item.role === 'first_frame' && item.type === 'Image')
  const last = c.selectedMedia.filter((item) => item.role === 'last_frame' && item.type === 'Image')
  const invalid = c.selectedMedia.filter(
    (item) => item.type !== 'Image' || !roles.includes(item.role as 'first_frame' | 'last_frame'),
  )
  return (
    <div className="chat-frame-slots" data-composer-fixed-materials="true">
      {roles.map((role, index) => {
        const items = role === 'first_frame' ? first : last
        const item = items[0]
        const label = role === 'first_frame' ? (zh ? '首帧' : 'First frame') : zh ? '尾帧' : 'Last frame'
        return (
          <div className="chat-frame-slots__position" key={role}>
            {index === 1 ? (
              <button
                type="button"
                className="chat-frame-slots__swap"
                aria-label={zh ? '交换首尾帧' : 'Swap frames'}
                disabled={first.length !== 1 || last.length !== 1}
                onClick={c.swapVideoFrames}
              >
                <ArrowLeftRight size={16} aria-hidden="true" />
              </button>
            ) : null}
            <div className="chat-frame-slot" data-frame-role={role}>
              <button
                type="button"
                className="chat-frame-slot__select"
                aria-label={label}
                title={item?.name ?? label}
                onClick={() => void c.openFrameSlot(role)}
                onFocus={() => c.selectFrameTarget(role)}
                onPaste={(event) => {
                  const files = Array.from(event.clipboardData.files)
                  if (files.length) {
                    event.preventDefault()
                    c.selectFrameTarget(role)
                    void c.uploadFilesToAssetLibrary(files)
                  }
                }}
                onDragOver={(event) => event.preventDefault()}
                onDrop={(event) => {
                  event.preventDefault()
                  event.stopPropagation()
                  c.selectFrameTarget(role)
                  void c.uploadFilesToAssetLibrary(Array.from(event.dataTransfer.files))
                }}
              >
                <span className="chat-frame-slot__preview">
                  {item ? (
                    <MaterialPreview
                      key={item.id}
                      item={{
                        id: item.id,
                        label: item.name,
                        kind: 'Image',
                        previewUrl: item.previewUrl,
                        unavailable: item.missing
                          ? zh
                            ? '素材缺失，请重新添加'
                            : 'Missing image; add again'
                          : undefined,
                      }}
                    />
                  ) : (
                    <Plus size={20} aria-hidden="true" />
                  )}
                </span>
                <span className="chat-frame-slot__label">{label}</span>
              </button>
              {item ? (
                <button
                  type="button"
                  className="chat-frame-slot__remove"
                  aria-label={`${zh ? '移除' : 'Remove '}${label}`}
                  title={`${zh ? '移除' : 'Remove '}${label}`}
                  onClick={(event) => {
                    event.stopPropagation()
                    event.currentTarget.parentElement
                      ?.querySelector<HTMLButtonElement>('.chat-frame-slot__select')
                      ?.focus()
                    c.removeMedia(item.id)
                  }}
                >
                  <X size={16} aria-hidden="true" />
                </button>
              ) : null}
            </div>
            {items.length > 1 ? (
              <details>
                <summary>{zh ? '重复帧' : 'Duplicate frame'}</summary>
                {items.slice(1).map((extra) => (
                  <button type="button" key={extra.id} onClick={() => c.removeMedia(extra.id)}>
                    {extra.name} ×
                  </button>
                ))}
              </details>
            ) : null}
          </div>
        )
      })}
      {invalid.length ? (
        <details>
          <summary>{zh ? '不兼容素材' : 'Incompatible references'}</summary>
          {invalid.map((item) => (
            <button type="button" key={item.id} onClick={() => c.removeMedia(item.id)}>
              {item.name} ×
            </button>
          ))}
        </details>
      ) : null}
    </div>
  )
}
