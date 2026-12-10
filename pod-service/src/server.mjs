// CargoWallet PoD service.
//   POST /api/pods          {payload, signature}  -> stores the signed PoD on Walrus via Morse
//   GET  /api/pods/:id      -> proofs recorded for a shipment (convenience index; NOT trusted by the app)
//   GET  /health
// The app never trusts this index for release: the forwarder's confirmDelivery writes the blob id +
// sha256 on Arc, and anyone verifies by fetching the blob from a Walrus aggregator and hashing it.
import './env.mjs' // must stay first: loads --env <file> before anything reads process.env
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { createPublicClient, http as viemHttp, getAddress, isAddress } from 'viem'
import { buildPodBlob } from './pod.mjs'
import { blobIdToBytes32 } from './blobid.mjs'
import { makeMorse, addPodEntry } from './morse.mjs'
import { network } from './network.mjs'

const env = process.env
const NET = network(env.NETWORK)
const CHAIN_ID = NET.arcChain.id // 5042002 testnet, 5042 mainnet
if (!isAddress(env.ESCROW_ADDRESS ?? '')) throw new Error('ESCROW_ADDRESS missing/invalid')
for (const k of ['MORSE_PUBLICATION_ID', 'MORSE_PUBLISHER_CAP_ID']) if (!env[k]) throw new Error(`${k} missing — run npm run setup`)
const ESCROW = getAddress(env.ESCROW_ADDRESS)
const PORT = Number(env.PORT || 8099)
const HOST = env.HOST || '127.0.0.1'
const ORIGINS = new Set((env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean))
const DATA_DIR = path.resolve(env.DATA_DIR || './data')
const INDEX = path.join(DATA_DIR, 'pods.json')
const MAX_PROOFS_PER_SHIPMENT = 3
const MAX_BODY = 2_500_000

const morse = makeMorse(env)
const arc = createPublicClient({ chain: NET.arcChain, transport: viemHttp(env.ARC_RPC_URL || NET.arcRpc) })
const SHIPMENTS_ABI = [{
  type: 'function', name: 'shipments', stateMutability: 'view',
  inputs: [{ name: '', type: 'uint256' }],
  outputs: [
    { name: 'awbRef', type: 'bytes32' }, { name: 'forwarder', type: 'address' },
    { name: 'carrier', type: 'address' }, { name: 'handler', type: 'address' },
    { name: 'carrierBps', type: 'uint16' }, { name: 'handlerBps', type: 'uint16' },
    { name: 'amount', type: 'uint256' }, { name: 'deadline', type: 'uint64' }, { name: 'status', type: 'uint8' },
  ],
}]
const STATUS_FUNDED = 1

// ── index (tiny JSON file, atomic writes) ────────────────────────────────────
fs.mkdirSync(DATA_DIR, { recursive: true })
let index = fs.existsSync(INDEX) ? JSON.parse(fs.readFileSync(INDEX, 'utf8')) : {}
function saveIndex() {
  const tmp = INDEX + '.tmp'
  fs.writeFileSync(tmp, JSON.stringify(index, null, 2))
  fs.renameSync(tmp, INDEX)
}

// ── uploads are serialized: one Sui signer => avoid gas-coin version conflicts ─
let queue = Promise.resolve()
const serial = (fn) => { const run = queue.then(fn, fn); queue = run.catch(() => {}); return run }

// ── naive per-IP rate limit ──────────────────────────────────────────────────
const hits = new Map()
function rateLimited(ip, limit = 20, windowMs = 3_600_000) {
  const now = Date.now()
  const arr = (hits.get(ip) || []).filter((t) => now - t < windowMs)
  arr.push(now); hits.set(ip, arr)
  return arr.length > limit
}

function send(res, status, body, origin) {
  const h = { 'content-type': 'application/json', 'cache-control': 'no-store' }
  if (origin && ORIGINS.has(origin)) Object.assign(h, { 'access-control-allow-origin': origin, vary: 'origin' })
  res.writeHead(status, h); res.end(JSON.stringify(body))
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = []
    req.on('data', (c) => {
      size += c.length
      if (size > MAX_BODY) { reject(Object.assign(new Error('body too large'), { status: 413 })); req.destroy() } else chunks.push(c)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

async function handlePost(req, res, origin, ip) {
  if (rateLimited(ip)) return send(res, 429, { error: 'rate limited' }, origin)
  let body
  try { body = JSON.parse(await readBody(req)) } catch (e) { return send(res, e.status || 400, { error: e.status ? e.message : 'invalid JSON' }, origin) }

  let pod
  try { pod = await buildPodBlob({ payload: body.payload, signature: body.signature, chainId: CHAIN_ID, escrow: ESCROW }) }
  catch (e) { return send(res, e.status || 400, { error: e.message }, origin) }

  // On-chain gate: shipment must be Funded and the signer must be one of its parties.
  const s = await arc.readContract({ address: ESCROW, abi: SHIPMENTS_ABI, functionName: 'shipments', args: [BigInt(pod.shipmentId)] })
  const [, forwarder, carrier, handler, , , , , status] = s
  if (Number(status) !== STATUS_FUNDED) return send(res, 409, { error: 'shipment is not in Funded state' }, origin)
  const role = pod.signer === forwarder ? 'forwarder' : pod.signer === carrier ? 'carrier' : pod.signer === handler ? 'handler' : null
  if (!role) return send(res, 403, { error: 'signer is not the forwarder, carrier or handler of this shipment' }, origin)
  const key = String(pod.shipmentId)
  if ((index[key]?.length || 0) >= MAX_PROOFS_PER_SHIPMENT) return send(res, 409, { error: 'proof limit reached for this shipment' }, origin)

  try {
    const r = await serial(() => addPodEntry(morse, env, { name: `shipment-${key}-${Date.now()}`, bytes: new Uint8Array(pod.bytes) }))
    const rec = {
      shipmentId: pod.shipmentId,
      blobId: r.blobId,
      blobIdBytes32: blobIdToBytes32(r.blobId),
      blobSha256: pod.blobSha256,
      payloadSha256: pod.payloadSha256,
      signer: pod.signer,
      role,
      morse: { publicationId: env.MORSE_PUBLICATION_ID, collection: env.MORSE_COLLECTION || 'pods', entryId: r.entryId, blobObjectId: r.blobObjectId, suiDigest: r.digest },
      aggregatorUrl: `${morse.aggregator}/v1/blobs/${r.blobId}`,
      createdAt: new Date().toISOString(),
    }
    ;(index[key] ||= []).push(rec); saveIndex()
    console.log(`[pod] shipment ${key} ${role} ${pod.signer} -> blob ${r.blobId} entry ${r.entryId} sui ${r.digest}`)
    return send(res, 201, rec, origin)
  } catch (e) {
    console.error('[pod] upload failed', e)
    return send(res, 502, { error: `walrus/morse upload failed: ${e?.message ?? e}` }, origin)
  }
}

const server = http.createServer(async (req, res) => {
  const origin = req.headers.origin
  const ip = String(req.headers['cf-connecting-ip'] || req.socket.remoteAddress || '?')
  try {
    if (req.method === 'OPTIONS') {
      const h = { 'access-control-allow-methods': 'GET,POST', 'access-control-allow-headers': 'content-type', 'access-control-max-age': '600' }
      if (origin && ORIGINS.has(origin)) Object.assign(h, { 'access-control-allow-origin': origin, vary: 'origin' })
      res.writeHead(204, h); return res.end()
    }
    const url = new URL(req.url, 'http://x')
    if (req.method === 'GET' && url.pathname === '/health') {
      return send(res, 200, { ok: true, network: NET.name, chainId: CHAIN_ID, escrow: ESCROW, suiSigner: morse.address, publicationId: env.MORSE_PUBLICATION_ID, aggregator: morse.aggregator }, origin)
    }
    const m = /^\/api\/pods\/(\d{1,12})$/.exec(url.pathname)
    if (req.method === 'GET' && m) return send(res, 200, { shipmentId: Number(m[1]), proofs: index[m[1]] || [] }, origin)
    if (req.method === 'POST' && url.pathname === '/api/pods') return await handlePost(req, res, origin, ip)
    return send(res, 404, { error: 'not found' }, origin)
  } catch (e) {
    console.error('[pod] unhandled', e)
    return send(res, 500, { error: 'internal error' }, origin)
  }
})
server.requestTimeout = 180_000
server.listen(PORT, HOST, () => console.log(`[pod] ${NET.name} listening on http://${HOST}:${PORT}  escrow ${ESCROW}  sui ${morse.address}`))
