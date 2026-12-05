/**
 * packs/worker.js — Web Worker 入口：在后台线程建索引与检索命令包，避免阻塞终端输入
 */
import { indexPack, searchPacks } from './search.js'
const indexes = new Map()
onmessage = ({data}) => {
  try {
    if (data.type === 'put') indexes.set(data.pack.id, indexPack(data.pack))
    else if (data.type === 'remove') indexes.delete(data.id)
    else postMessage({ request: data.request, items: searchPacks(indexes.values(),data.line,data.target,data.limit) })
  } catch (error) { postMessage({ request: data.request, error: String(error.message || error) }) }
}
