#!/usr/bin/env node
// Judge path — verify a released shipment's proof of delivery with NO wallet, NO keys:
//   node src/verify.mjs <shipmentId> [escrowAddress] [--mainnet]
// Reads deliveryProofs(shipmentId) on Arc (testnet by default), fetches the blob from a public Walrus
// aggregator, and checks hash, signature and shipment parties. Exit code 0 = proof valid.
import { createPublicClient, http, getAddress, recoverMessageAddress } from 'viem'
import { sha256Hex, podMessage } from './pod.mjs'
import { bytes32ToBlobId } from './blobid.mjs'
import { network } from './network.mjs'

const args = process.argv.slice(2)
const NET = network(args.includes('--mainnet') ? 'mainnet' : process.env.NETWORK)
const [idArg, escrowArg] = args.filter((a) => !a.startsWith('--'))
const AGG = process.env.WALRUS_AGGREGATOR || NET.walrusAggregator
const escrowRaw = escrowArg || process.env.ESCROW_ADDRESS || ''
if (!/^\d+$/.test(idArg ?? '') || !/^0x[0-9a-fA-F]{40}$/.test(escrowRaw)) {
  console.error('usage: node src/verify.mjs <shipmentId> [escrowAddress] [--mainnet]   (or set ESCROW_ADDRESS)'); process.exit(2)
}
const ESCROW = getAddress(escrowRaw.toLowerCase())
const id = BigInt(idArg)

const abi = [
  { type: 'function', name: 'deliveryProofs', stateMutability: 'view', inputs: [{ type: 'uint256' }],
    outputs: [{ name: 'blobId', type: 'bytes32' }, { name: 'sha256', type: 'bytes32' }, { name: 'provenAt', type: 'uint64' }] },
  { type: 'function', name: 'shipments', stateMutability: 'view', inputs: [{ type: 'uint256' }],
    outputs: [{ type: 'bytes32' }, { type: 'address' }, { type: 'address' }, { type: 'address' }, { type: 'uint16' }, { type: 'uint16' }, { type: 'uint256' }, { type: 'uint64' }, { type: 'uint8' }] },
]
const arc = createPublicClient({ chain: NET.arcChain, transport: http(process.env.ARC_RPC_URL || NET.arcRpc) })
const [[blob32, sha, provenAt], s] = await Promise.all([
  arc.readContract({ address: ESCROW, abi, functionName: 'deliveryProofs', args: [id] }),
  arc.readContract({ address: ESCROW, abi, functionName: 'shipments', args: [id] }),
])
const STATUS = ['Created', 'Funded', 'Released', 'Refunded', 'Cancelled']
console.log(`Arc ${NET.name} escrow ${ESCROW}  shipment #${id}  status ${STATUS[s[8]]}`)
if (/^0x0+$/.test(blob32)) { console.log('✗ no proof committed on-chain (not released yet)'); process.exit(1) }

const blobId = bytes32ToBlobId(blob32)
console.log(`  on-chain proof: blob ${blobId}  sha256 ${sha}  at ${new Date(Number(provenAt) * 1000).toISOString()}`)
console.log(`  fetching ${AGG}/v1/blobs/${blobId}`)
const res = await fetch(`${AGG}/v1/blobs/${blobId}`)
let ok = true
const check = (label, pass, extra = '') => { ok &&= pass; console.log(`${pass ? '✓' : '✗'} ${label}${extra ? '  ' + extra : ''}`) }
check('blob retrievable from Walrus', res.ok, `HTTP ${res.status}`)
if (!res.ok) process.exit(1)
const bytes = Buffer.from(await res.arrayBuffer())
check('sha256(blob) == on-chain commitment', sha256Hex(bytes) === sha)
const env = JSON.parse(bytes.toString('utf8'))
const p = JSON.parse(env.payload)
check('payload hash consistent', sha256Hex(env.payload) === env.payloadSha256)
check('payload bound to this chain/escrow/shipment', p.chainId === NET.arcChain.id && p.escrow.toLowerCase() === ESCROW.toLowerCase() && BigInt(p.shipmentId) === id)
const signer = getAddress(await recoverMessageAddress({ message: podMessage({ chainId: p.chainId, escrow: p.escrow, shipmentId: p.shipmentId, payloadSha256: env.payloadSha256 }), signature: env.signature }))
const role = ['forwarder', 'carrier', 'handler'][[s[1], s[2], s[3]].map((a) => a.toLowerCase()).indexOf(signer.toLowerCase())]
check('signed by a shipment party', !!role, `${role ?? '?'} ${signer}`)
const photo = Buffer.from(p.photo.split(',')[1], 'base64')
check('photo hash matches signed payload', sha256Hex(photo) === p.photoSha256, `${photo.length} bytes`)
console.log(`  awb ${p.awb ?? '-'}  delivered ${new Date(p.deliveredAt).toISOString()}  note "${p.note}"`)
console.log(ok ? '\nPROOF VALID — USDC was released against a verifiable proof of delivery.' : '\nPROOF INVALID')
process.exit(ok ? 0 : 1)
