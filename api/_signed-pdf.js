// Proposal PDFs: stamps the Lithos Labs countersignature (your saved signature)
// and, once the client signs, the client's name, signature and date into the
// proposal's own acceptance boxes, plus a signature certificate page as the
// audit record. The stored original PDF is never changed. Not a Vercel function.
//
// proposal.sign_box (optional, PDF points from the bottom left of the page):
//   { page: 5,                                     // 1 based page number
//     name:      { x, y, size?, maxWidth? },        // client: text baseline
//     signature: { x, y, w, h },                    // client: image box
//     date:      { x, y, size? },                   // client: text baseline
//     provider:  { name: {...}, signature: {...}, date: {...} } }  // Lithos Labs side
//
// settings.signature (saved in Proposals & invoices, Settings):
//   { image: 'data:image/png;base64,...', name: 'Eugene A. Muyden', title: 'Founder' }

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

export const dateLong = (d) =>
  new Date(d || Date.now()).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'America/Aruba',
  })

const parseBox = (box) => {
  if (typeof box === 'string') {
    try {
      return JSON.parse(box)
    } catch {
      return null
    }
  }
  return box && typeof box === 'object' ? box : null
}

async function embedSignature(pdf, dataUrl) {
  const m = String(dataUrl || '').match(/^data:image\/(png|jpeg|jpg);base64,(.*)$/)
  if (!m) return null
  try {
    const bytes = Buffer.from(m[2], 'base64')
    return m[1] === 'png' ? await pdf.embedPng(bytes) : await pdf.embedJpg(bytes)
  } catch (e) {
    console.error('embed signature image failed:', e.message)
    return null
  }
}

// Draw a name, a signature image and a date into one column of the acceptance section.
function stampColumn(page, slot, { text, image, date, font, ink }) {
  if (!slot) return false
  if (slot.name && text) {
    const size = Number(slot.name.size) || 10
    const maxW = Number(slot.name.maxWidth) || 220
    let txt = pdfSafe(text)
    while (txt.length > 3 && font.widthOfTextAtSize(txt, size) > maxW) txt = txt.slice(0, -1)
    page.drawText(txt, { x: Number(slot.name.x), y: Number(slot.name.y), size, font, color: ink })
  }
  if (slot.signature && image) {
    const dims = image.scaleToFit(Number(slot.signature.w) || 200, Number(slot.signature.h) || 36)
    page.drawImage(image, { x: Number(slot.signature.x), y: Number(slot.signature.y), width: dims.width, height: dims.height })
  }
  if (slot.date && date) {
    page.drawText(date, { x: Number(slot.date.x), y: Number(slot.date.y), size: Number(slot.date.size) || 10, font, color: ink })
  }
  return true
}

async function openPdf(originalBytes) {
  const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib')
  const pdf = await PDFDocument.load(originalBytes, { ignoreEncryption: true })
  return {
    pdf,
    rgb,
    font: await pdf.embedFont(StandardFonts.Helvetica),
    fontBold: await pdf.embedFont(StandardFonts.HelveticaBold),
  }
}

// The Lithos Labs side: your saved signature, name and title, dated the day the proposal was made.
async function stampProvider({ pdf, font, ink }, proposal, settings) {
  const box = parseBox(proposal.sign_box)
  const sig = settings?.signature || {}
  if (!box?.provider || !sig.image) return false
  const pages = pdf.getPages()
  const n = Number(box.provider.page || box.page)
  if (!(n >= 1 && n <= pages.length)) return false
  const image = await embedSignature(pdf, sig.image)
  const who = [sig.name, sig.title].filter(Boolean).join(', ')
  return stampColumn(pages[n - 1], box.provider, {
    text: who,
    image,
    date: dateLong(proposal.created_at),
    font,
    ink,
  })
}

// What the client sees before signing: the original with your countersignature on it.
export async function renderProposalForClient({ originalBytes, proposal, settings }) {
  const box = parseBox(proposal.sign_box)
  if (!box?.provider || !settings?.signature?.image) return originalBytes
  const doc = await openPdf(originalBytes)
  const ink = doc.rgb(0.07, 0.07, 0.07)
  const done = await stampProvider({ ...doc, ink }, proposal, settings)
  return done ? Buffer.from(await doc.pdf.save()) : originalBytes
}

export async function generateSignedPdf({ originalBytes, proposal, client, signature, settings }) {
  const doc = await openPdf(originalBytes)
  const { pdf, font, fontBold, rgb } = doc
  const ink = rgb(0.07, 0.07, 0.07)
  const gray = rgb(0.4, 0.4, 0.4)

  await stampProvider({ pdf, font, ink }, proposal, settings)

  const sigImg = await embedSignature(pdf, signature.signature_image)
  const signerLine = pdfSafe(
    `${signature.signer_name}${signature.signer_company ? `, ${signature.signer_company}` : ''}`,
  )
  const signedDate = dateLong(signature.signed_at)

  // 1) In place: the client's signature box on the proposal itself.
  const box = parseBox(proposal.sign_box)
  let stampedInPlace = false
  const pages = pdf.getPages()
  if (box && Number(box.page) >= 1 && Number(box.page) <= pages.length) {
    stampedInPlace = stampColumn(pages[Number(box.page) - 1], box, {
      text: signerLine,
      image: sigImg,
      date: signedDate,
      font,
      ink,
    })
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
