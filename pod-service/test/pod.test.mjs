import { test } from 'node:test'
import assert from 'node:assert/strict'
import { privateKeyToAccount } from 'viem/accounts'
import { buildPodBlob, podMessage, sha256Hex, SCHEMA } from '../src/pod.mjs'
import { blobIdToBytes32, bytes32ToBlobId } from '../src/blobid.mjs'

const acct = privateKeyToAccount('0x' + '11'.repeat(32))
const ESCROW = '0x00000000000000000000000000000000000000E5'
const CHAIN = 5042002
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')

async function signed(over = {}) {
  const payload = JSON.stringify({
    schema: SCHEMA, chainId: CHAIN, escrow: ESCROW, shipmentId: 7, awb: 'TEST-000-001',
    deliveredAt: Date.now(), note: 'delivered, 3 pcs', photo: 'data:image/png;base64,' + PNG.toString('base64'),
    photoSha256: sha256Hex(PNG), ...over,
  })
  const signature = await acct.signMessage({ message: podMessage({ chainId: CHAIN, escrow: ESCROW, shipmentId: over.shipmentId ?? 7, payloadSha256: sha256Hex(payload) }) })
  return { payload, signature }
}

test('valid PoD recovers the signer and hashes the stored bytes', async () => {
  const r = await buildPodBlob({ ...(await signed()), chainId: CHAIN, escrow: ESCROW })
  assert.equal(r.signer, acct.address)
  assert.equal(r.shipmentId, 7)
  assert.equal(r.blobSha256, sha256Hex(r.bytes))
  const env = JSON.parse(r.bytes.toString())
  assert.equal(sha256Hex(env.payload), env.payloadSha256)
})

test('tampered payload no longer recovers the same signer', async () => {
  const s = await signed()
  const tampered = s.payload.replace('3 pcs', '4 pcs')
  const r = await buildPodBlob({ payload: tampered, signature: s.signature, chainId: CHAIN, escrow: ESCROW })
  assert.notEqual(r.signer, acct.address)
})

test('rejects wrong chain, wrong escrow, stale timestamp, bad photo hash', async () => {
  const cases = [
    [{ chainId: 5042 }, /wrong chainId/],
    [{ escrow: '0x00000000000000000000000000000000000000E6' }, /wrong escrow/],
    [{ deliveredAt: Date.now() - 3_600_000 }, /deliveredAt/],
    [{ photoSha256: '0x' + '00'.repeat(32) }, /photoSha256/],
    [{ photo: 'data:text/html;base64,PGgxPg==' }, /photo must be/],
  ]
  for (const [over, re] of cases) {
    await assert.rejects(buildPodBlob({ ...(await signed(over)), chainId: CHAIN, escrow: ESCROW }), re)
  }
})

test('Walrus blob id <-> bytes32 round-trips', () => {
  const id = 'M4hsZGQ1oCktdzegB6HnI6Mi28S2nqOPHxK-W7_4BUk'
  const hex = blobIdToBytes32(id)
  assert.match(hex, /^0x[0-9a-f]{64}$/)
  assert.equal(bytes32ToBlobId(hex), id)
  assert.throws(() => blobIdToBytes32('short'))
})
