/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_NETWORK?: 'testnet' | 'mainnet'
  readonly VITE_ESCROW_ADDRESS?: string
  readonly VITE_POD_API?: string
  readonly VITE_WALRUS_AGGREGATOR?: string
}
interface ImportMeta {
  readonly env: ImportMetaEnv
}
