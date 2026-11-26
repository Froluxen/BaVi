// Política 0 emojis: falla si encuentra emoji en src/.
// Uso: npm run check:emoji
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', 'src')
// Pictogramas, símbolos misceláneos, dingbats, flechas decorativas y VS16
const EMOJI_RE = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}]/u

let fallos = 0

function recorrer(dir) {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e)
    if (statSync(p).isDirectory()) {
      recorrer(p)
      continue
    }
    if (!['.ts', '.tsx'].includes(extname(p))) continue
    const texto = readFileSync(p, 'utf8')
    const lineas = texto.split('\n')
    lineas.forEach((l, i) => {
      if (EMOJI_RE.test(l)) {
        console.error(`${p}:${i + 1}: ${l.trim()}`)
        fallos++
      }
    })
  }
}

recorrer(ROOT)
if (fallos > 0) {
  console.error(`\n0-emoji: ${fallos} línea(s) con emoji en src/. Usa lucide-react.`)
  process.exit(1)
}
console.log('0-emoji: OK, sin emojis en src/.')
