import Dexie, { type Table } from 'dexie'

export type Metodo = 'horneado' | 'frito' | 'mixto' | 'otro'
export type UnidadBase = 'g' | 'kg' | 'ml' | 'L' | 'unid' | 'garrafa'
export type TipoDetalle = 'ingrediente' | 'consumible'
export type ModoDescuento = 'por_unidad' | 'por_lote'
export type TipoMovimiento =
  | 'entrada'
  | 'salida'
  | 'produccion'
  | 'ajuste_inicial'
  | 'ajuste'
  | 'correccion'

export interface Producto {
  id?: number
  nombre: string
  metodo: Metodo
  prod_diaria_est: number | null
}

export interface Receta {
  id?: number
  producto_id: number
  rinde_piezas: number
  es_estimada: boolean
}

export interface RecetaDetalle {
  id?: number
  receta_id: number
  insumo_id: number
  /** cantidad en la unidad indicada (lote si modo=por_lote, por pieza si por_unidad) */
  cantidad: number
  unidad: string
  tipo: TipoDetalle
  modo: ModoDescuento
}

export interface Insumo {
  id?: number
  nombre: string
  unidad_base: UnidadBase
  stock_actual: number // en unidad_base; puede ser negativo (UI muestra "Faltante")
  stock_minimo: number
  stock_objetivo: number
  dias_compra_frecuencia: number
  es_aprox: boolean
}

export interface Produccion {
  id?: number
  fecha_hora: string // ISO
  producto_id: number
  cantidad: number
}

export interface Movimiento {
  id?: number
  fecha_hora: string // ISO
  insumo_id: number
  tipo: TipoMovimiento
  cantidad: number // + suma, − resta, en unidad_base del insumo
  referencia_id: number | null // producciones.id u origen relacionado
}

export interface Alias {
  id?: number
  entidad_tipo: 'producto' | 'insumo'
  entidad_id: number
  texto: string // normalizado
}

class BakedvisDB extends Dexie {
  productos!: Table<Producto, number>
  recetas!: Table<Receta, number>
  receta_detalle!: Table<RecetaDetalle, number>
  insumos!: Table<Insumo, number>
  producciones!: Table<Produccion, number>
  movimientos!: Table<Movimiento, number>
  config!: Table<{ key: string; value: string }, string>
  aliases!: Table<Alias, number>

  constructor() {
    super('bakedvis')
    this.version(1).stores({
      productos: '++id, nombre',
      recetas: '++id, producto_id',
      receta_detalle: '++id, receta_id, insumo_id',
      insumos: '++id, nombre',
      producciones: '++id, fecha, producto_id',
      movimientos: '++id, fecha, insumo_id',
      config: 'key',
    })
    // Rev.2026-10-01: frecuencia a insumos, cantidad/unidad renombrados,
    // fecha_hora + referencia_id, tabla aliases (F2)
    this.version(2)
      .stores({
        productos: '++id, nombre',
        recetas: '++id, producto_id',
        receta_detalle: '++id, receta_id, insumo_id',
        insumos: '++id, nombre',
        producciones: '++id, fecha_hora, producto_id',
        movimientos: '++id, fecha_hora, insumo_id',
        config: 'key',
        aliases: '++id, entidad_tipo, entidad_id, texto',
      })
      .upgrade(async (tx) => {
        // Migra producciones/movimientos v1 (fecha) a fecha_hora
        await tx
          .table('producciones')
          .toCollection()
          .modify((p: Record<string, unknown>) => {
            if (typeof p.fecha === 'string' && !p.fecha_hora) {
              p.fecha_hora = new Date(p.fecha as string).toISOString()
              delete p.fecha
            }
          })
        await tx
          .table('movimientos')
          .toCollection()
          .modify((m: Record<string, unknown>) => {
            if (typeof m.fecha === 'string' && !m.fecha_hora) {
              m.fecha_hora = new Date(m.fecha as string).toISOString()
              delete m.fecha
            }
            if (m.referencia_id === undefined) m.referencia_id = null
          })
        // dias_compra_frecuencia por defecto en insumos existentes
        await tx
          .table('insumos')
          .toCollection()
          .modify((i: Record<string, unknown>) => {
            if (i.dias_compra_frecuencia === undefined) i.dias_compra_frecuencia = 7
          })
        // productos v1 con dias_compra_frecuencia: se descarta el campo
        await tx
          .table('productos')
          .toCollection()
          .modify((p: Record<string, unknown>) => {
            delete p.dias_compra_frecuencia
          })
        // receta_detalle v1 cantidad_lote/unidad_lote -> cantidad/unidad
        await tx
          .table('receta_detalle')
          .toCollection()
          .modify((d: Record<string, unknown>) => {
            if (d.cantidad === undefined && d.cantidad_lote !== undefined) {
              d.cantidad = d.cantidad_lote
              delete d.cantidad_lote
            }
            if (d.unidad === undefined && d.unidad_lote !== undefined) {
              d.unidad = d.unidad_lote
              delete d.unidad_lote
            }
          })
      })
  }
}

export const db = new BakedvisDB()

/** cantidad por unidad derivada del lote y su rendimiento */
export function cantidadPorUnidad(cantidadLote: number, rindePiezas: number): number {
  if (!rindePiezas || rindePiezas <= 0) return 0
  return cantidadLote / rindePiezas
}
