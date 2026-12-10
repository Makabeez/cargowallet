import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { parseEnv, loadServiceEnv } from '../src/env.mjs'

test('parseEnv handles comments, quotes, export and inline comments', () => {
  const v = parseEnv('# c\nexport PORT=8099\nHOST="127.0.0.1"\nNOTE=a b # tail\nEMPTY=\n bad line\n')
  assert.deepEqual(v, { PORT: '8099', HOST: '127.0.0.1', NOTE: 'a b', EMPTY: '' })
})

test('file wins over a leaked shell value, and missing service keys are cleared', () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'env-')), '.env')
  fs.writeFileSync(f, 'PORT=8099\nESCROW_ADDRESS=0xabc\n')
  process.env.PORT = '8096'          // leaked from another project
  process.env.NETWORK = 'mainnet'    // leaked, not in this file
  process.env.UNRELATED = 'keep'
  loadServiceEnv(['node', 'x', '--env', f])
  assert.equal(process.env.PORT, '8099')
  assert.equal(process.env.ESCROW_ADDRESS, '0xabc')
  assert.equal(process.env.NETWORK, undefined)
  assert.equal(process.env.UNRELATED, 'keep')
})
