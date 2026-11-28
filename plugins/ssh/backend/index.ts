import { startSshWorker } from '@enest/ssh-backend/runtime'
import { localTerminals } from './localTerminal'

startSshWorker(localTerminals)
