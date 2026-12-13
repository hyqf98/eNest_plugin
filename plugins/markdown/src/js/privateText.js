/** 宿主私有文本存储。读取私有文件时保留跨块的中文字符。 */
const chunkSize = 512 * 1024

export async function writePrivateText(host, text, extension) {
  const streams = host.files.stream
  const bytes = new TextEncoder().encode(text)
  const { streamId } = await streams.open({ extension })
  try {
    let sequence = 0
    for (let offset = 0; offset < bytes.length; offset += chunkSize) {
      await streams.write(streamId, sequence++, bytes.buffer.slice(offset, offset + chunkSize))
    }
    const result = await streams.finish(streamId)
    return result.id
  } catch (error) {
    await streams.abort(streamId).catch(() => {})
    throw error
  }
}

export async function readPrivateText(host, fileId) {
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
  let offset = 0
  let text = ''
  do {
    const chunk = await host.storage.files.get(fileId, { offset, length: chunkSize })
    if (!chunk || chunk.offset !== offset || (chunk.nextOffset !== null && !(chunk.nextOffset > offset))) {
      throw new Error('文件读取不完整')
    }
    text += decoder.decode(chunk.bytes, { stream: chunk.nextOffset !== null })
    offset = chunk.nextOffset
  } while (offset !== null)
  return text
}

/** 草稿仅保存文本和建议文件名，恢复时不沿用旧实例的文件路径或写入资格。 */
export function createDraft(host, key) {
  let previous = null
  let readable = false
  let tail = Promise.resolve()
  const chunkKey = index => `${key}.${index}`

  async function read() {
    const stored = await host.storage.get(key)
    if (stored != null) {
      let text = stored.text
      if (stored.chunks != null) {
        if (!Number.isInteger(stored.chunks) || stored.chunks < 1 || stored.chunks > 99) throw new Error('草稿索引异常')
        const parts = await Promise.all(Array.from({ length: stored.chunks }, (_, index) => host.storage.get(chunkKey(index))))
        if (parts.some(part => typeof part !== 'string')) throw new Error('草稿内容不完整')
        text = parts.join('')
      }
      if (typeof text !== 'string' || typeof stored.name !== 'string') throw new Error('草稿内容不完整')
      previous = { name: stored.name, text, chunks: stored.chunks || 0 }
    }
    readable = true
    return previous
  }

  async function commit(draft) {
    if (!readable) {
      if (!draft) return
      throw new Error('旧草稿未读出，请另存为文件')
    }
    if (draft?.text === previous?.text && draft?.name === previous?.name) return
    const operations = []
    if (draft && new TextEncoder().encode(JSON.stringify(draft)).byteLength > chunkSize) {
      // 关闭阶段不能新建文件流。每个字符按最多六字节转义估算，索引和所有分块一次提交。
      const length = 80 * 1024
      for (let offset = 0; offset < draft.text.length; offset += length) {
        operations.push({ op: 'set', key: chunkKey(operations.length), value: draft.text.slice(offset, offset + length) })
      }
    }
    const chunks = operations.length
    for (let index = chunks; index < (previous?.chunks || 0); index++) operations.push({ op: 'remove', key: chunkKey(index) })
    const value = chunks ? { name: draft.name, chunks } : draft
    operations.push(value ? { op: 'set', key, value } : { op: 'remove', key })
    await host.storage.commit(operations)
    previous = draft ? { ...draft, chunks } : null
  }

  function write(draft) {
    const pending = tail.then(() => commit(draft))
    tail = pending.catch(() => {})
    return pending
  }

  return { read, write }
}
