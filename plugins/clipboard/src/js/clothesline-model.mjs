/** 主界面与隔离后台共用的挂件分类和显示偏好。 */
export const LINE_SETTING = 'desktopClothesline'
export const cordColors = { silver: ['雾银', '#a7b3bb'], sky: ['晴空蓝', '#8eb9ce'], lilac: ['丁香紫', '#ad9cc8'], apricot: ['杏桃', '#d9ac86'], sage: ['鼠尾草', '#91aa97'] }
const image = /^(png|jpe?g|jfif|gif|webp|avif|bmp|ico|hei[cf]|tiff?)$/i
const video = /^(mp4|m4v|webm|mov|ogv|ogg|mkv|mpe?g)$/i
const text = /^(txt|text|md|mdx|markdown|csv|tsv|jsonl?|ndjson|ya?ml|toml|ini|conf|cfg|log|xml|html?|css|less|scss|[cm]?[jt]sx?|vue|svelte|py|rb|rs|go|java|kt|kts|swift|sql|sh|zsh|bash|fish|ps1|bat|c|cpp|h|hpp|cs|php|lua|r|tex|diff|patch|srt|vtt|env|properties|gitignore)$/i
export function fileKind(name) {
  const extension = name.includes('.') ? name.split('.').pop() : ''
  return image.test(extension) ? 'image' : video.test(extension) ? 'video' : text.test(extension) || /^(readme|license|makefile|dockerfile)(?:$|\.)/i.test(name) ? 'text' : 'file'
}
export function isLink(value) { return /^https?:\/\/[^\s]+$/i.test(value.trim()) }
export function linePrefs(input = {}) {
  const bounded = (value, fallback, min, max) => Number.isFinite(value) ? Math.max(min, Math.min(max, Math.round(value))) : fallback
  return { color: Object.hasOwn(cordColors, input.color) ? input.color : 'silver', wind: ['off', 'gentle', 'strong'].includes(input.wind) ? input.wind : 'gentle',
    autoHide: input.autoHide !== false, delay: bounded(input.delay, 1200, 300, 5000), visible: bounded(input.visible, 8, 1, 16), hover: input.hover !== false,
    images: input.images === true, texts: input.texts === true, links: input.links === true, folder: input.folder === true }
}
