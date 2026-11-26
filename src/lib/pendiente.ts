/**
 * Estado de "pendiente" (F2-LLM): confirmación de producción u opción a
 * elegir. Vive fuera de jarvis.ts para que la IA y el parser de reglas
 * compartan la misma memoria sin imports circulares.
 * Mientras haya pendiente, Jarvis usa el camino determinista (reglas):
 * "sí"/"no" no se delegan jamás al modelo.
 */
import type { ParsedCommand } from './intent'
import type { Entidad } from './parser'

export type Pendiente =
  | { tipo: 'produccion'; items: { productoId: number; nombre: string; piezas: number }[] }
  | { tipo: 'anular_produccion'; produccionId: number; nombre: string; piezas: number }
  | { tipo: 'elegir'; opciones: Entidad[]; base: ParsedCommand }

let pendiente: Pendiente | null = null

export function leerPendiente(): Pendiente | null {
  return pendiente
}

export function fijarPendiente(p: Pendiente | null): void {
  pendiente = p
}

export function hayPendiente(): boolean {
  return pendiente !== null
}
