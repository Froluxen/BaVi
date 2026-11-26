/**
 * Laboratorio de prompts: envía un prompt crudo (desde archivo) a completar()
 * en el teléfono y muestra la salida + tiempos. Sin tocar la app.
 * Uso: node scripts/sonda.mjs prompt.txt '{"temperature":0.3,"nPredict":80,"noThink":false}'
 */
import { readFileSync } from 'node:fs'
import { conectar } from './lib/cdp.mjs'

const { evaluar, cerrar, consola } = await conectar()
try {
  const prompt = readFileSync(process.argv[2], 'utf8')
  const opts = JSON.parse(process.argv[3] ?? '{}')
  const t0 = Date.now()
  const salida = await evaluar(
    `__bakedvis.completar([{role:'user', content: ${JSON.stringify(prompt)}}], ${JSON.stringify(opts)}).then(x => x == null ? null : String(x).slice(0, 800))`,
  )
  console.log(`ms: ${Date.now() - t0}`)
  console.log(`salida: ${salida}`)
  const ultimo = consola.filter((c) => typeof c === 'string' && c.includes('tokens_predicted')).at(-1)
  if (ultimo) {
    const m = ultimo.match(/"prompt_n":(\d+),"predicted_n":(\d+)/)
    if (m) console.log(`prompt_n: ${m[1]} predicted_n: ${m[2]}`)
  }
} finally {
  cerrar()
}
