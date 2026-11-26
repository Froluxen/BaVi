/**
 * Cerebro remoto piloto (Ollama en el PC, SOLO presentación, no definitivo).
 * El teléfono llega al PC por `adb reverse tcp:11434 tcp:11434`, o sea que
 * la app ve Ollama en http://127.0.0.1:11434 (loopback, permitido por el
 * network_security_config). Mismo prompt y mismos decodificadores que la
 * IA local: si MiniCPM devuelve el JSON, entra por el tubo de siempre.
 */
import { db } from '../db'
import { decodificarDecisiones, decidirAcciones, type ResultadoIA } from './adaptador'
import { catalogoReal, type Turno } from './index'
import { systemPrompt } from './prompt'

export const OLLAMA_DEFECTO = {
  url: 'http://127.0.0.1:11434',
  modelo: 'hf.co/openbmb/MiniCPM5-2B-GGUF:Q4_K_M',
} as const

export interface ConfigOllama {
  activo: boolean
  url: string
  modelo: string
}

async function leerClave(clave: string): Promise<string | undefined> {
  try {
    return (await db.config.get(clave))?.value ?? undefined
  } catch {
    return undefined
  }
}

/** Lee el piloto: apagado por defecto; URL y modelo con sus defectos. */
export async function leerOllama(): Promise<ConfigOllama> {
  const modo = (await leerClave('ollama_modo')) ?? 'apagado'
  const url = (await leerClave('ollama_url'))?.trim() || OLLAMA_DEFECTO.url
  const modelo = (await leerClave('ollama_modelo'))?.trim() || OLLAMA_DEFECTO.modelo
  return { activo: modo === 'presentacion', url: url.replace(/\/+$/, ''), modelo }
}

async function conTope<T>(p: Promise<T>, ms: number, alCaducar?: () => void): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const limite = new Promise<null>((res) => {
    timer = setTimeout(() => {
      alCaducar?.()
      res(null)
    }, ms)
  })
  try {
    return await Promise.race([p, limite])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

/** Sondeo rápido al PC (3 s): evita esperas largas si está apagado. */
export async function hayOllama(url: string = OLLAMA_DEFECTO.url): Promise<boolean> {
  try {
    const ctl = new AbortController()
    const t = setTimeout(() => ctl.abort(), 3000)
    try {
      const r = await fetch(`${url}/api/version`, { signal: ctl.signal })
      return r.ok
    } finally {
      clearTimeout(t)
    }
  } catch {
    return false
  }
}

/** Prueba de conexión para Ajustes: versión del servidor y latencia. */
export async function probarOllama(url: string): Promise<{ bien: boolean; detalle: string }> {
  const t0 = Date.now()
  try {
    const r = await fetch(`${url}/api/version`)
    if (!r.ok) return { bien: false, detalle: `Ollama respondió ${r.status}` }
    const j = (await r.json()) as { version?: string }
    return { bien: true, detalle: `Ollama ${j.version ?? '?'} en ${Date.now() - t0} ms` }
  } catch (e) {
    return { bien: false, detalle: e instanceof Error ? e.message : 'Sin conexión al PC' }
  }
}

const HIST_MAX = 6
const TURNO_MAX = 220

/**
 * Pide al Ollama del PC una decisión con el mismo contrato que la IA local.
 * null = piloto apagado, modo reglas, PC inalcanzable o respuesta inútil.
 */
export async function decidirRemoto(texto: string, historial: Turno[] = []): Promise<ResultadoIA | null> {
  const t = texto.trim()
  if (!t) return null
  try {
    const cerebro = (await leerClave('cerebro')) ?? 'ia'
    if (cerebro === 'reglas') return null // modo reglas manda también aquí
    const { activo, url, modelo } = await leerOllama()
    if (!activo) return null
    if (!(await hayOllama(url))) return null

    const mensajes = [
      { role: 'system', content: await systemPrompt() },
      ...historial
        .slice(-HIST_MAX)
        .filter((h) => h.texto.trim())
        .map((h) => ({
          role: h.rol === 'yo' ? 'user' : 'assistant',
          content: h.texto.slice(0, TURNO_MAX),
        })),
      { role: 'user', content: t },
    ]
    const ctl = new AbortController()
    const r = await conTope(
      fetch(`${url}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: modelo,
          messages: mensajes,
          stream: false,
          think: false,
          options: { temperature: 0.3, num_predict: 160 },
        }),
        signal: ctl.signal,
      }),
      60_000,
      () => ctl.abort(),
    )
    if (!r || !r.ok) return null
    const j = (await r.json()) as { message?: { content?: string } }
    const decs = decodificarDecisiones((j.message?.content ?? '').trim())
    if (decs.length === 0) return null
    return await decidirAcciones(decs, catalogoReal())
  } catch (e) {
    console.warn('[jarvis-ollama] fallback:', e)
    return null
  }
}
