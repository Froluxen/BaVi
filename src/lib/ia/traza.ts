/**
 * Traza de depuración del pipeline de IA (solo consola, no UI).
 * Sirve para demostrar qué cerebro respondió y cómo llegó a la decisión:
 *   adb logcat -s Capacitor/Console | Select-String "Bavi/IA"
 * o en Chrome: chrome://inspect → WebView → Console.
 *
 * Va línea por línea (logcat imprime "[object Object]" si se le pasa un objeto)
 * y no guarda nada ni cambia el comportamiento: solo imprime.
 */

export type CerebroTraza = 'ollama-pc' | 'ia-local' | 'reglas' | 'setup' | 'pendiente'

export interface DatosTraza {
  frase?: string
  ms?: number
  nota?: string
  prompt?: string
  /** Texto tal cual salió del modelo, antes de extraer el JSON. */
  bruto?: string
  /** Bloque de razonamiento del modelo (Qwen3 y similares). */
  razonamiento?: string
  /** Decisiones ya decodificadas (tool + argumentos). */
  decision?: unknown
}

const MAX = 1400

function recorta(s: string | undefined): string | undefined {
  if (!s) return undefined
  // logcat corta el mensaje en cada salto de línea: se muestran como ⏎.
  const plano = s.replace(/\r?\n/g, ' ⏎ ')
  return plano.length > MAX ? `${plano.slice(0, MAX)}… (+${plano.length - MAX} caracteres)` : plano
}

export function trazar(cerebro: CerebroTraza, datos: DatosTraza = {}): void {
  const cabecera = `[Bavi/IA] ${cerebro}${datos.ms != null ? ` · ${datos.ms} ms` : ''}${
    datos.nota ? ` · ${datos.nota}` : ''
  }`
  console.log(cabecera)
  if (datos.frase) console.log(`[Bavi/IA] frase: ${datos.frase}`)
  if (datos.prompt) console.log(`[Bavi/IA] prompt: ${recorta(datos.prompt)}`)
  if (datos.bruto) console.log(`[Bavi/IA] salida cruda: ${recorta(datos.bruto)}`)
  if (datos.razonamiento) console.log(`[Bavi/IA] razonamiento: ${recorta(datos.razonamiento)}`)
  if (datos.decision !== undefined) {
    console.log(`[Bavi/IA] decision: ${recorta(JSON.stringify(datos.decision))}`)
  }
}
