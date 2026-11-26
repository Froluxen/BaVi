/**
 * Validadores puros para la IA intérprete del setup (sin Dexie ni red,
 * así se prueban con `npm test`). La IA solo REFORMULA lo dicho: todo lo
 * que no calce exacto se descarta y el setup repregunta como antes.
 */
import { levenshtein, normalizar } from './numeros'

/** Idéntico a Metodo de db.ts (no se importa para no traer Dexie a Node). */
export type MetodoExtraccion = 'horneado' | 'frito' | 'mixto' | 'otro'

export const UNIDADES_VALIDAS = ['g', 'kg', 'ml', 'L', 'unid', 'garrafa'] as const

export interface Extraccion {
  cantidad: number | null
  unidad: string | null
  nombre: string | null
}

/** Un item validado de una lista dictada. */
export interface ItemExtraido {
  cantidad: number
  unidad: string | null
  nombre: string
}

function validarItem(o: unknown): ItemExtraido | null {
  if (typeof o !== 'object' || o === null) return null
  const r = o as Record<string, unknown>
  if (typeof r['cantidad'] !== 'number' || !Number.isFinite(r['cantidad']) || r['cantidad'] <= 0) return null
  let unidad: string | null = null
  if (typeof r['unidad'] === 'string' && (UNIDADES_VALIDAS as readonly string[]).includes(r['unidad'])) {
    unidad = r['unidad']
  } else if (r['unidad'] !== null && r['unidad'] !== undefined) {
    return null
  }
  if (typeof r['nombre'] !== 'string' || !r['nombre'].trim()) return null
  return { cantidad: r['cantidad'], unidad, nombre: r['nombre'].trim().slice(0, 60) }
}

/**
 * Valida lista dictada: {items:[{cantidad, unidad?, nombre}]}.
 * Devuelve los válidos (puede ser vacía si nada calza).
 */
export function validarLista(obj: unknown): ItemExtraido[] {
  if (typeof obj !== 'object' || obj === null) return []
  const items = (obj as Record<string, unknown>)['items']
  if (!Array.isArray(items)) return []
  const out: ItemExtraido[] = []
  for (const it of items.slice(0, 12)) {
    const v = validarItem(it)
    if (v) out.push(v)
  }
  return out
}

/** Valida el JSON crudo de la IA. null = no usar (re-preguntar). */
export function validarExtraccion(obj: unknown): Extraccion | null {
  if (typeof obj !== 'object' || obj === null) return null
  const o = obj as Record<string, unknown>
  let cantidad: number | null = null
  if (typeof o['cantidad'] === 'number' && Number.isFinite(o['cantidad']) && o['cantidad'] > 0) {
    cantidad = o['cantidad']
  } else if (o['cantidad'] !== null && o['cantidad'] !== undefined) {
    return null
  }
  let unidad: string | null = null
  if (typeof o['unidad'] === 'string' && (UNIDADES_VALIDAS as readonly string[]).includes(o['unidad'])) {
    unidad = o['unidad']
  } else if (o['unidad'] !== null && o['unidad'] !== undefined) {
    return null
  }
  const nombre =
    typeof o['nombre'] === 'string' && o['nombre'].trim() ? o['nombre'].trim().slice(0, 60) : null
  if (cantidad == null && unidad == null && nombre == null) return null
  return { cantidad, unidad, nombre }
}

/** Valida la clasificación de método. null = no usar. */
export function validarMetodo(obj: unknown): MetodoExtraccion | null {
  const m = (obj as Record<string, unknown> | null)?.['metodo']
  return m === 'horneado' || m === 'frito' || m === 'mixto' || m === 'otro' ? m : null
}

/** Extrae el primer {...} y lo parsea. null si no hay JSON válido. */
export function parsearJsonSeguro(s: string): unknown {
  const ini = s.indexOf('{')
  const fin = s.lastIndexOf('}')
  if (ini < 0 || fin <= ini) return null
  try {
    return JSON.parse(s.slice(ini, fin + 1))
  } catch {
    return null
  }
}

/** Intención para listas del setup (agregar/quitar/confirmar/terminar). */
export type AccionLista = 'agregar' | 'quitar' | 'confirmar' | 'terminar'

/** Valida la intención de la IA. null = no usar. */
export function validarAccion(obj: unknown): { accion: AccionLista; nombre: string | null } | null {
  if (typeof obj !== 'object' || obj === null) return null
  const o = obj as Record<string, unknown>
  const a = o['accion']
  if (a !== 'agregar' && a !== 'quitar' && a !== 'confirmar' && a !== 'terminar') return null
  const nombre = typeof o['nombre'] === 'string' && o['nombre'].trim() ? o['nombre'].trim().slice(0, 60) : null
  return { accion: a, nombre }
}

/** Clasificación sí/no/ambiguo de la IA. null = no usar. */
export function validarConfirmacion(obj: unknown): 'si' | 'no' | null {
  const r = (obj as Record<string, unknown> | null)?.['r']
  if (r === 'si' || r === 'sí') return 'si'
  if (r === 'no') return 'no'
  return null
}

/** Valida nombre-vs-comando para el negocio. null = no usar. */
export function validarNombre(obj: unknown): { nombre: string | null; comando: boolean } | null {
  if (typeof obj !== 'object' || obj === null) return null
  const o = obj as Record<string, unknown>
  if (typeof o['comando'] !== 'boolean') return null
  const nombre =
    typeof o['nombre'] === 'string' && o['nombre'].trim() ? o['nombre'].trim().slice(0, 60) : null
  if (!o['comando'] && !nombre) return null
  return { nombre, comando: o['comando'] }
}

const VERBO_QUITAR = /^(quita|saca|elimina|borra|quítale|quitale|sácale|sacale|fuera)\b\s*/
const ARTICULO = /^(el|la|los|las|ese|esa|esos|esas|este|esta|esto|eso)\b\s*/
const ORDINALES = ['primer', 'segund', 'tercer', 'cuart', 'quint', 'sext', 'septim', 'octav', 'noven', 'decim']

/**
 * Resuelve una mención ("quita el 2", "el segundo", "la harina", "arina")
 * contra una lista de nombres. Devuelve el índice o null.
 * Nunca lanza; la lista vacía siempre da null.
 */
export function resolverMencion(norm: string, nombres: string[]): number | null {
  if (nombres.length === 0) return null
  const s = normalizar(norm).replace(VERBO_QUITAR, '').replace(ARTICULO, '').trim()
  if (!s) return null
  if (s === 'ultimo' || s === 'final') return nombres.length - 1
  const dig = s.match(/^(\d+)$/)
  if (dig) {
    const n = Number(dig[1])
    return n >= 1 && n <= nombres.length ? n - 1 : null
  }
  const io = ORDINALES.findIndex((o) => s.startsWith(o))
  if (io >= 0 && io < nombres.length) return io
  const bajo = nombres.map((n) => normalizar(n))
  const exacto = bajo.findIndex((n) => n === s)
  if (exacto >= 0) return exacto
  const parcial = bajo.findIndex((n) => n.includes(s) || s.includes(n))
  if (parcial >= 0) return parcial
  let mejor = -1
  let mejorD = 3
  bajo.forEach((n, i) => {
    const d = levenshtein(s, n)
    if (d < mejorD) {
      mejorD = d
      mejor = i
    }
  })
  return mejor >= 0 ? mejor : null
}
