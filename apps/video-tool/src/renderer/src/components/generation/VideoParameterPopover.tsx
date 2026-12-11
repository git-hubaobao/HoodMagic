import { PopoverSurface, type PopoverSurfaceProps } from '../PopoverSurface'
import './composer-parameters.css'

export function VideoParameterPopover({ className = '', ...props }: PopoverSurfaceProps) {
  return <PopoverSurface {...props} className={`video-parameter-popover ${className}`} />
}
