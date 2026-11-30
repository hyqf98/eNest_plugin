const inks = ['blue', 'teal', 'plum', 'ochre']

export function driverIdentity(id, name) {
  const key = String(id || name).toLowerCase()
  const words = String(name || id).match(/[\p{L}\p{N}]+/gu) ?? []
  const word = words.find(part => part.toLowerCase().startsWith(key)) ?? words[0] ?? key
  const [initial = '', next = ''] = Array.from(word)
  let hash = 0
  for (const character of key) hash = (Math.imul(hash, 31) + character.codePointAt(0)) >>> 0
  return { letters: initial.toUpperCase() + next, ink: inks[hash % inks.length] }
}
