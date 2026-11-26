/**
 * Unidades con dimensión (Rev.2026-10-01 §9-10).
 * Toda cantidad interna se guarda en la unidad_base del insumo.
 * Conversiones permitidas solo dentro de la misma dimensión.
 */

import type { UnidadBase } from './db'
import { UNIDAD_SINONIMOS } from './numeros'

export type Dimension = 'mass' | 'volume' | 'count' | 'container'

export const UNIT_DIMENSION: Record<string, Dimension> = {
  g: 'mass',
  kg: 'mass',
  ml: 'volume',
  L: 'volume',
  unid: 'count',
  garrafa: 'container',
}

/** factor para pasar cada unidad a su base (g, ml, unid, garrafa) */
const TO_BASE: Record<string, number> = {
  g: 1,
  kg: 1000,
  ml: 1,
  L: 1000,
  unid: 1,
  garrafa: 1,
}

export class UnitError extends Error {}

export function dimensionOf(unit: string): Dimension {
  const d = UNIT_DIMENSION[unit]
  if (!d) throw new UnitError(`Unidad no válida: "${unit}". Usa g, kg, ml, L, unid o garrafa`)
  return d
}

export function esUnidadValida(unit: string): boolean {
  return unit in UNIT_DIMENSION
}

/**
 * Normaliza escrito libre ("Kilos", "gramos", "l") a unidad canónica.
 * Devuelve null si no es ninguna de las válidas (evita datos corruptos).
 */
export function normalizarUnidad(txt: string): UnidadBase | null {
  const t = txt.trim().toLowerCase()
  if (!t) return null
  const canonica = UNIDAD_SINONIMOS[t] as UnidadBase | undefined
  if (canonica && esUnidadValida(canonica)) return canonica
  return null
}

/**
 * Conversión tolerante para LECTURAS: si la unidad guardada es inválida o
 * incompatible, intenta normalizarla y, si aún así falla, devuelve null
 * (el llamador omite esa fila) en vez de lanzar y tumbar la pantalla.
 */
export function convertTolerante(cantidad: number, from: string, to: string): number | null {
  try {
    return convert(cantidad, from, to)
  } catch {
    const norm = normalizarUnidad(from)
    if (!norm || norm === from) return null
    try {
      return convert(cantidad, norm, to)
    } catch {
      return null
    }
  }
}

/** Convierte cantidad de `from` a `to`. Lanza UnitError si son incompatibles. */
export function convert(cantidad: number, from: string, to: string): number {
  if (from === to) return cantidad
  const dFrom = dimensionOf(from)
  const dTo = dimensionOf(to)
  if (dFrom !== dTo) {
    throw new UnitError(
      `No se puede convertir "${from}" a "${to}": una garrafa no se convierte en kilos ni en litros. Cambia la unidad o usa la unidad base del insumo.`,
    )
  }
  return (cantidad * TO_BASE[from]) / TO_BASE[to]
}

/** Redondeo de compra sugerida por unidad base */
export function redondeoCompra(unidadBase: string): number {
  switch (unidadBase) {
    case 'g':
      return 100
    case 'kg':
    case 'L':
      return 0.5
    case 'ml':
      return 500
    case 'unid':
    case 'garrafa':
      return 1
    default:
      return 1
  }
}

export function redondearHaciaArriba(valor: number, paso: number): number {
  if (paso <= 0) return valor
  return Math.ceil(valor / paso) * paso
}
