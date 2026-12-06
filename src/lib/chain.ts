/**
 * Onchain constants for supported chains.
 * Arc Mainnet (5042) and Arc Testnet (5042002) share the same USDC address.
 */

// ── App network ──────────────────────────────────────────────────────────────
// This branch runs the proof-of-delivery escrow ("no proof, no pay") on Arc Testnet.
// The previous escrow version stays live on Arc Mainnet at
// 0xb56aea1ab82aa8f675eb2fa59d418734046cd92f (branch main).
export const APP_CHAIN_ID = 5042002 // Arc Testnet

function requireAddress(v: string | undefined, name: string): `0x${string}` {
  if (!v || !/^0x[0-9a-fA-F]{40}$/.test(v)) {
    throw new Error(`${name} is missing or invalid — set it in .env (see .env.example)`)
  }
  return v as `0x${string}`
}

/** AirCargoEscrow (PoD version) on Arc Testnet. */
export const ESCROW_ADDRESS = requireAddress(import.meta.env.VITE_ESCROW_ADDRESS, 'VITE_ESCROW_ADDRESS')

/** CargoWallet PoD service (pod-service/) — uploads signed proofs to Walrus via Morse. */
export const POD_API = (import.meta.env.VITE_POD_API ?? 'http://127.0.0.1:8099').replace(/\/$/, '')

/** Any public Walrus testnet aggregator works for verification; the app never trusts POD_API for it. */
export const WALRUS_AGGREGATOR = (import.meta.env.VITE_WALRUS_AGGREGATOR ?? 'https://aggregator.walrus-testnet.walrus.space').replace(/\/$/, '')
export const SUI_EXPLORER_TX = 'https://suiscan.xyz/testnet/tx/'

interface UsdcFact {
  address: `0x${string}`
  decimals: number
  symbol: string
}

const USDC_BY_CHAIN: Record<number, UsdcFact> = {
  // Arc Mainnet
  5042: {
    address: '0x3600000000000000000000000000000000000000',
    decimals: 6,
    symbol: 'USDC',
  },
  // Arc Testnet
  5042002: {
    address: '0x3600000000000000000000000000000000000000',
    decimals: 6,
    symbol: 'USDC',
  },
  // Ethereum Mainnet
  1: {
    address: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',
    decimals: 6,
    symbol: 'USDC',
  },
}

const EXPLORER_BY_CHAIN: Record<number, string> = {
  5042: 'https://explorer.arc.io',
  5042002: 'https://explorer.testnet.arc.io',
  1: 'https://etherscan.io',
}

export function getUsdc(chainId: number): UsdcFact | undefined {
  return USDC_BY_CHAIN[chainId]
}

export function explorerBase(chainId: number = APP_CHAIN_ID): string {
  return EXPLORER_BY_CHAIN[chainId] ?? 'https://explorer.testnet.arc.io'
}

export function buildTxExplorerUrl(chainId: number, txHash: string): string {
  const base = EXPLORER_BY_CHAIN[chainId] ?? 'https://explorer.arc.io'
  return `${base}/tx/${txHash}`
}
