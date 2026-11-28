import './register-db-alias.mjs'
import { driverManifests } from './driver-manifests.fixture.mjs'

const { replaceRegisteredDialects } = await import('@db/sql-intelligence/dialects/registry.js')
const { replaceDriverDirectory } = await import('@db/driverDirectory.js')
replaceRegisteredDialects(driverManifests)
replaceDriverDirectory(driverManifests)
