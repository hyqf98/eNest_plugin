import { readFileSync } from 'node:fs'

export const driverManifests = ['mysql', 'postgres', 'sqlite', 'tdengine', 'mongodb', 'redis'].map(id => {
  const { descriptor, completion, views } = JSON.parse(readFileSync(new URL(`../../../extensions/database/${id}/extension.json`, import.meta.url), 'utf8'))
  return { ...descriptor, id, completion: completion === true, views: views || [] }
})
