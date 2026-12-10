// One-time: create the Morse publication + "pods" collection for this deployment.
// Prints the IDs to paste into .env. Safe to re-run only if you want a NEW publication.
import './env.mjs'
import { createPublication, createCollection, StorageMode } from '@arcadiasystems/morse-sdk'
import { makeMorse } from './morse.mjs'

const m = makeMorse()
const collection = process.env.MORSE_COLLECTION || 'pods'
console.log(`Sui signer (${m.net.name}):`, m.address)

if (process.env.MORSE_PUBLICATION_ID) {
  console.log('MORSE_PUBLICATION_ID already set — refusing to create a second publication.')
  process.exit(0)
}
const slug = `cargowallet-pod-${m.address.slice(2, 8)}-${Date.now().toString(36)}`
const pub = await createPublication(m.adapter, m.config, { name: 'CargoWallet proofs of delivery', slug })
console.log('publication created:', pub.publicationId)
await createCollection(m.adapter, m.config, {
  publicationId: pub.publicationId,
  publisherCapId: pub.publisherCapId,
  name: collection,
  storageMode: StorageMode.Blob,
})
console.log(`collection "${collection}" created\n\nAdd to .env:`)
console.log(`MORSE_PUBLICATION_ID=${pub.publicationId}`)
console.log(`MORSE_PUBLISHER_CAP_ID=${pub.publisherCapId}`)
console.log(`# slug: ${slug}  ownerCap: ${pub.ownerCapId} (keep it, it controls the publication)`)
