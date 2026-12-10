// Load this service's settings from ONE file, and let that file win over the shell.
//   node src/server.mjs --env /path/to/.env
// Why: Node's --env-file never overrides variables already in the environment, so a stray
// PORT/NETWORK/ESCROW_ADDRESS exported in the shell (or saved by `pm2 --update-env`) silently
// replaced the file's values. Here the file always wins, and service keys missing from the
// file are cleared instead of inherited.
import fs from 'node:fs'
import path from 'node:path'

export const SERVICE_KEYS = [
  'NETWORK', 'MORSE_PRIVATE_KEY', 'MORSE_PUBLICATION_ID', 'MORSE_PUBLISHER_CAP_ID', 'MORSE_COLLECTION',
  'POD_EPOCHS', 'WALRUS_UPLOAD_RELAY', 'WALRUS_AGGREGATOR', 'ARC_RPC_URL', 'ESCROW_ADDRESS',
  'PORT', 'HOST', 'ALLOWED_ORIGINS', 'DATA_DIR',
]

export function parseEnv(text) {
  const out = {}
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line)
    if (!m) continue
    let v = m[2]
    if (/^(["']).*\1$/.test(v)) v = v.slice(1, -1)
    else v = v.replace(/\s+#.*$/, '')
    out[m[1]] = v
  }
  return out
}

export function loadServiceEnv(argv = process.argv) {
  const i = argv.indexOf('--env')
  if (i === -1) return null // no file given: keep the process environment as is (tests, verify)
  const file = path.resolve(argv[i + 1] ?? '')
  const vals = parseEnv(fs.readFileSync(file, 'utf8'))
  for (const k of SERVICE_KEYS) delete process.env[k]
  for (const [k, v] of Object.entries(vals)) process.env[k] = v
  return file
}

loadServiceEnv()
