// Electronic signature pad — draw with mouse or touch, or type a signature.
// Exposes the result as a PNG data URL via onChange (null when empty).
// "Full screen" opens a large drawing area over the whole screen for more room.

import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

const PAD_H = 160
const MAX_OUT_W = 1000 // keeps the saved image small enough for the server limits

// Crop a signature canvas to its ink (plus a little margin), so the image that
// goes into the PDF is the signature itself, not a wide empty box.
function trimmedDataUrl(canvas, pad = 14) {
  const ctx = canvas.getContext('2d')
  const { width: w, height: h } = canvas
  const data = ctx.getImageData(0, 0, w, h).data
  let minX = w, minY = h, maxX = -1, maxY = -1
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (data[(y * w + x) * 4 + 3] > 8) {
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (y < minY) minY = y
        if (y > maxY) maxY = y
      }
    }
  }
  if (maxX < 0) return null
  const x0 = Math.max(0, minX - pad)
  const y0 = Math.max(0, minY - pad)
  const cw = Math.min(w, maxX + pad) - x0
  const ch = Math.min(h, maxY + pad) - y0
  const scale = Math.min(1, MAX_OUT_W / cw)
  const out = document.createElement('canvas')
  out.width = Math.round(cw * scale)
  out.height = Math.round(ch * scale)
  const octx = out.getContext('2d')
  octx.imageSmoothingQuality = 'high'
  octx.drawImage(canvas, x0, y0, cw, ch, 0, 0, out.width, out.height)
  return out.toDataURL('image/png')
}

// Sets a canvas up for drawing at its CSS size. Returns a cleanup function.
function attachDrawing(canvas, { height, lineWidth, onFirstInk, onStrokeEnd }) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2)
  const rect = canvas.getBoundingClientRect()
  canvas.width = Math.round(rect.width * dpr)
  canvas.height = Math.round((height || rect.height) * dpr)
  const ctx = canvas.getContext('2d')
  ctx.scale(dpr, dpr)
  ctx.lineWidth = lineWidth
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.strokeStyle = '#111'
  let drawing = false
  let inked = false

  const pos = (e) => {
    const r = canvas.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }
  const down = (e) => {
    e.preventDefault()
    drawing = true
    const { x, y } = pos(e)
    ctx.beginPath()
    ctx.moveTo(x, y)
    canvas.setPointerCapture?.(e.pointerId)
  }
  const move = (e) => {
    if (!drawing) return
    e.preventDefault()
    const { x, y } = pos(e)
    ctx.lineTo(x, y)
    ctx.stroke()
    if (!inked) {
      inked = true
      onFirstInk?.()
    }
  }
  const up = () => {
    if (drawing && inked) onStrokeEnd?.()
    drawing = false
  }
  canvas.addEventListener('pointerdown', down)
  canvas.addEventListener('pointermove', move)
  canvas.addEventListener('pointerup', up)
  canvas.addEventListener('pointercancel', up)
  return () => {
    canvas.removeEventListener('pointerdown', down)
    canvas.removeEventListener('pointermove', move)
    canvas.removeEventListener('pointerup', up)
    canvas.removeEventListener('pointercancel', up)
  }
}

// Draws a finished signature image centered in the small pad as a preview.
function drawPreview(canvas, img) {
  if (!canvas || !img) return
  const pic = new Image()
  pic.onload = () => {
    const dpr = canvas.width / Math.max(1, canvas.getBoundingClientRect().width)
    const ctx = canvas.getContext('2d')
    ctx.save()
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    const s = Math.min((canvas.width - 24 * dpr) / pic.width, (canvas.height - 24 * dpr) / pic.height)
    const w = pic.width * s
    const h = pic.height * s
    ctx.drawImage(pic, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h)
    ctx.restore()
  }
  pic.src = img
}

const tabBtn = (active) => ({
  padding: '8px 16px',
  fontSize: 13,
  fontWeight: 600,
  borderRadius: 999,
  cursor: 'pointer',
  border: active ? '1px solid #fff' : '1px solid rgba(255,255,255,0.2)',
  background: active ? '#fff' : 'transparent',
  color: active ? '#000' : 'rgba(255,255,255,0.7)',
})

// Big drawing area over the whole screen.
function FullScreenPad({ onDone, onCancel }) {
  const canvasRef = useRef(null)
  const [empty, setEmpty] = useState(true)
  const [size, setSize] = useState(() => ({ w: window.innerWidth, h: window.innerHeight }))

  // Follow screen size and phone rotation (redraws a clean area).
  useEffect(() => {
    const onResize = () => setSize({ w: window.innerWidth, h: window.innerHeight })
    window.addEventListener('resize', onResize)
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      window.removeEventListener('resize', onResize)
      document.body.style.overflow = prevOverflow
    }
  }, [])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    setEmpty(true)
    const lineWidth = Math.max(3, Math.min(6, Math.min(size.w, size.h) / 160))
    return attachDrawing(canvas, { lineWidth, onFirstInk: () => setEmpty(false) })
  }, [size])

  const clear = () => {
    const c = canvasRef.current
    if (c) c.getContext('2d').clearRect(0, 0, c.width, c.height)
    setEmpty(true)
  }

  const portraitPhone = size.w < 600 && size.h > size.w

  return (
    <div
      role="dialog"
      aria-label="Sign full screen"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 1000,
        background: '#0a0a0a',
        display: 'flex',
        flexDirection: 'column',
        padding: 'max(12px, env(safe-area-inset-top)) 12px max(12px, env(safe-area-inset-bottom))',
        boxSizing: 'border-box',
        gap: 10,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <div style={{ color: '#fff', fontSize: 15, fontWeight: 600, marginRight: 'auto' }}>
          Sign in the white area
          {portraitPhone && (
            <span style={{ display: 'block', fontSize: 12, fontWeight: 400, color: 'rgba(255,255,255,0.5)', marginTop: 2 }}>
              Tip: turn your phone sideways for more room
            </span>
          )}
        </div>
        {!empty && (
          <button type="button" style={tabBtn(false)} onClick={clear}>
            Clear
          </button>
        )}
        <button type="button" style={tabBtn(false)} onClick={onCancel}>
          Cancel
        </button>
        <button
          type="button"
          style={{ ...tabBtn(true), opacity: empty ? 0.4 : 1, cursor: empty ? 'default' : 'pointer' }}
          disabled={empty}
          onClick={() => {
            const img = trimmedDataUrl(canvasRef.current, 24)
            if (img) onDone(img)
          }}
        >
          Use this signature
        </button>
      </div>
      <div style={{ position: 'relative', flex: 1, minHeight: 0 }}>
        <canvas
          ref={canvasRef}
          style={{
            width: '100%',
            height: '100%',
            background: '#fff',
            borderRadius: 14,
            touchAction: 'none',
            cursor: 'crosshair',
            display: 'block',
          }}
        />
        {/* signing line */}
        <div
          style={{
            position: 'absolute',
            left: '8%',
            right: '8%',
            bottom: '28%',
            borderBottom: '2px solid rgba(0,0,0,0.12)',
            pointerEvents: 'none',
          }}
        />
        {empty && (
          <div
            style={{
              position: 'absolute',
              inset: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              pointerEvents: 'none',
              color: 'rgba(0,0,0,0.25)',
              fontSize: 18,
            }}
          >
            Sign here
          </div>
        )}
      </div>
    </div>
  )
}

export default function SignaturePad({ onChange }) {
  const canvasRef = useRef(null)
  const hasInk = useRef(false)
  const [mode, setMode] = useState('draw') // draw | type
  const [typed, setTyped] = useState('')
  const [empty, setEmpty] = useState(true)
  const [full, setFull] = useState(false)
  const previewRef = useRef(null) // signature from full screen, shown in the small pad

  // --- drawing in the small pad -----------------------------------------
  useEffect(() => {
    if (mode !== 'draw') return
    const canvas = canvasRef.current
    if (!canvas) return
    const cleanup = attachDrawing(canvas, {
      height: PAD_H,
      lineWidth: 2.2,
      onFirstInk: () => {
        hasInk.current = true
        setEmpty(false)
      },
      onStrokeEnd: () => onChange?.(trimmedDataUrl(canvas) || canvas.toDataURL('image/png')),
    })
    if (previewRef.current) drawPreview(canvas, previewRef.current)
    return cleanup
  }, [mode, onChange])

  // --- typed --------------------------------------------------------------
  useEffect(() => {
    if (mode !== 'type') return
    if (!typed.trim()) {
      onChange?.(null)
      setEmpty(true)
      return
    }
    const c = document.createElement('canvas')
    const font = 'italic 64px "Snell Roundhand", "Brush Script MT", "Segoe Script", cursive'
    const text = typed.trim().slice(0, 40)
    const measure = c.getContext('2d')
    measure.font = font
    // Size the canvas to the name so long names are never cut off.
    c.width = Math.ceil(Math.max(200, measure.measureText(text).width + 60))
    c.height = 220
    const ctx = c.getContext('2d')
    ctx.fillStyle = '#111'
    ctx.font = font
    ctx.textBaseline = 'middle'
    ctx.fillText(text, 24, 110)
    onChange?.(trimmedDataUrl(c) || c.toDataURL('image/png'))
    setEmpty(false)
  }, [typed, mode, onChange])

  const clearSmall = () => {
    const canvas = canvasRef.current
    if (canvas) canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height)
  }

  const clear = () => {
    previewRef.current = null
    hasInk.current = false
    setEmpty(true)
    setTyped('')
    onChange?.(null)
    if (mode === 'draw') clearSmall()
  }

  // The full screen signature becomes the signature; the small pad shows a preview of it.
  const applyFull = useCallback(
    (img) => {
      setFull(false)
      setTyped('')
      previewRef.current = img
      hasInk.current = true
      setEmpty(false)
      onChange?.(img)
      if (mode === 'draw') drawPreview(canvasRef.current, img)
      else setMode('draw') // the draw effect shows the preview once the pad is back
    },
    [onChange, mode],
  )

  return (
    <div>
      <div style={{ display: 'flex', gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
        <button type="button" style={tabBtn(mode === 'draw')} onClick={() => { setMode('draw'); clear() }}>
          Draw
        </button>
        <button type="button" style={tabBtn(mode === 'type')} onClick={() => { setMode('type'); clear() }}>
          Type
        </button>
        <button type="button" style={tabBtn(false)} onClick={() => setFull(true)}>
          ⤢ Full screen
        </button>
        {!empty && (
          <button
            type="button"
            onClick={clear}
            style={{ ...tabBtn(false), marginLeft: 'auto', border: '1px solid rgba(255,255,255,0.15)' }}
          >
            Clear
          </button>
        )}
      </div>

      {mode === 'draw' ? (
        <div style={{ position: 'relative' }}>
          <canvas
            ref={canvasRef}
            style={{
              width: '100%',
              height: PAD_H,
              background: '#fff',
              borderRadius: 10,
              touchAction: 'none',
              cursor: 'crosshair',
              display: 'block',
            }}
          />
          {empty && (
            <div
              style={{
                position: 'absolute',
                inset: 0,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 10,
                pointerEvents: 'none',
                color: 'rgba(0,0,0,0.3)',
                fontSize: 14,
              }}
            >
              Sign here
              <button
                type="button"
                onClick={() => setFull(true)}
                style={{
                  pointerEvents: 'auto',
                  padding: '7px 14px',
                  borderRadius: 999,
                  border: '1px solid rgba(0,0,0,0.2)',
                  background: 'transparent',
                  color: 'rgba(0,0,0,0.6)',
                  fontSize: 12.5,
                  cursor: 'pointer',
                }}
              >
                Need more room? Open full screen
              </button>
            </div>
          )}
        </div>
      ) : (
        <div>
          <input
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            placeholder="Type your full name"
            style={{
              width: '100%',
              padding: '14px 16px',
              borderRadius: 10,
              border: '1px solid rgba(255,255,255,0.2)',
              background: 'rgba(255,255,255,0.05)',
              color: '#fff',
              fontSize: 15,
              outline: 'none',
              boxSizing: 'border-box',
            }}
          />
          {typed.trim() && (
            <div
              style={{
                marginTop: 10,
                background: '#fff',
                borderRadius: 10,
                padding: '18px 20px',
                fontFamily: '"Snell Roundhand", "Brush Script MT", "Segoe Script", cursive',
                fontStyle: 'italic',
                fontSize: 34,
                color: '#111',
              }}
            >
              {typed.trim()}
            </div>
          )}
        </div>
      )}

      {full && createPortal(<FullScreenPad onDone={applyFull} onCancel={() => setFull(false)} />, document.body)}
    </div>
  )
}
