/**
 * Pruebas del stock de seguridad (puras, sin Dexie ni teléfono).
 * Se ejecutan con `npm test` junto a la suite de la IA.
 */
import { analizarLinea, capacidadMaxima, demandaMaxima, minimoSeguridad, objetivoSeguridad } from './stock-seguridad'

export interface FalloStock {
  nombre: string
  detalle: string
}

export function correrPruebasStock(): FalloStock[] {
  const fallos: FalloStock[] = []
  const comprobar = (nombre: string, obtenido: unknown, esperado: unknown) => {
    if (JSON.stringify(obtenido) !== JSON.stringify(esperado)) {
      fallos.push({ nombre, detalle: `esperado ${JSON.stringify(esperado)} · obtenido ${JSON.stringify(obtenido)}` })
    }
  }
  // Con factor finde 1.5: prom 3 → máx 4.5 → mínimo 4.5×2−3×1 = 6.
  // (Con el máx 5 observado del ejemplo daría 7; el setup no pregunta el
  // máximo para no tecnificar, lo estima con el factor.)
  comprobar('demanda máxima del ejemplo', demandaMaxima(3), 4.5)
  comprobar('mínimo del ejemplo (harina)', minimoSeguridad(3), 6)
  comprobar('objetivo = mínimo + semana promedio', objetivoSeguridad(3, 6), 27)
  comprobar('cero da cero', [demandaMaxima(0), minimoSeguridad(0), objetivoSeguridad(0, 0)], [0, 0, 0])
  comprobar('negativos se tratan como cero', [demandaMaxima(-2), minimoSeguridad(-2)], [0, 0])
  const comprobarQue = (nombre: string, cond: boolean, detalle = '') => {
    if (!cond) fallos.push({ nombre, detalle: detalle || 'condición falsa' })
  }
  // Ejemplo del spec §2 (60 empanadas): arroz 3/3 ok, queso 2.4/1.8 falta 0.6
  comprobar('línea suficiente', analizarLinea(3, 3), { necesario: 3, disponible: 3, suficiente: true, faltante: 0 })
  const queso = analizarLinea(2.4, 1.8)
  comprobarQue('línea insuficiente', !queso.suficiente && Math.abs(queso.faltante - 0.6) < 1e-9, JSON.stringify(queso))
  comprobar('capacidad máxima del ejemplo (45)', capacidadMaxima([3 / 60, 2.4 / 60], [3, 1.8]), 45)
  comprobar('capacidad sin consumo → null', capacidadMaxima([], []), null)
  comprobar('capacidad ignora ceros', capacidadMaxima([0, 0.5], [99, 10]), 20)
  return fallos
}
