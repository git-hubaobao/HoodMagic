import { type ComponentPropsWithoutRef, type JSX, type RefCallback, useCallback, useEffect, useState } from 'react'

type VisibilityState<T extends Element> = Readonly<{
  element: T | null
  isVisible: boolean
  ref: RefCallback<T>
}>

const usePreviewVisibility = <T extends Element>(): VisibilityState<T> => {
  const [element, setElement] = useState<T | null>(null)
  const [isVisible, setIsVisible] = useState(() => typeof IntersectionObserver === 'undefined')
  const ref = useCallback<RefCallback<T>>((nextElement) => setElement(nextElement), [])

  useEffect(() => {
    if (!element) return
    if (typeof IntersectionObserver === 'undefined') {
      setIsVisible(true)
      return
    }

    const observer = new IntersectionObserver(
      ([entry]) => {
        setIsVisible(entry?.isIntersecting === true)
      },
      { rootMargin: '200px' },
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [element])

  return { element, isVisible, ref }
}

type LazyImagePreviewProps = Readonly<
  Omit<ComponentPropsWithoutRef<'img'>, 'alt' | 'loading' | 'src'> & {
    alt: string
    src?: string | undefined
  }
>

export const LazyImagePreview = ({ alt, src, ...props }: LazyImagePreviewProps): JSX.Element => {
  const { isVisible, ref } = usePreviewVisibility<HTMLImageElement>()

  return <img {...props} alt={alt} loading="lazy" ref={ref} src={isVisible ? src : undefined} />
}

type LazyVideoPreviewProps = Readonly<
  Omit<ComponentPropsWithoutRef<'video'>, 'src'> & {
    src?: string | undefined
  }
>

const unloadVideo = (video: HTMLVideoElement): void => {
  video.pause()
  video.removeAttribute('src')
  video.load()
}

export const LazyVideoPreview = ({ src, ...props }: LazyVideoPreviewProps): JSX.Element => {
  const { element: video, isVisible, ref } = usePreviewVisibility<HTMLVideoElement>()

  useEffect(() => {
    if (!video) return
    if (isVisible) {
      video.load()
      return
    }
    unloadVideo(video)
  }, [isVisible, video])

  useEffect(() => {
    if (!video) return
    return () => unloadVideo(video)
  }, [video])

  return <video {...props} ref={ref} src={isVisible ? src : undefined} />
}
