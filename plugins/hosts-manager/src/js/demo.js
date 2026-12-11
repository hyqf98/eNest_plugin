/**
 * demo —— 截图环境 / 无后端预览的隔离演示数据。不读写任何真实文件。
 */

const SYSTEM_HOSTS = `##
# Host Database
#
# localhost is used to configure the loopback interface
# when the system is booting.  Do not change this entry.
##
127.0.0.1	localhost
255.255.255.255	broadcasthost
::1             localhost

# 公共
10.0.0.1	inner.example.com

# 开发环境
127.0.0.1	api.example.com
127.0.0.1	static.example.com
`

export const demo = {
  snapshot: () => ({ platform: 'darwin', path: '/etc/hosts', content: SYSTEM_HOSTS, readError: null, elevated: false }),
  readSystem: () => ({ path: '/etc/hosts', content: SYSTEM_HOSTS }),
  apply: () => ({ ok: true }),
  saveSystem: () => ({ ok: true }),
}
