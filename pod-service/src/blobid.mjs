// Walrus blob IDs are 32 raw bytes rendered as URL-safe base64 without padding (43 chars).
// The Arc escrow stores the raw 32 bytes as bytes32, so the mapping is lossless both ways.

export function blobIdToBytes32(blobId) {
  if (typeof blobId !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(blobId)) {
    throw new Error(`not a Walrus blob id: ${blobId}`)
  }
  const b64 = blobId.replace(/-/g, '+').replace(/_/g, '/') + '='
  const bytes = Buffer.from(b64, 'base64')
  if (bytes.length !== 32) throw new Error(`blob id decodes to ${bytes.length} bytes, expected 32`)
  return '0x' + bytes.toString('hex')
}

export function bytes32ToBlobId(hex) {
  if (typeof hex !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(hex)) throw new Error(`not bytes32: ${hex}`)
  return Buffer.from(hex.slice(2), 'hex').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
