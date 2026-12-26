// 首屏和工作区的滚动位置独立于搜索结果。设置命令直接定位到工作区。
import { useLayoutEffect, useRef, useState, type UIEvent } from 'react'

export function useWallpaperPages(nav: string, booting: boolean) {
  const searchField = useRef<HTMLInputElement>(null)
  const pages = useRef<HTMLDivElement>(null)
  const [featured, setFeatured] = useState(true)
  const [browsed, setBrowsed] = useState(false)

  // 外层只在首屏与工作区间翻页。网格、设置页仍由各自的滚动容器处理。
  useLayoutEffect(() => {
    if (booting || nav === 'discover' || !pages.current) return
    pages.current.scrollTo({ top: pages.current.clientHeight, behavior: 'instant' })
    setFeatured(false)
    setBrowsed(true)
  }, [nav, booting])

  function browse() {
    const container = pages.current
    if (container) container.scrollTo({ top: container.clientHeight })
    searchField.current?.focus({ preventScroll: true })
  }

  function onScroll({ currentTarget }: UIEvent<HTMLDivElement>) {
    const atTop = currentTarget.scrollTop < currentTarget.clientHeight / 2
    setFeatured(atTop)
    if (!atTop) setBrowsed(true)
  }

  return { pages, featured, browsed, searchField, browse, onScroll }
}
