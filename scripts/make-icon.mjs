// Erzeugt das App-Icon ohne externe Tools: resources/icon.png (256px) und build/icon.ico (mehrere Grössen).
// Motiv: blaues abgerundetes Quadrat mit weisser Notizkarte und gelber Markierung.
import { mkdirSync, writeFileSync } from 'node:fs'
import { deflateSync } from 'node:zlib'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)]

function sdRoundRect(px, py, cx, cy, hw, hh, r) {
  const qx = Math.abs(px - cx) - hw + r
  const qy = Math.abs(py - cy) - hh + r
  return Math.min(Math.max(qx, qy), 0) + Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) - r
}

// Ebenen von hinten nach vorne: [Form-Funktion, Farbe-Funktion]
const C1 = hex('#5B8DF5')
const C2 = hex('#2F5EC8')
const layers = [
  [(x, y) => sdRoundRect(x, y, 0.5, 0.5, 0.45, 0.45, 0.2), (x, y) => {
    const t = Math.min(1, Math.max(0, (x + y) / 2))
    return C1.map((c, i) => c + (C2[i] - c) * t)
  }],
  [(x, y) => sdRoundRect(x, y, 0.5, 0.52, 0.26, 0.3, 0.05), () => [255, 255, 255]],
  [(x, y) => sdRoundRect(x, y, 0.45, 0.36, 0.13, 0.03, 0.03), () => hex('#2F5EC8')],
  [(x, y) => sdRoundRect(x, y, 0.47, 0.5, 0.17, 0.045, 0.02), () => hex('#FFE066')],
  [(x, y) => sdRoundRect(x, y, 0.47, 0.5, 0.15, 0.018, 0.018), () => hex('#8A6D00')],
  [(x, y) => sdRoundRect(x, y, 0.5, 0.62, 0.16, 0.018, 0.018), () => hex('#C3CFEA')],
  [(x, y) => sdRoundRect(x, y, 0.44, 0.71, 0.1, 0.018, 0.018), () => hex('#C3CFEA')]
]

function render(size) {
  const px = Buffer.alloc(size * size * 4)
  const SS = 4
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      let r = 0, g = 0, b = 0, a = 0
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const x = (i + (sx + 0.5) / SS) / size
          const y = (j + (sy + 0.5) / SS) / size
          let cr = 0, cg = 0, cb = 0, ca = 0
          for (const [shape, color] of layers) {
            if (shape(x, y) > 0) continue
            const [lr, lg, lb] = color(x, y)
            cr = lr; cg = lg; cb = lb; ca = 1
          }
          r += cr * ca; g += cg * ca; b += cb * ca; a += ca
        }
      }
      const o = (j * size + i) * 4
      const n = SS * SS
      px[o + 3] = Math.round((a / n) * 255)
      if (a > 0) {
        px[o] = Math.round(r / a)
        px[o + 1] = Math.round(g / a)
        px[o + 2] = Math.round(b / a)
      }
    }
  }
  return px
}

const CRC = new Uint32Array(256).map((_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
function crc32(buf) {
  let c = 0xffffffff
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
function chunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const td = Buffer.concat([Buffer.from(type), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(td))
  return Buffer.concat([len, td, crc])
}
function png(size) {
  const raw = render(size)
  const rows = Buffer.alloc(size * (size * 4 + 1))
  for (let y = 0; y < size; y++) {
    rows[y * (size * 4 + 1)] = 0
    raw.copy(rows, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4)
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(rows, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ])
}

function ico(sizes) {
  const images = sizes.map((s) => png(s))
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(sizes.length, 4)
  const dir = Buffer.alloc(16 * sizes.length)
  let offset = 6 + dir.length
  sizes.forEach((s, i) => {
    const o = i * 16
    dir[o] = s >= 256 ? 0 : s
    dir[o + 1] = s >= 256 ? 0 : s
    dir.writeUInt16LE(1, o + 4)
    dir.writeUInt16LE(32, o + 6)
    dir.writeUInt32LE(images[i].length, o + 8)
    dir.writeUInt32LE(offset, o + 12)
    offset += images[i].length
  })
  return Buffer.concat([header, dir, ...images])
}

mkdirSync(join(root, 'resources'), { recursive: true })
mkdirSync(join(root, 'build'), { recursive: true })
writeFileSync(join(root, 'resources', 'icon.png'), png(256))
writeFileSync(join(root, 'build', 'icon.ico'), ico([16, 24, 32, 48, 64, 128, 256]))
console.log('Icon erstellt: resources/icon.png, build/icon.ico')
