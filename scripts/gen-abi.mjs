/* oxlint-disable -- plain Node build helper, same untyped-node situation as the Arc Studio scripts */
// Regenerates src/lib/escrowAbi.ts from the Foundry artifact. Run after `forge build`.
import fs from 'node:fs'

const a = JSON.parse(fs.readFileSync('contracts/out/AirCargoEscrow.sol/AirCargoEscrow.json', 'utf8')).abi
const strip = (o) => Array.isArray(o) ? o.map(strip)
  : (o && typeof o === 'object') ? Object.fromEntries(Object.entries(o).filter(([k]) => k !== 'internalType').map(([k, v]) => [k, strip(v)]))
  : o
const src = fs.readFileSync('src/lib/escrowAbi.ts', 'utf8')
const marker = 'export const ESCROW_ABI = '
const hdr = src.slice(0, src.indexOf(marker) + marker.length)
fs.writeFileSync('src/lib/escrowAbi.ts', hdr + JSON.stringify(strip(a), null, 2) + ' as const\n')
console.log('escrowAbi.ts regenerated:', a.length, 'entries')
