/**
 * Orquestador IA local (F2-LLM.2).
 * Decide con el modelo si está disponible y el usuario lo quiere; ante la
 * menor duda devuelve null y jarvis.ts continúa con el parser de reglas.
 * Nunca lanza: la IA es un cerebro más, no un requisito.
 */
import { db } from '../db'
import { hayPendiente } from '../pendiente'
import { resolverEntidad } from '../parser'
import { decodificarDecisiones, decidirAcciones, type Catalogo, type ResultadoIA } from './adaptador'
import { asegurarCerebro, completarJson } from './cerebro'
import { systemPrompt } from './prompt'

export interface Turno {
  rol: 'yo' | 'bavi'
  texto: string
}

const HIST_MAX = 6
const TURNO_MAX = 220

/** Catálogo real: misma resolución de entidades que el parser de reglas. */
export const catalogoReal = (): Catalogo => ({
  async producto(nombre) {
    const r = await resolverEntidad(nombre, 'producto')
    if (r.entidad) return { nombre: r.entidad.nombre }
    if (r.opciones?.length) return { opciones: r.opciones.map((o) => o.nombre) }
    return {}
  },
  async insumo(nombre) {
    const r = await resolverEntidad(nombre, 'insumo')
    if (r.entidad) return { nombre: r.entidad.nombre }
    if (r.opciones?.length) return { opciones: r.opciones.map((o) => o.nombre) }
    return {}
  },
})

async function estaActivada(): Promise<boolean> {
  const cfg = await db.config.get('cerebro')
  return cfg?.value !== 'reglas' // por defecto: IA si hay modelo
}

/** null = usar el parser de reglas. */
export async function decidirIA(texto: string, historial: Turno[] = []): Promise<ResultadoIA | null> {
  const t = texto.trim()
  if (!t) return null
  if (hayPendiente()) return null // confirmaciones: solo reglas
  try {
    if (!(await estaActivada())) return null
    if (!(await asegurarCerebro())) return null

    const mensajes = [
      { role: 'system' as const, content: await systemPrompt() },
      ...historial
        .slice(-HIST_MAX)
        .filter((h) => h.texto.trim())
        .map((h) => ({
          role: h.rol === 'yo' ? ('user' as const) : ('assistant' as const),
          content: h.texto.slice(0, TURNO_MAX),
        })),
      { role: 'user' as const, content: t },
    ]

    const bruto = await completarJson(mensajes, { temperature: 0.6, nPredict: 100, noThink: true })
    const decs = decodificarDecisiones(bruto ?? '')
    if (decs.length === 0) return null
    return await decidirAcciones(decs, catalogoReal())
  } catch (e) {
    console.warn('[jarvis-ia] fallback a reglas:', e)
    return null
  }
}
