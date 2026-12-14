const mime: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp',
  gif: 'image/gif', bmp: 'image/bmp', avif: 'image/avif'
}
export function detectMime(bytes: ArrayBuffer, fileType = '') {
  const head = String.fromCharCode(...new Uint8Array(bytes, 0, Math.min(32, bytes.byteLength)))
  if (head.startsWith('\x89PNG\r\n\x1a\n')) return mime.png
  if (head.startsWith('\xff\xd8\xff')) return mime.jpg
  if (head.startsWith('GIF87a') || head.startsWith('GIF89a')) return mime.gif
  if (head.startsWith('RIFF') && head.slice(8, 12) === 'WEBP') return mime.webp
  if (head.startsWith('BM')) return mime.bmp
  if (head.slice(4, 8) === 'ftyp' && /avif|avis/.test(head.slice(8))) return mime.avif
  return mime[fileType.toLowerCase().replace(/^\./, '')] || 'application/octet-stream'
}

export async function sha256(data: ArrayBuffer) {
  if (globalThis.crypto?.subtle) {
    try {
      const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', data))
      return Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join('')
    } catch { /* Some isolated frame origins lack Web Crypto. */ }
  }
  return fallbackHash(data)
}

const constants = [
  0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
  0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
  0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
  0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
  0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
  0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
  0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
  0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2
]
const rotate = (x: number, n: number) => (x >>> n) | (x << (32 - n))
export function fallbackHash(data: ArrayBuffer) {
  const len = data.byteLength
  const full = len & ~63
  const view = new DataView(data)
  const tailLen = len - full
  const tail = new Uint8Array(tailLen + 9 <= 64 ? 64 : 128)
  if (tailLen) tail.set(new Uint8Array(data, full, tailLen))
  tail[tailLen] = 128
  const tailView = new DataView(tail.buffer)
  const hi = Math.floor(len / 0x20000000)
  const lo = (len << 3) >>> 0
  tailView.setUint32(tail.length - 8, hi)
  tailView.setUint32(tail.length - 4, lo)
  const hash = new Uint32Array([0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19])
  const words = new Uint32Array(64)
  const block = (src: DataView, offset: number) => {
    for (let i = 0; i < 16; i++) words[i] = src.getUint32(offset + i * 4)
    for (let i = 16; i < 64; i++) {
      const x = words[i - 15], y = words[i - 2]
      words[i] = (words[i - 16] + (rotate(x,7) ^ rotate(x,18) ^ (x >>> 3)) +
        words[i - 7] + (rotate(y,17) ^ rotate(y,19) ^ (y >>> 10))) | 0
    }
    let a = hash[0], b = hash[1], c = hash[2], d = hash[3]
    let e = hash[4], f = hash[5], g = hash[6], h = hash[7]
    for (let i = 0; i < 64; i++) {
      const t1 = (h + (rotate(e,6) ^ rotate(e,11) ^ rotate(e,25)) +
        ((e & f) ^ (~e & g)) + constants[i] + words[i]) | 0
      const t2 = ((rotate(a,2) ^ rotate(a,13) ^ rotate(a,22)) + ((a & b) ^ (b & c) ^ (a & c))) | 0
      h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0
    }
    hash[0] += a; hash[1] += b; hash[2] += c; hash[3] += d
    hash[4] += e; hash[5] += f; hash[6] += g; hash[7] += h
  }
  for (let start = 0; start < full; start += 64) block(view, start)
  for (let start = 0; start < tail.length; start += 64) block(tailView, start)
  return Array.from(hash, n => n.toString(16).padStart(8, '0')).join('')
}

export type Bitmap = ImageBitmap | HTMLCanvasElement
export async function decode(bytes: ArrayBuffer, fileType?: string): Promise<Bitmap> {
  const blob = new Blob([bytes], { type: detectMime(bytes, fileType) })
  try { return await createImageBitmap(blob) } catch {
    const url = URL.createObjectURL(blob)
    try {
      const img = new Image()
      img.src = url
      await img.decode()
      const canvas = document.createElement('canvas')
      canvas.width = img.naturalWidth
      canvas.height = img.naturalHeight
      canvas.getContext('2d')!.drawImage(img, 0, 0)
      return canvas
    } finally { URL.revokeObjectURL(url) }
  }
}
