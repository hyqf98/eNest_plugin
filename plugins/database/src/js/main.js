/** Loaded after React commits the IDE shell; orchestration lives in app/boot.js. */
import { databaseIndexedView } from './launch-index.js'
import { boot } from '@db/app/boot.js'
import { showLocalToast } from '@db/app/render.js'

void boot().catch(error => {
  databaseIndexedView.fail(error)
  showLocalToast('加载失败：' + (error?.message || String(error)), 'error')
})
