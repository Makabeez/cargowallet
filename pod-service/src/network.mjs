// One switch for the whole service: NETWORK=testnet (default) or NETWORK=mainnet.
// Arc chain, Arc RPC, Morse/Sui network, Walrus relay + aggregator all follow it.
import { arc, arcTestnet } from 'viem/chains'

const NETS = {
  testnet: {
    name: 'testnet',
    arcChain: arcTestnet,
    arcRpc: 'https://rpc.testnet.arc.io',
    arcExplorer: 'https://explorer.testnet.arc.io',
    walrusRelay: 'https://upload-relay.testnet.walrus.space',
    walrusAggregator: 'https://aggregator.walrus-testnet.walrus.space',
    defaultEpochs: 30, // testnet epoch = 1 day
  },
  mainnet: {
    name: 'mainnet',
    arcChain: arc,
    arcRpc: 'https://rpc.mainnet.arc.io',
    arcExplorer: 'https://explorer.arc.io',
    walrusRelay: 'https://upload-relay.mainnet.walrus.space',
    walrusAggregator: 'https://aggregator.walrus-mainnet.walrus.space',
    defaultEpochs: 5, // mainnet epoch = 2 weeks, so ~10 weeks of storage
  },
}

export function network(name = process.env.NETWORK || 'testnet') {
  const n = NETS[name]
  if (!n) throw new Error(`NETWORK must be "testnet" or "mainnet" (got "${name}")`)
  return n
}
