/**
 * Stock de seguridad para panaderías (setup con IA).
 * Mínimo = DemandaMáxima × TiempoMáximo − DemandaPromedio × TiempoPromedio.
 * Los tiempos son datos fijos de panadería y NO se preguntan: reposición
 * normal 1 día, máxima 2 días, finde 1.5× el promedio. La demanda promedio
 * sale de las recetas (ver consumoDiario en core.ts).
 */
export const T_PROMEDIO_DIAS = 1
export const T_MAXIMO_DIAS = 2
export const FACTOR_FIN_SEMANA = 1.5
export const DIAS_COMPRA = 7

/** Demanda máxima diaria estimada (picos de fin de semana). */
export function demandaMaxima(dPromedio: number): number {
  return Math.max(0, dPromedio) * FACTOR_FIN_SEMANA
}

/** Stock mínimo de seguridad (siempre >= 0, sin redondear). */
export function minimoSeguridad(dPromedio: number): number {
  const d = Math.max(0, dPromedio)
  return Math.max(0, demandaMaxima(d) * T_MAXIMO_DIAS - d * T_PROMEDIO_DIAS)
}

/** Objetivo: cubrir el peor caso más una semana promedio. */
export function objetivoSeguridad(dPromedio: number, minimo: number): number {
  return Math.max(0, minimo + Math.max(0, dPromedio) * DIAS_COMPRA)
}

/** Una línea del análisis de viabilidad (todo en unidad base). */
export interface LineaViabilidad {
  necesario: number
  disponible: number
  suficiente: boolean
  faltante: number
}

/** Compara lo necesario contra lo disponible (nunca negativo). */
export function analizarLinea(necesario: number, disponible: number): LineaViabilidad {
  const n = Math.max(0, necesario)
  const d = Math.max(0, disponible)
  return { necesario: n, disponible: d, suficiente: d >= n, faltante: Math.max(0, n - d) }
}

/**
 * Capacidad máxima en piezas: el mínimo de floor(stock / consumoPorPieza).
 * null si ningún insumo se consume (receta vacía).
 * El épsilon evita que 44.9999 por redondeo binario recorte una pieza real.
 */
export function capacidadMaxima(porPieza: number[], stocks: number[]): number | null {
  let cap: number | null = null
  for (let i = 0; i < porPieza.length; i++) {
    const p = Math.max(0, porPieza[i] ?? 0)
    if (p <= 0) continue
    const c = Math.floor(Math.max(0, stocks[i] ?? 0) / p + 1e-9)
    cap = cap == null ? c : Math.min(cap, c)
  }
  return cap
}
