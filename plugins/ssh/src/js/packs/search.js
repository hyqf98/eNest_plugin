/**
 * packs/search.js — 命令包检索：建索引（含拼音）与按前缀 / 拼音 / 关键词搜候选
 */
import { pinyin } from 'pinyin-pro'
import { matchesTarget } from './format.js'

const normalize = value => value.normalize('NFKC').toLowerCase().trim()
const tokens = value => value.replace(/(\p{Script=Han}+)/gu,' $1 ').match(/[\p{L}\p{N}_.-]+/gu) || []
const han = /\p{Script=Han}/u
export function indexPack(pack) {
  const postings = new Map(), records = [], cache = new Map()
  for (const entry of pack.commands) {
    const fields = [entry.name, entry.template, ...entry.aliases, ...Object.values(entry.description)].map(normalize)
    const words = new Set(fields.flatMap(tokens))
    for (const word of [...words]) if (han.test(word)) {
      let roman = cache.get(word)
      if (!roman) { const syllables = pinyin(word, { toneType: 'none', type: 'array', nonZh: 'consecutive' }); roman = [syllables.join(''), syllables.map(part => part[0]).join(''), ...syllables]; cache.set(word, roman) }
      roman.forEach(part => words.add(part))
    }
    const keys = new Set()
    for (const word of words) {
      if (han.test(word)) { const chars = [...word]; chars.forEach((char,index) => { keys.add(char); if (index) keys.add(chars[index-1]+char) }) }
      else for (let length = 1; length <= Math.min(4,word.length); length++) keys.add(word.slice(0,length))
    }
    for (const key of keys) { if (!postings.has(key)) postings.set(key, []); postings.get(key).push(records.length) }
    records.push({ entry, fields, words: [...words] })
  }
  return { name: pack.name, target: pack.target, postings, records }
}
export function searchPacks(indexes, line, endpoint, limit = 8) {
  if (line.length > 300) return []
  const query = normalize(line), parts = tokens(query), best = [], isHan = parts.map(part => han.test(part))
  if (!parts.length || parts.length > 12 || /[|;&<>`$'"\\/=]/.test(query)) return []
  for (const index of indexes) {
    if (!matchesTarget(index,endpoint)) continue
    const lists = parts.map(part => index.postings.get(han.test(part) ? [...part].slice(0,2).join('') : part.slice(0,4)))
    if (lists.some(list => !list)) continue
    const shortest = lists.reduce((left,right) => left.length <= right.length ? left : right)
    for (const number of shortest) {
      const { entry, fields, words } = index.records[number]
      if (!parts.every((part,position) => words.some(word => isHan[position] ? word.includes(part) : word.startsWith(part)))) continue
      const score = fields[1] === query ? 100 : fields[0] === query ? 95 : fields.includes(query) ? 90 : words.includes(query) ? 80 : fields[1].startsWith(query) ? 70 : 45
      let at = best.length
      while (at && best[at-1].score < score) at--
      if (at < limit) { best.splice(at,0,{ score, entry, packName: index.name }); if (best.length > limit) best.pop() }
    }
  }
  return best.map(({entry, packName}) => ({ packName, kind: 'pack', rank:10, label: entry.template, fullCommand: entry.template, arguments: '', detail: [entry.description.zh,entry.description.en].filter(Boolean).join(' · '), placeholders: entry.placeholders }))
}
