/**
 * title.js —— 卡片标题与元信息的显示规则，网格卡片与详情面板共用。
 *
 * 数据里三类名称形态不同：传统色、渐变、品牌自带名字；经典配色源站只给编号。
 * 拼出一处规则，避免卡片与详情各写一套判断后出现「No.17949 · No.17949」这类重复。
 */

/** 主标题：有名字用名字；只有编号时拼成「分类名 + 编号」。用于详情面板与导出。 */
export function cardTitle(card) {
  const name = String(card?.name ?? '').trim()
  if (name && !/^No\.\d+$/.test(name)) return name
  const number = card?.no ? `No.${card.no}` : ''
  const category = card?.categoryLabel ?? ''
  if (category && number) return `${category} ${number}`
  return name || category || '配色卡'
}

/**
 * 网格卡片上的短名。卡片只有一百多像素宽，能省的字都省：
 * 分类名左栏已经写着，这里不再重复，经典配色只显示编号。
 */
export function cardLabel(card) {
  const name = String(card?.name ?? '').trim()
  if (name && !/^No\.\d+$/.test(name)) return name
  return card?.no ? `No.${card.no}` : name || card?.categoryLabel || '配色卡'
}

/** 标题下方的一行元信息：分类、编号（标题里没出现过时才给）、色彩关系。 */
export function cardMeta(card, note) {
  const parts = []
  const category = card?.categoryLabel ?? ''
  if (category) parts.push(category)
  // 标题已经是「分类名 + 编号」时不再重复编号。
  if (card?.no && cardTitle(card) !== `${category} No.${card.no}`) parts.push(`No.${card.no}`)
  if (note) parts.push(note.label)
  return parts
}

/** 文件名用的短标识：去掉文件系统不允许的字符，空名回退到分类。 */
export function cardFileName(card) {
  const raw = cardTitle(card).replace(/[\\/:*?"<>|\s]+/g, '-').replace(/^-+|-+$/g, '')
  return (raw || card?.category || 'palette').slice(0, 60)
}
