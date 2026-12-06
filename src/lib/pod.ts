/**
 * Proof of delivery ("no proof, no pay") — client side.
 * Mirrors pod-service/src/pod.mjs: the signed message format and the stored envelope.
 *
 * Trust model: release happens on Arc with (Walrus blob id, sha256 of the stored bytes).
 * Verification below needs only a public Walrus aggregator and the Arc chain — it does NOT
 * trust the PoD service that uploaded the blob.
 */
import { recoverMessageAddress, getAddress } from 'viem'
import { APP_CHAIN_ID, ESCROW_ADDRESS, POD_API, WALRUS_AGGREGATOR } from './chain'

export const SCHEMA = 'cargowallet.pod/v1'
const MAX_EDGE = 1600
const JPEG_QUALITY = 0.8
export const MAX_PHOTO_BYTES = 1_500_000

export type Hex = `0x${string}`

export interface PodPayload {
  schema: typeof SCHEMA
  chainId: number
  escrow: string
  shipmentId: number
  awb?: string
  deliveredAt: number
  note: string
  photo: string // data URL
  photoSha256: Hex
}

export interface PodEnvelope {
  schema: typeof SCHEMA
  payload: string // exact signed JSON string
  payloadSha256: Hex
  signer: Hex
  signature: Hex
}

export interface PodRecord {
  shipmentId: number
  blobId: string
  blobIdBytes32: Hex
  blobSha256: Hex
  payloadSha256: Hex
  signer: Hex
  role: 'forwarder' | 'carrier' | 'handler'
  morse: { publicationId: string; collection: string; entryId: number; blobObjectId: string; suiDigest: string }
  aggregatorUrl: string
  createdAt: string
}

// ── hashing / encoding ───────────────────────────────────────────────────────
export async function sha256Hex(data: Uint8Array | string): Promise<Hex> {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data
  const digest = await crypto.subtle.digest('SHA-256', bytes as BufferSource)
  return ('0x' + [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')) as Hex
}

function b64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

/** Walrus blob id (43-char base64url) -> bytes32, lossless. */
export function blobIdToBytes32(blobId: string): Hex {
  if (!/^[A-Za-z0-9_-]{43}$/.test(blobId)) throw new Error(`not a Walrus blob id: ${blobId}`)
  const bytes = b64ToBytes(blobId.replace(/-/g, '+').replace(/_/g, '/') + '=')
  if (bytes.length !== 32) throw new Error('blob id must decode to 32 bytes')
  return ('0x' + [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')) as Hex
}

/** bytes32 -> Walrus blob id (base64url, no padding). */
export function bytes32ToBlobId(hex: Hex): string {
  const clean = hex.slice(2)
  let bin = ''
  for (let i = 0; i < 64; i += 2) bin += String.fromCharCode(parseInt(clean.slice(i, i + 2), 16))
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export const walrusUrl = (blobId: string) => `${WALRUS_AGGREGATOR}/v1/blobs/${blobId}`

// ── signing ──────────────────────────────────────────────────────────────────
export function podMessage(shipmentId: number, payloadSha256: Hex): string {
  return [
    'CargoWallet - proof of delivery',
    `chain: ${APP_CHAIN_ID}`,
    `escrow: ${ESCROW_ADDRESS.toLowerCase()}`,
    `shipment: ${shipmentId}`,
    `payload-sha256: ${payloadSha256}`,
  ].join('\n')
}

/** Downscale + re-encode a photo to JPEG (≤1600px edge) so the Walrus blob stays small. */
export async function compressPhoto(file: File): Promise<{ dataUrl: string; bytes: Uint8Array }> {
  if (!file.type.startsWith('image/')) throw new Error('Pick an image file (photo of the delivered cargo or signed POD).')
  const bitmap = await createImageBitmap(file)
  const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bitmap.width * scale)
  canvas.height = Math.round(bitmap.height * scale)
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas not available')
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  const dataUrl = canvas.toDataURL('image/jpeg', JPEG_QUALITY)
  const bytes = b64ToBytes(dataUrl.split(',')[1] ?? '')
  if (bytes.length > MAX_PHOTO_BYTES) throw new Error('Photo still too large after compression.')
  return { dataUrl, bytes }
}

export async function buildPayload(args: { shipmentId: number; awb: string; note: string; photo: { dataUrl: string; bytes: Uint8Array } }) {
  const payload: PodPayload = {
    schema: SCHEMA,
    chainId: APP_CHAIN_ID,
    escrow: ESCROW_ADDRESS.toLowerCase(),
    shipmentId: args.shipmentId,
    ...(args.awb.trim() ? { awb: args.awb.trim().slice(0, 40) } : {}),
    deliveredAt: Date.now(),
    note: args.note.trim().slice(0, 280),
    photo: args.photo.dataUrl,
    photoSha256: await sha256Hex(args.photo.bytes),
  }
  const payloadJson = JSON.stringify(payload)
  return { payloadJson, payloadSha256: await sha256Hex(payloadJson) }
}

// ── PoD service ──────────────────────────────────────────────────────────────
export async function submitPod(payload: string, signature: Hex): Promise<PodRecord> {
  const res = await fetch(`${POD_API}/api/pods`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ payload, signature }),
  })
  const body = (await res.json().catch(() => ({}))) as Partial<PodRecord> & { error?: string }
  if (!res.ok) throw new Error(body.error ?? `PoD service error ${res.status}`)
  return body as PodRecord
}

export async function listPods(shipmentId: number): Promise<PodRecord[]> {
  const res = await fetch(`${POD_API}/api/pods/${shipmentId}`)
  if (!res.ok) throw new Error(`PoD service error ${res.status}`)
  return ((await res.json()) as { proofs: PodRecord[] }).proofs
}

// ── independent verification (aggregator + chain only) ───────────────────────
export interface Verification {
  checks: { label: string; ok: boolean; detail?: string }[]
  ok: boolean
  payload?: PodPayload
  signer?: Hex
}

/**
 * Fetch the blob committed on Arc from a Walrus aggregator and check:
 * 1. sha256(blob) == on-chain podSha256   2. envelope.payload hashes to payloadSha256
 * 3. signature recovers to a party of this shipment   4. photo hash matches   5. ids match.
 */
export async function verifyProof(args: {
  shipmentId: number
  podBlobId: Hex
  podSha256: Hex
  parties: { forwarder: string; carrier: string; handler: string }
}): Promise<Verification> {
  const checks: Verification['checks'] = []
  const push = (label: string, ok: boolean, detail?: string) => { checks.push({ label, ok, detail }); return ok }
  const blobId = bytes32ToBlobId(args.podBlobId)
  let bytes: Uint8Array
  try {
    const res = await fetch(walrusUrl(blobId))
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    bytes = new Uint8Array(await res.arrayBuffer())
    push('Blob retrieved from Walrus', true, `${bytes.length.toLocaleString()} bytes`)
  } catch (e) {
    push('Blob retrieved from Walrus', false, String(e))
    return { checks, ok: false }
  }
  const blobHash = await sha256Hex(bytes)
  push('sha256(blob) matches the hash committed on Arc', blobHash === args.podSha256, blobHash.slice(0, 18) + '…')

  let env: PodEnvelope
  let payload: PodPayload
  try {
    env = JSON.parse(new TextDecoder().decode(bytes)) as PodEnvelope
    payload = JSON.parse(env.payload) as PodPayload
  } catch {
    push('Blob is a CargoWallet PoD envelope', false)
    return { checks, ok: false }
  }
  push('Signed payload hash is consistent', (await sha256Hex(env.payload)) === env.payloadSha256)
  push('Proof is for this shipment, chain and escrow',
    payload.shipmentId === args.shipmentId && payload.chainId === APP_CHAIN_ID &&
    payload.escrow.toLowerCase() === ESCROW_ADDRESS.toLowerCase())

  let signer: Hex | undefined
  try {
    signer = getAddress(await recoverMessageAddress({ message: podMessage(payload.shipmentId, env.payloadSha256), signature: env.signature }))
  } catch { /* handled below */ }
  const parties = [args.parties.forwarder, args.parties.carrier, args.parties.handler].map((a) => a.toLowerCase())
  const role = signer ? ['forwarder', 'carrier', 'handler'][parties.indexOf(signer.toLowerCase())] : undefined
  push('Signed by a party of the shipment', !!role, signer ? `${role ?? 'unknown'} ${signer.slice(0, 8)}…` : 'signature invalid')

  const photoB64 = payload.photo?.split(',')[1] ?? ''
  push('Photo hash matches the signed payload', (await sha256Hex(b64ToBytes(photoB64))) === payload.photoSha256)

  const ok = checks.every((c) => c.ok)
  return { checks, ok, payload, signer }
}
