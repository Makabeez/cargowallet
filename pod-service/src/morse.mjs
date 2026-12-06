// Morse (Walrus CMS on Sui) client, testnet. Server-side signer from MORSE_PRIVATE_KEY.
import { SuiGrpcClient } from '@mysten/sui/grpc'
import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519'
import {
  KeypairAdapter, morseConfig, DefaultWalrusWriteAdapter, addEntryFromBytes,
} from '@arcadiasystems/morse-sdk'

export const NETWORK = 'testnet'
export const RELAY_HOST = 'https://upload-relay.testnet.walrus.space'

export function makeMorse(env = process.env) {
  if (!env.MORSE_PRIVATE_KEY?.startsWith('suiprivkey1')) {
    throw new Error('MORSE_PRIVATE_KEY missing or not a suiprivkey1… Bech32 key')
  }
  const config = morseConfig({ network: NETWORK })
  const client = new SuiGrpcClient({ network: NETWORK, baseUrl: config.rpcUrl })
  const keypair = Ed25519Keypair.fromSecretKey(env.MORSE_PRIVATE_KEY)
  const adapter = new KeypairAdapter(keypair, client)
  const walrusCfg = { network: NETWORK, suiClient: client }
  if (env.WALRUS_UPLOAD_RELAY === '1') walrusCfg.uploadRelay = { host: RELAY_HOST, sendTip: { max: 10_000_000 } }
  const walrus = DefaultWalrusWriteAdapter.fromConfig(walrusCfg, keypair)
  return {
    config, client, keypair, adapter, walrus,
    address: keypair.getPublicKey().toSuiAddress(),
    aggregator: config.walrusEndpoints.aggregator,
  }
}

/** Upload bytes to Walrus and register them as an entry in the PoD collection. */
export async function addPodEntry(m, env, { name, bytes, onProgress }) {
  return addEntryFromBytes(m.adapter, m.config, {
    walrus: m.walrus,
    publicationId: env.MORSE_PUBLICATION_ID,
    publisherCapId: env.MORSE_PUBLISHER_CAP_ID,
    collectionName: env.MORSE_COLLECTION || 'pods',
    name,
    bytes,
    contentType: 'application/json',
    upload: { epochs: Number(env.POD_EPOCHS || 30), deletable: true },
    onProgress,
  })
}
