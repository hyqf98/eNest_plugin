/** 隔离设置页无法读取清单，使用相同的色板标识与渐变，底色随宿主浅深模式变化。 */
export const SKETCH_PALETTES = [
  {
    id: 'warmSand',
    css: 'radial-gradient(ellipse 72% 86% at 0% 0%, color-mix(in srgb, var(--bg) 81%, #d9a350), transparent 90%), linear-gradient(148deg, color-mix(in srgb, var(--surface-2) 48%, var(--bg)), var(--bg) 48%, color-mix(in srgb, var(--bg) 88%, #618c73))',
  },
  {
    id: 'morningMist',
    css: 'radial-gradient(ellipse 72% 86% at 0% 0%, color-mix(in srgb, var(--bg) 82%, #98aba0), transparent 90%), linear-gradient(148deg, color-mix(in srgb, var(--surface-2) 48%, var(--bg)), var(--bg) 48%, color-mix(in srgb, var(--bg) 87%, #a7a39e))',
  },
  {
    id: 'terracotta',
    css: 'radial-gradient(ellipse 72% 86% at 0% 0%, color-mix(in srgb, var(--bg) 80%, #c6684f), transparent 90%), linear-gradient(148deg, color-mix(in srgb, var(--surface-2) 48%, var(--bg)), var(--bg) 48%, color-mix(in srgb, var(--bg) 83%, #be8149))',
  },
  {
    id: 'coolMist',
    css: 'radial-gradient(ellipse 72% 86% at 0% 0%, color-mix(in srgb, var(--bg) 79%, #6496bb), transparent 90%), linear-gradient(148deg, color-mix(in srgb, var(--surface-2) 48%, var(--bg)), var(--bg) 48%, color-mix(in srgb, var(--bg) 84%, #539d98))',
  },
]
