// Proof-of-delivery package: what gets signed, what gets stored on Walrus, how it is checked.
// Pure functions only (no network) so they are unit-testable and mirrored by the frontend.
import { createHash } from 'node:crypto'
import { recoverMessageAddress, getAddress } from 'viem'

export const SCHEMA = 'cargowallet.pod/v1'
export const MAX_PHOTO_BYTES = 1_500_000
export const MAX_PAYLOAD_CHARS = 2_200_000
export const MAX_SKEW_MS = 15 * 60 * 1000
const PHOTO_RE = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/

export const sha256Hex = (data) => '0x' + createHash('sha256').update(data).digest('hex')

/** The exact text the shipment party signs (EIP-191 personal_sign). Mirrored in src/lib/pod.ts. */
export function podMessage({ chainId, escrow, shipmentId, payloadSha256 }) {
  return [
    'CargoWallet - proof of delivery',
    `chain: ${chainId}`,
    `escrow: ${escrow.toLowerCase()}`,
    `shipment: ${shipmentId}`,
    `payload-sha256: ${payloadSha256}`,
  ].join('\n')
}

/**
 * Validate a submitted PoD and return the canonical bytes to store on Walrus.
 * Throws an Error with .status = 400/401 on any problem. Does NOT check chain state.
 */
export async function buildPodBlob({ payload, signature, chainId, escrow, now = Date.now() }) {
  const bad = (msg, status = 400) => Object.assign(new Error(msg), { status })
  if (typeof payload !== 'string' || payload.length > MAX_PAYLOAD_CHARS) throw bad('payload missing or too large')
  if (typeof signature !== 'string' || !/^0x[0-9a-fA-F]{130}$/.test(signature)) throw bad('bad signature format')

  let p
  try { p = JSON.parse(payload) } catch { throw bad('payload is not JSON') }
  if (p.schema !== SCHEMA) throw bad(`schema must be ${SCHEMA}`)
  if (p.chainId !== chainId) throw bad(`wrong chainId (expected ${chainId})`)
  if (typeof p.escrow !== 'string' || p.escrow.toLowerCase() !== escrow.toLowerCase()) throw bad('wrong escrow address')
  if (!Number.isSafeInteger(p.shipmentId) || p.shipmentId < 0) throw bad('bad shipmentId')
  if (!Number.isSafeInteger(p.deliveredAt) || Math.abs(now - p.deliveredAt) > MAX_SKEW_MS) throw bad('deliveredAt missing or outside ±15 min')
  if (typeof p.note !== 'string' || p.note.length > 280) throw bad('note must be a string ≤ 280 chars')
  if (p.awb !== undefined && (typeof p.awb !== 'string' || p.awb.length > 40)) throw bad('awb must be ≤ 40 chars')
  const m = typeof p.photo === 'string' ? PHOTO_RE.exec(p.photo) : null
  if (!m) throw bad('photo must be a base64 data URL (jpeg/png/webp)')
  const photoBytes = Buffer.from(m[2], 'base64')
  if (photoBytes.length === 0 || photoBytes.length > MAX_PHOTO_BYTES) throw bad(`photo must be 1..${MAX_PHOTO_BYTES} bytes`)
  if (p.photoSha256 !== sha256Hex(photoBytes)) throw bad('photoSha256 does not match photo')

  const payloadSha256 = sha256Hex(payload)
  let signer
  try {
    signer = getAddress(await recoverMessageAddress({
      message: podMessage({ chainId, escrow, shipmentId: p.shipmentId, payloadSha256 }),
      signature,
    }))
  } catch { throw bad('signature does not recover', 401) }

  // Stored envelope: payload is kept as the exact signed string so anyone can re-verify.
  const envelope = { schema: SCHEMA, payload, payloadSha256, signer, signature }
  const bytes = Buffer.from(JSON.stringify(envelope), 'utf8')
  return { shipmentId: p.shipmentId, signer, payloadSha256, bytes, blobSha256: sha256Hex(bytes) }
}
