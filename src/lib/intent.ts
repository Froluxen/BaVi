/**
 * Contrato parser → dominio (Reporte §16).
 * La voz/texto produce un ParsedCommand; el core ejecuta la acción.
 * Jarvis nunca toca Dexie directamente.
 */

export type Intent =
  | 'consultar_stock'
  | 'registrar_produccion'
  | 'registrar_entrada'
  | 'leer_compras'
  | 'agregar_receta_extra'
  | 'ayuda'
  | 'presentacion'
  | 'confirmacion'
  | 'consultar_receta'
  | 'consultar_produccion'
  | 'ajustar_inventario'
  | 'consultar_producciones'
  | 'crear_producto'
  | 'crear_insumo'
  | 'crear_receta'
  | 'modificar_receta'
  | 'agregar_a_compras'
  | 'borrar_receta'
  | 'anular_produccion'

export interface ParsedCommand {
  intent: Intent
  product?: string
  ingredient?: string
  quantity?: number
  unit?: string
  confidence: number // 0..1
}
