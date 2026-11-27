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
import { trazar } from './traza'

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
  const t0 = Date.now()
  try {
    const cerebro = (await leerClave('cerebro')) ?? 'ia'
    if (cerebro === 'reglas') return null // modo reglas manda también aquí
    const { activo, url, modelo } = await leerOllama()
    if (!activo) return null
    if (!(await hayOllama(url))) {
      trazar('ollama-pc', {
        frase: t,
        ms: Date.now() - t0,
        nota: `PC inalcanzable en ${url} → reglas`,
      })
      return null
    }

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
    if (!r || !r.ok) {
      trazar('ollama-pc', {
        frase: t,
        ms: Date.now() - t0,
        nota: `HTTP ${r?.status ?? 'sin respuesta'} → reglas`,
      })
      return null
    }
    const j = (await r.json()) as { message?: { content?: string; thinking?: string } }
    const bruto = (j.message?.content ?? '').trim()
    const razonamiento = (j.message?.thinking ?? '').trim()
    const decs = decodificarDecisiones(bruto)
    if (decs.length === 0) {
      trazar('ollama-pc', {
        frase: t,
        ms: Date.now() - t0,
        prompt: mensajes[0].content,
        bruto,
        razonamiento,
        nota: 'sin JSON usable → reglas',
      })
      return null
    }
    const res = await decidirAcciones(decs, catalogoReal())
    trazar('ollama-pc', {
      frase: t,
      ms: Date.now() - t0,
      prompt: mensajes[0].content,
      bruto,
      razonamiento,
      decision: decs,
      nota: res ? `tool=${decs.map((d) => d.tool).join(',')}` : 'el adaptador no resolvió → reglas',
    })
    return res
  } catch (e) {
    console.warn('[jarvis-ollama] fallback:', e)
    trazar('ollama-pc', {
      frase: t,
      ms: Date.now() - t0,
      nota: `error: ${e instanceof Error ? e.message : String(e)} → reglas`,
    })
    return null
  }
}

/**
 * Diagnóstico: pide al Ollama del PC que piense en voz alta (think: true) y
 * devuelve su bloque de razonamiento. NO decide ni ejecuta nada: es solo para
 * ver el proceso. En el flujo normal se usa think: false para que el modelo
 * termine el JSON dentro del presupuesto de tokens.
 *
 * Se expone como __bakedvis.pensarPC("...").
 */
export async function pensarRemoto(texto: string): Promise<string> {
  const t = texto.trim()
  if (!t) return 'Dime una frase para que el modelo piense.'
  const { activo, url, modelo } = await leerOllama()
  if (!activo) return 'El piloto Ollama está apagado (Ajustes → Piloto Ollama).'
  if (!(await hayOllama(url))) return 'El PC no responde: revisa el cable y `adb reverse tcp:11434 tcp:11434`.'
  try {
    const prompt = await systemPrompt()
    const ctl = new AbortController()
    const t0 = Date.now()
    const r = await conTope(
      fetch(`${url}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: modelo,
          messages: [
            { role: 'system', content: prompt },
            { role: 'user', content: t },
          ],
          stream: false,
          think: true,
          options: { temperature: 0.6, num_predict: 512 },
        }),
        signal: ctl.signal,
      }),
      120_000,
      () => ctl.abort(),
    )
    if (!r || !r.ok) return `Ollama respondió ${r?.status ?? 'sin respuesta'}.`
    const j = (await r.json()) as { message?: { content?: string; thinking?: string } }
    const razonamiento = (j.message?.thinking ?? '').trim()
    const content = (j.message?.content ?? '').trim()
    trazar('ollama-pc', {
      frase: t,
      ms: Date.now() - t0,
      prompt,
      bruto: content,
      razonamiento,
      nota: 'pensando en voz alta (diagnóstico)',
    })
    return razonamiento || content || '(el modelo no devolvió texto)'
  } catch (e) {
    return `Error pidiendo razonamiento: ${e instanceof Error ? e.message : String(e)}`
  }
}
