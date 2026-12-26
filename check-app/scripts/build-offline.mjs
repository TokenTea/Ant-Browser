import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const appDir = path.resolve(scriptDir, '..')
const distDir = path.resolve(appDir, '../backend/internal/fingerprintcheck/dist')

const result = spawnSync(process.execPath, [path.join(appDir, 'node_modules/vite/bin/vite.js'), 'build'], {
  cwd: appDir,
  stdio: 'inherit',
  env: {
    ...process.env,
    CHECK_BUILD_MODE: 'offline',
  },
})

if (result.status !== 0) {
  process.exit(result.status ?? 1)
}

const builtIndex = path.join(distDir, 'index.html')
const targetOffline = path.join(distDir, 'offline.html')
if (!fs.existsSync(builtIndex)) {
  console.error('Expected offline build output missing:', builtIndex)
  process.exit(1)
}
fs.renameSync(builtIndex, targetOffline)
const swPath = path.join(distDir, 'sw.js')
if (fs.existsSync(swPath)) {
  fs.rmSync(swPath, { force: true })
}
console.log('Generated offline singlefile:', targetOffline, `(${fs.statSync(targetOffline).size} bytes)`)
