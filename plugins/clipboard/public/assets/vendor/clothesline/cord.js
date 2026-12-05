/** 桌面绳的垂度随跨度和实际挂点变化；绘制、夹子与原生命中区使用同一组工作区坐标。 */
export function layoutCord(width, hangers) {
  const left = Math.min(14, width * .02), right = width - left, span = Math.max(1, right - left)
  const anchors = hangers.map(position => (position - left) / span)
  const sag = Math.min(80, Math.max(16, span * .034)), weight = Math.min(3.4, 16 / Math.max(1, anchors.length))
  const fraction = position => Math.max(0, Math.min(1, (position - left) / span))
  function depthAt(position) {
    const along = fraction(position)
    const load = anchors.reduce((sum, peg) => sum + 4 * Math.min(along, peg) * (1 - Math.max(along, peg)), 0)
    return 4 * sag * along * (1 - along) + weight * load
  }
  const heightAt = position => 8 - 2 * fraction(position) + depthAt(position)
  const point = (position, height) => `${position.toFixed(2)} ${height.toFixed(2)}`
  let previous = left, path = `M${point(left, heightAt(left))}`
  for (const position of [...hangers, right]) {
    const middle = (previous + position) / 2, control = 2 * heightAt(middle) - (heightAt(previous) + heightAt(position)) / 2
    path += ` Q${point(middle, control)} ${point(position, heightAt(position))}`; previous = position
  }
  const segments = Math.min(30, Math.max(12, Math.ceil(span / 72))), regions = []
  for (let index = 0; index < segments; index++) {
    const start = left + span * index / segments, end = left + span * (index + 1) / segments
    const heights = [heightAt(start), heightAt((start + end) / 2), heightAt(end)]
    const top = Math.floor(Math.min(...heights) - 8), bottom = Math.ceil(Math.max(...heights) + 8)
    regions.push({ x: Math.floor(start), y: top, width: Math.ceil(end) - Math.floor(start), height: bottom - top })
  }
  return { left, right, path, heightAt, depthAt, regions }
}
