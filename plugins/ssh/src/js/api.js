/**
 * api.js — SSH API 聚合入口，保留 window.SshApi 单例与插件自有宿主适配器
 */
import { createSshHost } from '@enest/ssh-backend/client'

import { createSshApi } from './api/index.js'

window.SshApi = createSshApi(createSshHost(window.enest || window.zapi || null), window)
