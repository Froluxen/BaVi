/**
 * Shell para evaluar JS en el WebView de la app por ADB/CDP.
 * Muestra además la consola de la app (donde dejan rastro los fallos de la IA).
 * Uso: node scripts/cdp.mjs "expresión" [más expresiones...]
 */
import { conectar } from './lib/cdp.mjs'

const { evaluar, cerrar, consola } = await conectar()
const vaciar = () => {
  if (consola.length === 0) return
  console.log('  [consola] ' + consola.join('\n  [consola] '))
  consola.length = 0
}
try {
  for (const expresion of process.argv.slice(2)) {
    let valor
    try {
      valor = await evaluar(expresion)
    } catch (e) {
      valor = `ERROR: ${e.message}`
    }
    console.log(`${expresion}\n  -> ${JSON.stringify(valor, null, 2) ?? String(valor)}`)
    vaciar()
  }
} finally {
  vaciar()
  cerrar()
}
