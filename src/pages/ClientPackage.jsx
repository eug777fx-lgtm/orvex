// Public client page for several proposals in one link: /client/package/:token
// The client reads each proposal, ticks the ones they approve, and signs once.
// Each ticked proposal is signed on its own (same flow as a single proposal).

import { useCallback, useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { docsApi, clientFileUrl, fmtMoney, fmtDate } from '../lib/docsApi.js'
import PdfViewer from '../components/PdfViewer.jsx'
import SignaturePad from '../components/SignaturePad.jsx'
import { shellStyles as S, ClientHeader, ClientStateScreen, STATE_COPY, OneSignerNote } from '../components/ClientDocShell.jsx'

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/

export default function ClientPackage() {
  const { token } = useParams()
  const [data, setData] = useState(null)
  const [state, setState] = useState('loading')
  const [picked, setPicked] = useState({})
  const [form, setForm] = useState({ name: '', email: '', company: '' })
  const [signature, setSignature] = useState(null)
  const [confirming, setConfirming] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState(null)

  const load = useCallback(async () => {
    try {
      const r = await docsApi('docs_client_package_view', { token })
      if (!r.success) {
        setState(r.state || 'error')
        return
      }
      setData(r)
      setState('ok')
      setPicked((prev) => {
        const next = { ...prev }
        for (const p of r.proposals) if (p.status !== 'signed' && !p.expired && next[p.token] === undefined) next[p.token] = true
        return next
      })
      const company = r.package?.client?.company_name
      if (company) setForm((f) => (f.company ? f : { ...f, company }))
    } catch {
      setState('error')
    }
  }, [token])

  useEffect(() => {
    load()
  }, [load])

  const onSignature = useCallback((img) => setSignature(img), [])

  if (state === 'loading') {
    return (
      <div style={S.page}>
        <ClientHeader kicker="Proposals" />
        <div style={{ ...S.container, paddingTop: 80, textAlign: 'center', color: 'rgba(255,255,255,0.5)' }}>
          Loading your proposals…
        </div>
      </div>
    )
  }
  if (state !== 'ok') {
    const copy = STATE_COPY[state] || STATE_COPY.error
    return <ClientStateScreen title={copy.title} message={copy.message} />
  }

  const proposals = data.proposals || []
  const open = proposals.filter((p) => p.status !== 'signed' && !p.expired)
  const chosen = open.filter((p) => picked[p.token])
  const canSign = chosen.length > 0 && form.name.trim() && EMAIL_RE.test(form.email.trim()) && signature

  async function signChosen() {
    setSubmitting(true)
    setError('')
    const results = []
    for (const p of chosen) {
      try {
        const r = await docsApi('docs_client_sign', {
          token: p.token,
          name: form.name.trim(),
          email: form.email.trim(),
          company: form.company.trim(),
          signature_image: signature,
          consent: true,
        })
        results.push({ p, ok: r.success || r.state === 'already_signed', error: r.error || r.state })
      } catch {
        results.push({ p, ok: false, error: 'connection' })
      }
    }
    const failed = results.filter((x) => !x.ok)
    if (failed.length) {
      setError(
        `${failed.map((x) => x.p.number).join(' and ')} could not be signed. Please check your connection and try again.`,
      )
    }
    setDone(results.filter((x) => x.ok).map((x) => x.p.number))
    setConfirming(false)
    setSubmitting(false)
    window.scrollTo({ top: 0, behavior: 'smooth' })
    load()
  }

  const total = chosen.reduce((sum, p) => sum + (Number(p.amount) || 0), 0)

  return (
    <div style={S.page}>
      <ClientHeader kicker="Proposals" />
      <div style={{ ...S.container, paddingTop: 36 }}>
        <div style={{ marginBottom: 28 }}>
          <div style={{ fontSize: 12, letterSpacing: '0.14em', textTransform: 'uppercase', color: 'rgba(255,255,255,0.45)', marginBottom: 10 }}>
            {proposals.length} {proposals.length === 1 ? 'proposal' : 'proposals'}
          </div>
          <h1 style={{ fontSize: 'clamp(24px, 5vw, 34px)', fontWeight: 750, letterSpacing: '-0.02em', margin: '0 0 14px' }}>
            {data.package.title}
          </h1>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px 34px', fontSize: 14, color: 'rgba(255,255,255,0.65)' }}>
            {data.package.client && (
              <span>
                Prepared for <b style={{ color: '#fff' }}>{data.package.client.company_name}</b>
              </span>
            )}
            <span>
              Prepared by <b style={{ color: '#fff' }}>{data.business?.name || 'Lithos Labs'}</b>
            </span>
          </div>
          <p style={{ fontSize: 14, color: 'rgba(255,255,255,0.6)', lineHeight: 1.6, margin: '16px 0 0' }}>
            Read each proposal below. At the bottom, choose the ones you approve and sign once.
          </p>
        </div>

        {done && done.length > 0 && (
          <div style={{ ...S.card, borderColor: 'rgba(255,255,255,0.35)', marginBottom: 24 }}>
            <div style={{ fontWeight: 700, fontSize: 16 }}>Thank you, your signature is saved</div>
            <div style={{ fontSize: 13.5, color: 'rgba(255,255,255,0.6)', marginTop: 4 }}>
              Signed: {done.join(' and ')}. Lithos Labs will send you the invoice next.
            </div>
          </div>
        )}

        {proposals.map((p, i) => {
          const signed = p.status === 'signed'
          return (
            <section key={p.token} style={{ marginBottom: 40 }}>
              <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 14, flexWrap: 'wrap', marginBottom: 14 }}>
                <div>
                  <div style={{ fontSize: 12, letterSpacing: '0.14em', textTransform: 'uppercase', color: 'rgba(255,255,255,0.45)' }}>
                    {i + 1}. {p.number}
                  </div>
                  <h2 style={{ fontSize: 21, fontWeight: 700, margin: '6px 0 0' }}>{p.title}</h2>
                </div>
                <div style={{ fontSize: 14, color: 'rgba(255,255,255,0.65)' }}>
                  {p.amount > 0 && <b style={{ color: '#fff' }}>{fmtMoney(p.amount, p.currency)}</b>}
                  <span
                    style={{
                      marginLeft: 12,
                      padding: '4px 10px',
                      borderRadius: 999,
                      fontSize: 12,
                      border: '1px solid rgba(255,255,255,0.3)',
                      background: signed ? '#fff' : 'transparent',
                      color: signed ? '#000' : 'rgba(255,255,255,0.75)',
                    }}
                  >
                    {signed
                      ? `Signed${p.signature?.signed_at ? ` ${fmtDate(p.signature.signed_at)}` : ''}`
                      : p.expired
                        ? 'Expired'
                        : 'Waiting for your signature'}
                  </span>
                </div>
              </div>
              {p.has_original ? (
                <PdfViewer url={clientFileUrl(p.token, signed && p.has_signed ? 'signed' : 'original')} />
              ) : (
                <div style={{ ...S.card, textAlign: 'center', color: 'rgba(255,255,255,0.5)' }}>This document is being prepared.</div>
              )}
            </section>
          )
        })}

        {open.length > 0 && (
          <div style={{ ...S.card, marginTop: 10 }}>
            <h2 style={{ fontSize: 19, fontWeight: 700, margin: '0 0 6px' }}>Approval &amp; Signature</h2>
            <p style={{ fontSize: 13.5, color: 'rgba(255,255,255,0.55)', lineHeight: 1.6, margin: '0 0 18px' }}>
              Choose what you approve. Your signature is added to each proposal you choose.
            </p>
            <OneSignerNote />

            <div style={{ display: 'grid', gap: 10, marginBottom: 18 }}>
              {open.map((p) => (
                <label
                  key={p.token}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 12,
                    padding: '14px 16px',
                    borderRadius: 12,
                    cursor: 'pointer',
                    border: `1px solid ${picked[p.token] ? 'rgba(255,255,255,0.6)' : 'rgba(255,255,255,0.15)'}`,
                    background: picked[p.token] ? 'rgba(255,255,255,0.06)' : 'transparent',
                  }}
                >
                  <input
                    type="checkbox"
                    checked={!!picked[p.token]}
                    onChange={(e) => setPicked({ ...picked, [p.token]: e.target.checked })}
                    style={{ width: 20, height: 20, accentColor: '#fff', flexShrink: 0 }}
                  />
                  <span style={{ flex: 1 }}>
                    <span style={{ display: 'block', fontWeight: 650 }}>I approve {p.title}</span>
                    <span style={{ fontSize: 12.5, color: 'rgba(255,255,255,0.5)' }}>
                      {p.number}
                      {p.amount > 0 ? ` · ${fmtMoney(p.amount, p.currency)}` : ''}
                    </span>
                  </span>
                </label>
              ))}
            </div>

            <div style={{ display: 'grid', gap: 16 }}>
              <div>
                <label style={S.label}>Full name</label>
                <input style={S.input} value={form.name} autoComplete="name" onChange={(e) => setForm({ ...form, name: e.target.value })} />
              </div>
              <div>
                <label style={S.label}>Email</label>
                <input style={S.input} type="email" autoComplete="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
              </div>
              <div>
                <label style={S.label}>Organization</label>
                <input style={S.input} autoComplete="organization" value={form.company} onChange={(e) => setForm({ ...form, company: e.target.value })} />
              </div>
              <div>
                <label style={S.label}>Signature</label>
                <SignaturePad onChange={onSignature} />
              </div>

              {error && <div style={{ color: '#ff6b6b', fontSize: 14 }}>{error}</div>}

              {!confirming ? (
                <button
                  style={{ ...S.primaryBtn, opacity: canSign ? 1 : 0.4, cursor: canSign ? 'pointer' : 'default' }}
                  disabled={!canSign}
                  onClick={() => setConfirming(true)}
                >
                  {chosen.length > 1 ? `Sign ${chosen.length} proposals` : 'Sign proposal'}
                </button>
              ) : (
                <div style={{ border: '1px solid rgba(255,255,255,0.25)', borderRadius: 12, padding: 18 }}>
                  <p style={{ fontSize: 14, lineHeight: 1.6, color: 'rgba(255,255,255,0.75)', margin: '0 0 16px' }}>
                    You are signing electronically as <b style={{ color: '#fff' }}>{form.name.trim()}</b> and approving{' '}
                    <b style={{ color: '#fff' }}>{chosen.map((p) => p.number).join(' and ')}</b>
                    {total > 0 ? ` (${fmtMoney(total, chosen[0]?.currency)} in total)` : ''}.
                  </p>
                  <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                    <button style={{ ...S.primaryBtn, width: 'auto', padding: '14px 28px' }} disabled={submitting} onClick={signChosen}>
                      {submitting ? 'Signing…' : 'Confirm & Sign'}
                    </button>
                    <button
                      style={{
                        background: 'transparent',
                        color: 'rgba(255,255,255,0.7)',
                        border: '1px solid rgba(255,255,255,0.2)',
                        borderRadius: 999,
                        padding: '14px 24px',
                        fontSize: 15,
                        cursor: 'pointer',
                      }}
                      disabled={submitting}
                      onClick={() => setConfirming(false)}
                    >
                      Go back
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        <div style={{ marginTop: 40, textAlign: 'center', fontSize: 12.5, color: 'rgba(255,255,255,0.35)' }}>
          Lithos Labs · Aruba · This is a secure document page. The link is unique to you.
        </div>
      </div>
    </div>
  )
}
