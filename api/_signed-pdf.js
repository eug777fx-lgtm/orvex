// Signed proposal PDF: stamps the client's name, signature and date into the
// proposal's own signature box (when the proposal has one set), then appends a
// signature certificate page as the audit record. Not a Vercel function.
//
// proposal.sign_box (optional, PDF points from the bottom left of the page):
//   { page: 5,                                   // 1 based page number
//     name:      { x, y, size?, maxWidth? },      // text baseline
//     signature: { x, y, w, h },                  // box the image is fitted into
//     date:      { x, y, size? } }                // text baseline

// Standard PDF fonts only cover Windows-1252. Swap anything else for a close
// character so a name with an unusual symbol can never break the signed PDF.
const WIN1252_EXTRA = new Set('€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ')
export function pdfSafe(input) {
  return String(input ?? '')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, ', ')
    .split('')
    .map((ch) => {
      const c = ch.charCodeAt(0)
      if (c === 10 || c === 13) return ' '
      if ((c >= 32 && c <= 126) || (c >= 160 && c <= 255) || WIN1252_EXTRA.has(ch)) return ch
      const plain = ch.normalize('NFD').replace(/[̀-ͯ]/g, '')
      return /^[\x20-\x7e]$/.test(plain) ? plain : ''
    })
    .join('')
    .replace(/\s+/g, ' ')
    .replace(/\s+([,.])/g, '$1')
    .trim()
}

const dateLong = (d) =>
  new Date(d || Date.now()).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'America/Aruba',
  })

async function embedSignature(pdf, dataUrl) {
  const m = String(dataUrl || '').match(/^data:image\/(png|jpeg|jpg);base64,(.*)$/)
  if (!m) return null
  const bytes = Buffer.from(m[2], 'base64')
  return m[1] === 'png' ? pdf.embedPng(bytes) : pdf.embedJpg(bytes)
}

export async function generateSignedPdf({ originalBytes, proposal, client, signature }) {
  const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib')
  const pdf = await PDFDocument.load(originalBytes, { ignoreEncryption: true })
  const font = await pdf.embedFont(StandardFonts.Helvetica)
  const fontBold = await pdf.embedFont(StandardFonts.HelveticaBold)
  const ink = rgb(0.07, 0.07, 0.07)
  const gray = rgb(0.4, 0.4, 0.4)

  let sigImg = null
  try {
    sigImg = await embedSignature(pdf, signature.signature_image)
  } catch (e) {
    console.error('embed signature image failed:', e.message)
  }

  const signerLine = pdfSafe(
    `${signature.signer_name}${signature.signer_company ? `, ${signature.signer_company}` : ''}`,
  )
  const signedDate = dateLong(signature.signed_at)

  // 1) In place: the client's signature box on the proposal itself.
  let box = proposal.sign_box
  if (typeof box === 'string') {
    try {
      box = JSON.parse(box)
    } catch {
      box = null
    }
  }
  let stampedInPlace = false
  const pages = pdf.getPages()
  if (box && Number(box.page) >= 1 && Number(box.page) <= pages.length) {
    const p = pages[Number(box.page) - 1]
    if (box.name) {
      const size = Number(box.name.size) || 10
      let txt = signerLine
      const maxW = Number(box.name.maxWidth) || 220
      while (txt.length > 3 && font.widthOfTextAtSize(txt, size) > maxW) txt = txt.slice(0, -1)
      p.drawText(txt, { x: Number(box.name.x), y: Number(box.name.y), size, font, color: ink })
    }
    if (box.signature && sigImg) {
      const dims = sigImg.scaleToFit(Number(box.signature.w) || 200, Number(box.signature.h) || 36)
      p.drawImage(sigImg, {
        x: Number(box.signature.x),
        y: Number(box.signature.y),
        width: dims.width,
        height: dims.height,
      })
    }
    if (box.date) {
      p.drawText(signedDate, {
        x: Number(box.date.x),
        y: Number(box.date.y),
        size: Number(box.date.size) || 10,
        font,
        color: ink,
      })
    }
    stampedInPlace = true
  }

  // 2) Certificate page (audit record).
  const page = pdf.addPage([595.28, 841.89]) // A4
  const { width, height } = page.getSize()
  let y = height - 64
  const text = (str, x, opts = {}) => {
    page.drawText(pdfSafe(str), {
      x,
      y,
      size: opts.size || 10,
      font: opts.bold ? fontBold : font,
      color: opts.color || ink,
      maxWidth: opts.maxWidth || width - x - 56,
      lineHeight: (opts.size || 10) * 1.4,
    })
  }

  text('LITHOS LABS', 56, { size: 12, bold: true })
  y -= 26
  text('Signature certificate', 56, { size: 20, bold: true })
  y -= 16
  page.drawLine({ start: { x: 56, y }, end: { x: width - 56, y }, thickness: 0.8, color: gray })
  y -= 26

  const row = (label, value) => {
    text(label.toUpperCase(), 56, { size: 8, color: gray })
    y -= 13
    text(value || 'Not given', 56, { size: 11 })
    y -= 22
  }

  row('Document', `${proposal.number}, ${proposal.title}`)
  row('Prepared for', client?.company_name || '')
  row('Signed by', signerLine)
  row('Signer email', signature.signer_email)
  row('Signed on', `${signedDate} (${new Date(signature.signed_at || Date.now()).toISOString()} UTC)`)

  text('SIGNATURE', 56, { size: 8, color: gray })
  y -= 8
  if (sigImg) {
    const dims = sigImg.scaleToFit(260, 90)
    y -= dims.height
    page.drawImage(sigImg, { x: 56, y, width: dims.width, height: dims.height })
    y -= 8
    page.drawLine({ start: { x: 56, y }, end: { x: 336, y }, thickness: 0.8, color: ink })
    y -= 26
  } else {
    y -= 30
  }

  row('Original document SHA-256', signature.doc_sha256 || '')
  if (signature.ip) row('Signer IP', signature.ip)

  y -= 4
  text(
    `The signer reviewed this document online and confirmed that they were signing it electronically and agree to its terms. ${
      stampedInPlace
        ? 'Their name, signature and date were placed in the acceptance section and this certificate page was added by the Lithos Labs document system at signing. All other content is unchanged from the original document.'
        : 'This certificate page was added by the Lithos Labs document system at signing. The preceding pages are the original document, unchanged.'
    }`,
    56,
    { size: 8.5, color: gray },
  )

  return Buffer.from(await pdf.save())
}
