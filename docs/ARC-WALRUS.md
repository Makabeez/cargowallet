# No proof, no pay: CargoWallet on Arc + Walrus

> The carrier gets paid in USDC on Arc **only** against a proof of delivery stored on Walrus.
> Anyone can check that proof without trusting us: one hash on Arc, one blob on Walrus.

Built for the **Arc + Walrus Challenge** (Canteen, Dec 2026). Delta added during the challenge:
the escrow release is now gated on a Walrus-stored proof of delivery, uploaded through **Morse**.

- **Live app (Arc Testnet):** https://cargowallet-pod.vercel.app
- **Escrow (Arc Testnet):** [`0xD8d7e3BE0Bf2d7d21fDF000B6627C3430318538f`](https://explorer.testnet.arc.io/address/0xD8d7e3BE0Bf2d7d21fDF000B6627C3430318538f)
- **Morse publication (Sui testnet):** `0x8e8aceaa77d59734a6337748e211ca350703a4b76d677baf17e7a36167cf0611`, collection `pods`

## On-chain proof: one full cycle (shipment #0)

| Step | Who | Transaction |
|---|---|---|
| Deploy escrow | deployer | [`0x577d5b84…0b44ea`](https://explorer.testnet.arc.io/tx/0x577d5b84230c4fbe3742831f6d5ea040f38a2c03a1e875b1d3a09f381a0b44ea) |
| Create shipment (2 USDC, 70/30, AWB `TEST-000-001`) | forwarder | [`0x77721554…a5963f`](https://explorer.testnet.arc.io/tx/0x77721554211b96ee556d981de464f272748804316a6998e49f2d423aaea5963f) |
| Fund: 2 USDC into escrow | forwarder | [`0x98c60220…444cc9`](https://explorer.testnet.arc.io/tx/0x98c602204cd5d45642a77fba2af3e2a8215d9fbadb45cc010b32dc0d8c444cc9) |
| Proof of delivery → Walrus via Morse | handler (signs) | Walrus blob `WS_Ew_wFWcH3J_k5d8o3ukx854na_ONuL7VvqDE0mD0`, Morse entry `#0` |
| Release against the proof (`DeliveryProven`) | forwarder | [`0x978d3ba5…94754f`](https://explorer.testnet.arc.io/tx/0x978d3ba5f16a4b3ce93f2975ddb3e7c680625e94b680c29286c7c3a77594754f) |
| Claim 1.40 USDC | carrier | [`0xb579713b…168c5e`](https://explorer.testnet.arc.io/tx/0xb579713b8bfe2682f54ca1675920dbaf181fad7152bf54ad9b17b891bd168c5e) |
| Claim 0.60 USDC | ground handler | [`0xa37f4f29…b7d29e`](https://explorer.testnet.arc.io/tx/0xa37f4f29df4e53937b0ea5382909f9097ff4e1709f5d387ad814269773b7d29e) |

The `DeliveryProven` event in the release tx carries the proof commitment:

- topic 2 (`podBlobId`) = `0x592fc4c3fc0559c1f727f93977ca37ba4c7ce789dafce36e2fb56fa83134983d`, which is the Walrus blob ID `WS_Ew_wFWcH3J_k5d8o3ukx854na_ONuL7VvqDE0mD0` as raw bytes
- data (`podSha256`) = `0x4ed70c0c8a934b34146cdab593df1571d4811e039ea3ca76198d12b81bdb7748`, the sha256 of the stored proof

Raw blob: https://aggregator.walrus-testnet.walrus.space/v1/blobs/WS_Ew_wFWcH3J_k5d8o3ukx854na_ONuL7VvqDE0mD0

## Flow

```
handler / carrier (phone)                pod-service (Morse SDK)            Sui + Walrus testnet
  photo + note + AWB  ──sign (EIP-191)──►  checks signer is a party of the  ──► blob on Walrus
                                           Funded shipment on Arc               entry in Morse publication
                                        ◄── blob id + sha256 ───────────────┘
forwarder ── confirmDelivery(id, blobId, sha256) ──► AirCargoEscrow (Arc Testnet)
                                                     stores proof, credits carrier + handler
anyone ── fetch blob from any Walrus aggregator, sha256 == on-chain? signer is a party? ──► ✓
```

* **Arc:** `AirCargoEscrow.confirmDelivery(uint256 shipmentId, bytes32 podBlobId, bytes32 podSha256)`
  reverts `MissingProof()` without both. `deliveryProofs(id)` + event `DeliveryProven` make the proof public.
* **Walrus via Morse:** every proof is an entry in a Morse publication (collection `pods`),
  written with `addEntryFromBytes` (register → upload → `certify_blob` + `add_entry_to_collection` in one PTB).
* **Signed by the people who were there:** the stored envelope carries the exact signed payload
  (photo, note, AWB, timestamp, shipment, chain, escrow) and an EIP-191 signature from the forwarder,
  carrier or handler. The service refuses anyone else, and refuses shipments that are not Funded.

## Verify a proof (no wallet, no keys, < 60 s)

```bash
git clone -b arc-walrus-pod https://github.com/Makabeez/cargowallet && cd cargowallet/pod-service
npm install
node src/verify.mjs 0 0xD8d7e3BE0Bf2d7d21fDF000B6627C3430318538f
```

It reads `deliveryProofs` on Arc Testnet, fetches the blob from the public Walrus aggregator and checks:
blob hash = on-chain commitment · payload hash · bound to this chain/escrow/shipment ·
signed by a shipment party · photo hash. Ends with `PROOF VALID`, exit code 0. The app's
**Verify independently** button runs the same checks in the browser.

## Real vs simulated

| | Status |
|---|---|
| USDC escrow, release, claims on Arc Testnet | **Real** testnet USDC, 7 transactions listed above |
| Proof blob on Walrus testnet, Morse entry on Sui testnet | **Real** |
| Hash + signature verification | **Real**, reproducible by anyone with the command above |
| Contract cannot read Walrus itself | **Limit:** Arc stores the commitment; availability is checked off-chain by anyone |
| Proof photos are public | **Limit:** next step is Morse encrypted entries (Seal), shipment parties only |
| AWBs and cargo in the demo | **Test data:** no real airline or forwarder data |
| Arc Mainnet contract `0xb56A…D92F` | Previous version (no proof gate), unchanged, branch `main` |

## Run it yourself

All commands assume a **fresh PowerShell window** on the machine that hosts the service.

### 1. Contract on Arc Testnet

```powershell
wsl -d Ubuntu
```
```bash
cd cargowallet && forge test                                 # 68 tests
cast wallet new ~/.foundry/keystores cargowallet-testnet     # prompts for a password
cast wallet address --account cargowallet-testnet            # fund it: faucet.circle.com → Arc Testnet → USDC
OWNER=$(cast wallet address --account cargowallet-testnet)
forge create contracts/AirCargoEscrow.sol:AirCargoEscrow --rpc-url https://rpc.testnet.arc.io \
  --account cargowallet-testnet --broadcast \
  --constructor-args 0x3600000000000000000000000000000000000000 $OWNER
```

### 2. PoD service

Use a **dedicated** Sui testnet wallet: SUI from faucet.sui.io, swap some SUI → WAL at stake-wal.wal.app,
export the key (`suiprivkey1…`). Never reuse a wallet that holds real assets.

```bash
cd pod-service && npm install
cp .env.example .env && chmod 600 .env
read -rsp "suiprivkey: " K && sed -i "s|^MORSE_PRIVATE_KEY=.*|MORSE_PRIVATE_KEY=$K|" .env && unset K; echo
sed -i "s|^ESCROW_ADDRESS=.*|ESCROW_ADDRESS=<your escrow>|" .env
npm test && npm run setup            # first Morse write: creates publication + "pods" collection
# paste the printed MORSE_PUBLICATION_ID / MORSE_PUBLISHER_CAP_ID into .env
npm start                            # listens on 127.0.0.1:8099; put it behind HTTPS (tunnel / reverse proxy)
```

### 3. Frontend

```bash
cp .env.example .env    # set VITE_ESCROW_ADDRESS and VITE_POD_API
bun install && bun run check && bun run build
# deploy dist/ anywhere static; add its URL to ALLOWED_ORIGINS in pod-service/.env
```
