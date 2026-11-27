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
import { asegurarCerebro, completarConRazonamiento, completarJson } from './cerebro'
import { systemPrompt } from './prompt'
import { trazar } from './traza'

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

    const prompt = mensajes[0].content
    const t0 = Date.now()
    const captura: { salida?: { bruto: string; razonamiento: string; tokens: number; ms: number } } = {}
    const bruto = await completarJson(mensajes, {
      temperature: 0.6,
      nPredict: 100,
      noThink: true,
      onSalida: (r) => {
        captura.salida = r
      },
    })
    const decs = decodificarDecisiones(bruto ?? '')
    if (decs.length === 0) {
      trazar('ia-local', {
        frase: t,
        ms: Date.now() - t0,
        prompt,
        bruto: captura.salida?.bruto,
        razonamiento: captura.salida?.razonamiento,
        nota: 'sin JSON usable → reglas',
      })
      return null
    }
    const res = await decidirAcciones(decs, catalogoReal())
    trazar('ia-local', {
      frase: t,
      ms: Date.now() - t0,
      prompt,
      bruto: captura.salida?.bruto,
      razonamiento: captura.salida?.razonamiento,
      decision: decs,
      nota: res ? `tool=${decs.map((d) => d.tool).join(',')}` : 'el adaptador no resolvió → reglas',
    })
    return res
  } catch (e) {
    console.warn('[jarvis-ia] fallback a reglas:', e)
    return null
  }
}

/**
 * Diagnóstico: fuerza al modelo local a razonar en voz alta (sin /no_think)
 * y devuelve todo lo que escribió. Se expone como __bakedvis.pensar().
 */
export async function pensarLocal(texto: string): Promise<string> {
  const t = texto.trim()
  if (!t) return 'Dime una frase para que el modelo piense.'
  const prompt = await systemPrompt()
  const r = await completarConRazonamiento([
    { role: 'system', content: prompt },
    { role: 'user', content: t },
  ])
  if (!r) return 'El modelo local no está disponible (sin descargar, ocupado o no soportado).'
  trazar('ia-local', {
    frase: t,
    ms: r.ms,
    prompt,
    bruto: r.bruto,
    razonamiento: r.razonamiento,
    nota: `pensando · ${r.tokens} tokens`,
  })
  return (r.razonamiento.trim() || r.bruto.trim() || '(sin salida)')
}
