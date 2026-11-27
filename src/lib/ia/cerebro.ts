/**
 * Motor de inferencia local (F2-LLM.1): llama.cpp dentro del APK.
 * - Carga perezosa con avance de progreso (mmap, ~1-3 s en gama media).
 * - Si la librería no existe (web / emulador x86) queda "no-soportado"
 *   y la app sigue con el parser de reglas: nunca se rompe nada.
 */
import { initLlama, type LlamaCppOAICompatibleMessage, type LlamaContext } from 'llama-cpp-capacitor'
import { useSyncExternalStore } from 'react'
import { esSoportado, hayModelo, revisarModelo, rutaModelo } from './modelo'

export type FaseMotor = 'inactivo' | 'cargando' | 'listo' | 'error' | 'no-soportado' | 'sin-modelo'

export interface EstadoMotor {
  fase: FaseMotor
  progreso: number
  mensaje: string
}

let estado: EstadoMotor = { fase: 'inactivo', progreso: 0, mensaje: '' }
const oyentes = new Set<() => void>()

function set(p: Partial<EstadoMotor>): void {
  estado = { ...estado, ...p }
  oyentes.forEach((o) => o())
}

function suscribir(o: () => void): () => void {
  oyentes.add(o)
  return () => oyentes.delete(o)
}

export function leerEstadoMotor(): EstadoMotor {
  return estado
}

export function useEstadoMotor(): EstadoMotor {
  return useSyncExternalStore(suscribir, leerEstadoMotor)
}

let ctx: LlamaContext | null = null
let cargando: Promise<LlamaContext | null> | null = null

function pareceFalloDeSoporte(e: unknown): boolean {
  const m = e instanceof Error ? e.message : String(e)
  return /lib|abi|link|unsatisfied|cannot load|dlopen|not found/i.test(m)
}

/** Carga el modelo si hace falta (idempotente). Devuelve null si no hay IA. */
export async function asegurarCerebro(): Promise<LlamaContext | null> {
  if (ctx) return ctx
  if (cargando) return cargando
  cargando = cargar().finally(() => {
    cargando = null
  })
  return cargando
}

async function cargar(): Promise<LlamaContext | null> {
  try {
    if (!esSoportado()) {
      set({ fase: 'no-soportado', progreso: 0, mensaje: 'Este dispositivo no corre el modelo' })
      return null
    }
    if (!(await hayModelo())) {
      await revisarModelo()
      set({ fase: 'sin-modelo', progreso: 0, mensaje: 'Modelo sin descargar' })
      return null
    }
    set({ fase: 'cargando', progreso: 0, mensaje: '' })
    const ruta = await rutaModelo()
    const hilos = Math.max(2, Math.min(6, navigator.hardwareConcurrency ?? 6))
    ctx = await initLlama(
      {
        model: ruta,
        n_ctx: 1536,
        n_batch: 256,
        n_threads: hilos,
        use_mmap: true,
        use_mlock: false,
      },
      (p) => set({ progreso: Math.max(0, Math.min(100, Math.round(p))) }),
    )
    // Calentamiento: la primera inferencia en frío es muy lenta. Se paga aquí
    // (una vez por carga) para que el primer mensaje real responda rápido.
    try {
      await ctx.completion({ messages: [{ role: 'user', content: 'hola' }], n_predict: 2, temperature: 0.5 })
    } catch {
      /* opcional: si falla, la primera inferencia real será la lenta */
    }
    set({ fase: 'listo', progreso: 100, mensaje: '' })
    return ctx
  } catch (e) {
    console.warn('[jarvis-ia] no se pudo cargar el modelo:', e)
    ctx = null
    set({
      fase: pareceFalloDeSoporte(e) ? 'no-soportado' : 'error',
      progreso: 0,
      mensaje: e instanceof Error ? e.message : 'Error cargando el modelo',
    })
    return null
  }
}

/** Descarga de memoria del modelo (al soltar la app o borrar el archivo). */
export async function liberarCerebro(): Promise<void> {
  if (!ctx) return
  ctx = null
  set({ fase: 'inactivo', progreso: 0, mensaje: '' })
}

async function conTimeout<T>(p: Promise<T>, ms: number, alCaducar?: () => void): Promise<T | null> {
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

/** true mientras hay una inferencia en curso: nunca se solapan en un contexto. */
let enCurso = false

export interface OpcionesCompletar {
  temperature?: number
  nPredict?: number
  /** Agrega /no_think al último turno (solo Qwen3). Por defecto: sí. */
  noThink?: boolean
  /** Plantilla de chat a medida (xLAM: sin el preámbulo de rechazo). */
  chatTemplate?: string
  /** Diagnóstico: recibe la salida cruda antes de recortarla al JSON. */
  onSalida?: (r: { bruto: string; razonamiento: string; tokens: number; ms: number }) => void
}

/**
 * Pide al modelo un JSON ajustado al esquema de tools.
 * Devuelve null ante cualquier fallo/caducidad: quien llama cae a las reglas.
 */
export async function completarJson(
  mensajes: LlamaCppOAICompatibleMessage[],
  opts: OpcionesCompletar = {},
): Promise<string | null> {
  const c = await asegurarCerebro()
  if (!c) return null
  if (enCurso) return null // solapar generaciones corrompe el contexto (antes crasheaba)
  const { temperature = 0.6, nPredict = 100, noThink = true, chatTemplate, onSalida } = opts
  const t0 = Date.now()
  enCurso = true
  try {
    // Qwen3 piensa por defecto (bloques de razonamiento): /no_think en el
    // último turno lo desactiva y ahorra tokens y latencia.
    const ultima = mensajes[mensajes.length - 1]
    const entrada =
      noThink && ultima && ultima.role === 'user' && !String(ultima.content).includes('/no_think')
        ? [...mensajes.slice(0, -1), { ...ultima, content: `${ultima.content}\n/no_think` }]
        : mensajes
    const trabajo = c.completion({
      messages: entrada,
      chat_template: chatTemplate,
      n_predict: nPredict,
      temperature,
      top_p: 0.9,
      // Sin response_format: en Android el wrapper llama a
      // convertJsonSchemaToGrammarNative(), que no existe en el .so compilado y
      // lanzaba UnsatisfiedLinkError (FATAL EXCEPTION que mataba la app).
      // El JSON lo garantizan el prompt estricto + decodificarDecision tolerante.
    })
    const r = await conTimeout(trabajo, 90_000, () => {
      c.stopCompletion().catch(() => undefined)
    })
    if (!r) return null
    const bruto = r.content || r.text || ''
    onSalida?.({
      bruto,
      razonamiento: r.reasoning_content || '',
      tokens: r.tokens_predicted,
      ms: Date.now() - t0,
    })
    return normalizarSalida(bruto)
  } finally {
    enCurso = false
  }
}

/**
 * Diagnóstico: deja el razonamiento ACTIVADO y devuelve la salida completa
 * (sin recortar al JSON), para ver "cómo piensa" el modelo. Es más lento que
 * completarJson, así que no se usa en el flujo normal.
 */
export async function completarConRazonamiento(
  mensajes: LlamaCppOAICompatibleMessage[],
  opts: { nPredict?: number; temperature?: number } = {},
): Promise<{ bruto: string; razonamiento: string; tokens: number; ms: number } | null> {
  const c = await asegurarCerebro()
  if (!c) return null
  if (enCurso) return null
  const { nPredict = 512, temperature = 0.6 } = opts
  enCurso = true
  const t0 = Date.now()
  try {
    const r = await conTimeout(
      c.completion({ messages: mensajes, n_predict: nPredict, temperature, top_p: 0.9 }),
      120_000,
      () => c.stopCompletion().catch(() => undefined),
    )
    if (!r) return null
    return {
      bruto: r.text || r.content || '',
      razonamiento: r.reasoning_content || '',
      tokens: r.tokens_predicted,
      ms: Date.now() - t0,
    }
  } finally {
    enCurso = false
  }
}

/**
 * Recorta la salida desde el primer '{'. Si el modelo razonó en voz alta, ese
 * bloque va ANTES del JSON, así que al cortar desaparece solo (decodificarDecision
 * se encarga del resto).
 */
function normalizarSalida(bruto: string): string | null {
  const s = bruto.trim()
  const i = s.indexOf('{')
  if (i < 0) return null
  return s.slice(i)
}
