import { startSshWorker } from '@enest/ssh-backend/runtime'
import { acquireResourceWidgetMonitor, readResourceWidgetMonitor, releaseResourceWidgetMonitor, sampleResourceWidgetSession } from '@enest/ssh-backend/resource-widget'
import { localTerminals } from './localTerminal'

startSshWorker(context => {
  const terminals = localTerminals(context)
  return { ...terminals, methods: { ...terminals.methods,
    'ssh.widget.acquire': acquireResourceWidgetMonitor,
    'ssh.widget.read': readResourceWidgetMonitor,
    'ssh.widget.snapshot': sampleResourceWidgetSession,
    'ssh.widget.release': releaseResourceWidgetMonitor,
  } }
})
