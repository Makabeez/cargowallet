# No proof, no pay — CargoWallet on Arc + Walrus

> The carrier gets paid in USDC on Arc **only** against a proof of delivery stored on Walrus.
> Anyone can check that proof without trusting us: one hash on Arc, one blob on Walrus.

Built for the **Arc + Walrus Challenge** (Canteen, 7–10 Dec 2026). Delta added during the challenge:
the escrow release is now gated on a Walrus-stored proof of delivery, uploaded through **Morse**.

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

* **Arc** — `AirCargoEscrow.confirmDelivery(uint256 shipmentId, bytes32 podBlobId, bytes32 podSha256)`
  reverts `MissingProof()` without both. `deliveryProofs(id)` + event `DeliveryProven` make the proof public.
* **Walrus via Morse** — every proof is an entry in a Morse publication (collection `pods`),
  written with `addEntryFromBytes` (register → upload → certify + add-entry in one PTB).
* **Signed by the people who were there** — the stored envelope carries the exact signed payload
  (photo, note, AWB, timestamp, shipment, chain, escrow) and an EIP-191 signature from the forwarder,
  carrier or handler. The service refuses anyone else, and refuses shipments that are not Funded.

## Verify a proof (no wallet, no keys, < 60 s)

```bash
git clone https://github.com/Makabeez/cargowallet && cd cargowallet/pod-service
npm install
npm run verify -- <shipmentId> <escrowAddress>
```

It reads `deliveryProofs` on Arc Testnet, fetches the blob from the public Walrus aggregator and checks:
blob hash = on-chain commitment · payload hash · bound to this chain/escrow/shipment ·
signed by a shipment party · photo hash. Exit code 0 = valid. The app's **Verify independently**
button runs the same checks in the browser.

## Real vs simulated

| | Status |
|---|---|
| USDC escrow, release, claim on Arc Testnet | **Real** testnet USDC |
| Proof blobs on Walrus testnet, Morse entries on Sui testnet | **Real** |
| Hash + signature verification | **Real**, reproducible by anyone |
| Contract cannot read Walrus itself | **Limit** — Arc stores the commitment; availability is checked off-chain by anyone |
| PoD photos are public | **Limit** — next step is Morse encrypted entries (Seal), shipment parties only |
| AWBs and cargo in the demo | **Test data** — no real airline/forwarder data |
| Arc Mainnet contract `0xb56A…D92F` | Previous version (no PoD gate), unchanged — branch `main` |

## Run it yourself

All commands assume a **fresh PowerShell window** on the Home VPS.

### 1. Contract on Arc Testnet

```powershell
wsl -d Ubuntu
```
```bash
source ~/.bashrc && cd /mnt/c/Github/cargowallet && git checkout arc-walrus-pod
forge test                                                   # 68 tests
cast wallet new ~/.foundry/keystores cargowallet-testnet     # prompts for a password
cast wallet address --account cargowallet-testnet            # fund it: faucet.circle.com → Arc Testnet → USDC
OWNER=$(cast wallet address --account cargowallet-testnet)
forge create contracts/AirCargoEscrow.sol:AirCargoEscrow --rpc-url https://rpc.testnet.arc.io \
  --account cargowallet-testnet --broadcast \
  --constructor-args 0x3600000000000000000000000000000000000000 $OWNER
# → note "Deployed to: 0x…"  (= ESCROW below)
```

### 2. PoD service (Home VPS, PM2, tunnel)

Sui wallet: create a **new** account in Slush (or any Sui wallet), switch to Testnet, get SUI at
faucet.sui.io, swap ~1 SUI → WAL at stake-wal.wal.app, then export the private key (`suiprivkey1…`).

```bash
source ~/.bashrc && cd /mnt/c/Github/cargowallet/pod-service && npm install
mkdir -p ~/.config/secure-env/cargowallet-pod && chmod 700 ~/.config/secure-env/cargowallet-pod
cp .env.example ~/.config/secure-env/cargowallet-pod/.env && chmod 600 ~/.config/secure-env/cargowallet-pod/.env
ln -sf ~/.config/secure-env/cargowallet-pod/.env .env
read -rsp "suiprivkey: " K && sed -i --follow-symlinks "s|^MORSE_PRIVATE_KEY=.*|MORSE_PRIVATE_KEY=$K|" .env && unset K; echo
sed -i --follow-symlinks "s|^ESCROW_ADDRESS=.*|ESCROW_ADDRESS=<ESCROW>|" .env
npm test && npm run setup            # first Morse write: creates publication + "pods" collection
# paste the two printed MORSE_* lines into .env (nano ~/.config/secure-env/cargowallet-pod/.env)
ss -ltn | grep -q ':8099 ' && echo "8099 BUSY" || echo "8099 free"
pm2 start src/server.mjs --name cargowallet-pod --cwd /mnt/c/Github/cargowallet/pod-service \
  --node-args="--env-file=/mnt/c/Github/cargowallet/pod-service/.env" && pm2 save
curl -s 127.0.0.1:8099/health
```

Tunnel (`baserep-tunnel`): add before the catch-all rule in `~/.cloudflared/baserep-config.yml`
```yaml
  - hostname: cargowallet-pod.baserep.xyz
    service: http://127.0.0.1:8099
```
```bash
cloudflared tunnel route dns f65acfa8-2842-4cec-ac6c-33f3f83b909f cargowallet-pod.baserep.xyz
pm2 restart baserep-tunnel && sleep 5 && curl -s https://cargowallet-pod.baserep.xyz/health
```

### 3. Frontend

```bash
cd /mnt/c/Github/cargowallet
grep -q VITE_ESCROW_ADDRESS .env || grep VITE_ .env.example >> .env   # then set VITE_ESCROW_ADDRESS
bun install && bun run check && bun run build
npx vercel@latest deploy dist --prod --yes --name cargowallet-pod
# add the printed URL to ALLOWED_ORIGINS in the pod-service .env, then: pm2 restart cargowallet-pod --update-env
```

### 4. Demo cycle

Forwarder wallet: create shipment (carrier + handler = two other addresses) → fund →
handler wallet (phone): open the shipment, photo + note → **Sign & store proof on Walrus** →
forwarder: **Release … USDC against this proof** → carrier/handler: claim →
anyone: **Verify independently**, or `npm run verify -- <id> <escrow>`.
