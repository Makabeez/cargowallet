/**
 * "No proof, no pay": proof-of-delivery panel inside a shipment card.
 *  - Funded  → a shipment party signs a delivery photo + note; it is stored on Walrus (via Morse)
 *              and the forwarder can release USDC on Arc ONLY against a stored proof.
 *  - Released → anyone can verify the proof committed on-chain straight from a Walrus aggregator.
 */
import { useEffect, useState } from 'react'
import { useSignMessage, useWriteContract, useWaitForTransactionReceipt, useReadContract } from 'wagmi'
import { Camera, ShieldCheck, Loader2, ExternalLink, CheckCircle2, XCircle, Lock, Database } from 'lucide-react'
import { ESCROW_ADDRESS, APP_CHAIN_ID, SUI_EXPLORER_TX, buildTxExplorerUrl } from '@/lib/chain'
import { ESCROW_ABI } from '@/lib/escrowAbi'
import {
  buildPayload, compressPhoto, listPods, podMessage, submitPod, verifyProof, walrusUrl, bytes32ToBlobId,
  type PodRecord, type Verification,
} from '@/lib/pod'

interface Props {
  id: bigint
  status: number
  forwarder: string
  carrier: string
  handler: string
  account?: string
  amountLabel: string
  onChanged: () => void
}

const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`
const ZERO32 = '0x' + '0'.repeat(64)

const box = { background: 'var(--surface-muted)', border: '1px solid var(--border)' }

export function ProofOfDelivery({ id, status, forwarder, carrier, handler, account, amountLabel, onChanged }: Props) {
  const me = account?.toLowerCase()
  const isForwarder = me === forwarder.toLowerCase()
  const isParty = !!me && [forwarder, carrier, handler].some((a) => a.toLowerCase() === me)
  const shipmentId = Number(id)

  // ── proofs known to the PoD service (convenience index) ─────────────────────
  const [proofs, setProofs] = useState<PodRecord[]>([])
  const [listError, setListError] = useState('')
  const refreshProofs = () => listPods(shipmentId).then((p) => { setProofs(p); setListError('') }).catch((e: unknown) => setListError(e instanceof Error ? e.message : String(e)))
  useEffect(() => { if (status === 1) void refreshProofs() }, [status, shipmentId]) // eslint-disable-line react-hooks/exhaustive-deps

  // ── upload flow ──────────────────────────────────────────────────────────────
  const [file, setFile] = useState<File | null>(null)
  const [awb, setAwb] = useState('')
  const [note, setNote] = useState('')
  const [stage, setStage] = useState('')
  const [uploadError, setUploadError] = useState('')
  const { signMessageAsync } = useSignMessage()

  const handleUpload = async () => {
    if (!file) return
    setUploadError('')
    try {
      setStage('Compressing photo…')
      const photo = await compressPhoto(file)
      const { payloadJson, payloadSha256 } = await buildPayload({ shipmentId, awb, note, photo })
      setStage('Sign the proof in your wallet…')
      const signature = await signMessageAsync({ message: podMessage(shipmentId, payloadSha256) })
      setStage('Storing on Walrus via Morse (≈10–30 s)…')
      const rec = await submitPod(payloadJson, signature)
      setProofs((p) => [...p, rec])
      setFile(null); setNote(''); setStage('')
    } catch (e: unknown) {
      setStage('')
      const msg = e instanceof Error ? e.message : String(e)
      setUploadError(/denied|rejected/i.test(msg) ? 'Signature rejected.' : msg)
    }
  }

  // ── release against a proof ──────────────────────────────────────────────────
  const { writeContract, data: releaseHash, isPending: releasing, error: releaseError } = useWriteContract()
  const { isLoading: releaseMining, isSuccess: released } = useWaitForTransactionReceipt({ hash: releaseHash })
  useEffect(() => { if (released) onChanged() }, [released]) // eslint-disable-line react-hooks/exhaustive-deps

  const release = (p: PodRecord) => writeContract({
    address: ESCROW_ADDRESS, abi: ESCROW_ABI, functionName: 'confirmDelivery',
    args: [id, p.blobIdBytes32, p.blobSha256], chainId: APP_CHAIN_ID,
  })

  // ── on-chain proof + independent verification (Released) ────────────────────
  const { data: onchain } = useReadContract({
    address: ESCROW_ADDRESS, abi: ESCROW_ABI, functionName: 'deliveryProofs', args: [id], chainId: APP_CHAIN_ID,
    query: { enabled: status === 2 },
  })
  const [verification, setVerification] = useState<Verification | null>(null)
  const [verifying, setVerifying] = useState(false)
  const runVerify = async () => {
    if (!onchain) return
    setVerifying(true)
    try {
      setVerification(await verifyProof({ shipmentId, podBlobId: onchain[0], podSha256: onchain[1], parties: { forwarder, carrier, handler } }))
    } finally { setVerifying(false) }
  }

  if (status !== 1 && status !== 2) return null

  return (
    <div className="mt-3 rounded-xl p-3 space-y-2.5" style={box}>
      <div className="flex items-center gap-1.5">
        <Database className="size-3.5" style={{ color: 'var(--accent)' }} />
        <span className="text-xs font-semibold" style={{ color: 'var(--ink)' }}>Proof of delivery</span>
        <span className="text-[0.625rem] ml-auto" style={{ color: 'var(--subtle)' }}>Walrus · via Morse</span>
      </div>

      {/* ── Released: what's committed on Arc + verify ── */}
      {status === 2 && onchain && onchain[0] !== ZERO32 && (
        <div className="space-y-2">
          <a href={walrusUrl(bytes32ToBlobId(onchain[0]))} target="_blank" rel="noreferrer"
            className="flex items-center gap-1 text-xs mono" style={{ color: 'var(--accent-hover)' }}>
            blob {bytes32ToBlobId(onchain[0]).slice(0, 16)}… <ExternalLink className="size-2.5" />
          </a>
          <button onClick={() => { void runVerify() }} disabled={verifying}
            className="w-full rounded-lg py-2 text-xs font-semibold text-white disabled:opacity-50" style={{ background: 'var(--accent)' }}>
            {verifying ? <span className="flex items-center justify-center gap-1"><Loader2 className="size-3 animate-spin" />Verifying…</span>
              : <span className="flex items-center justify-center gap-1"><ShieldCheck className="size-3.5" />Verify independently (Walrus + Arc)</span>}
          </button>
          {verification && (
            <div className="space-y-1">
              {verification.checks.map((c) => (
                <div key={c.label} className="flex items-start gap-1.5 text-xs">
                  {c.ok ? <CheckCircle2 className="size-3.5 shrink-0" style={{ color: 'var(--success)' }} />
                    : <XCircle className="size-3.5 shrink-0" style={{ color: 'var(--danger)' }} />}
                  <span style={{ color: 'var(--ink)' }}>{c.label}{c.detail && <span className="mono" style={{ color: 'var(--subtle)' }}> · {c.detail}</span>}</span>
                </div>
              ))}
              {verification.payload && (
                <div className="flex gap-2 pt-1">
                  <img src={verification.payload.photo} alt="Proof of delivery" className="size-20 rounded-lg object-cover" />
                  <div className="text-xs space-y-0.5" style={{ color: 'var(--muted)' }}>
                    {verification.payload.awb && <div>AWB <span className="mono">{verification.payload.awb}</span></div>}
                    <div>{new Date(verification.payload.deliveredAt).toLocaleString()}</div>
                    {verification.payload.note && <div style={{ color: 'var(--ink)' }}>“{verification.payload.note}”</div>}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ── Funded: stored proofs + release ── */}
      {status === 1 && (
        <>
          {proofs.length === 0 && (
            <div className="flex items-center gap-1.5 text-xs" style={{ color: 'var(--muted)' }}>
              <Lock className="size-3" /> Funds stay locked until a proof of delivery is stored.
            </div>
          )}
          {listError && <p className="text-xs" style={{ color: 'var(--danger)' }}>PoD service unreachable: {listError}</p>}
          {proofs.map((p) => (
            <div key={p.blobId} className="rounded-lg p-2 space-y-1" style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}>
              <div className="flex items-center justify-between text-xs">
                <span style={{ color: 'var(--ink)' }}><b>{p.role}</b> <span className="mono">{short(p.signer)}</span></span>
                <span style={{ color: 'var(--subtle)' }}>{new Date(p.createdAt).toLocaleTimeString()}</span>
              </div>
              <div className="flex gap-3 text-[0.6875rem]">
                <a href={walrusUrl(p.blobId)} target="_blank" rel="noreferrer" className="flex items-center gap-0.5" style={{ color: 'var(--accent-hover)' }}>
                  Walrus blob <ExternalLink className="size-2.5" /></a>
                <a href={SUI_EXPLORER_TX + p.morse.suiDigest} target="_blank" rel="noreferrer" className="flex items-center gap-0.5" style={{ color: 'var(--accent-hover)' }}>
                  Morse entry #{p.morse.entryId} <ExternalLink className="size-2.5" /></a>
              </div>
              {isForwarder && (
                <button onClick={() => release(p)} disabled={releasing || releaseMining}
                  className="w-full rounded-lg py-2 text-xs font-semibold text-white disabled:opacity-50" style={{ background: 'var(--success)' }}>
                  {releasing || releaseMining ? <span className="flex items-center justify-center gap-1"><Loader2 className="size-3 animate-spin" />Releasing…</span>
                    : `Release ${amountLabel} USDC against this proof`}
                </button>
              )}
            </div>
          ))}
          {releaseHash && (
            <a href={buildTxExplorerUrl(APP_CHAIN_ID, releaseHash)} target="_blank" rel="noreferrer"
              className="flex items-center gap-1 text-xs mono" style={{ color: 'var(--accent-hover)' }}>
              release tx {releaseHash.slice(0, 12)}… <ExternalLink className="size-2.5" />
            </a>
          )}
          {releaseError && <p className="text-xs" style={{ color: 'var(--danger)' }}>{releaseError.message.split('\n')[0]}</p>}

          {isParty && (
            <div className="space-y-1.5 pt-1">
              <label className="flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-medium cursor-pointer"
                style={{ background: 'var(--surface)', border: '1px dashed var(--border)', color: 'var(--ink)' }}>
                <Camera className="size-3.5" />
                {file ? file.name : 'Photo of delivered cargo / signed POD'}
                <input type="file" accept="image/*" capture="environment" className="hidden"
                  onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
              </label>
              <div className="flex gap-1.5">
                <input value={awb} onChange={(e) => setAwb(e.target.value)} placeholder="AWB (optional)" maxLength={40}
                  className="w-1/3 rounded-lg px-2 py-1.5 text-xs mono" style={{ background: 'var(--surface)', border: '1px solid var(--border)' }} />
                <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note, e.g. 3 pcs received, no damage" maxLength={280}
                  className="flex-1 rounded-lg px-2 py-1.5 text-xs" style={{ background: 'var(--surface)', border: '1px solid var(--border)' }} />
              </div>
              <button onClick={() => { void handleUpload() }} disabled={!file || !!stage}
                className="w-full rounded-lg py-2 text-xs font-semibold text-white disabled:opacity-40" style={{ background: 'var(--accent)' }}>
                {stage ? <span className="flex items-center justify-center gap-1"><Loader2 className="size-3 animate-spin" />{stage}</span> : 'Sign & store proof on Walrus'}
              </button>
              {uploadError && <p className="text-xs" style={{ color: 'var(--danger)' }}>{uploadError}</p>}
            </div>
          )}
        </>
      )}
    </div>
  )
}
