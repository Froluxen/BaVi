/**
 * Núcleo de dominio BAKEDVIS (Reporte §6, §24).
 * REGLA INVIOLABLE: ningún cambio de stock sin movimiento.
 * Tanto los botones de la UI como Jarvis (vía ParsedCommand) usan
 * estas funciones. Nada escribe `insumos.stock_actual` fuera de aquí.
 */
import { db, type Insumo, type TipoMovimiento } from './db'
import { capacidadMaxima as topeCapacidad } from './stock-seguridad'
import { convert, convertTolerante, redondearHaciaArriba, redondeoCompra } from './units'

const FALLBACK_PROD_DIARIA = 20 // visible en UI como ≈ estimado

/**
 * Lectura de una conversión: si la fila tiene una unidad inválida o
 * incompatible se omite (avisando por consola) en vez de lanzar.
 * Nunca debe caerse una pantalla por datos viejos.
 */
function convertirLectura(cantidad: number, desde: string, hasta: string, contexto: string): number | null {
  const v = convertTolerante(cantidad, desde, hasta)
  if (v === null) console.warn(`[bakedvis] unidad inválida ignorada (${contexto}): "${desde}" → "${hasta}"`)
  return v
}

export interface Consumo {
  insumo_id: number
  insumo_nombre: string
  cantidad_base: number // en unidad_base del insumo, siempre >= 0
  unidad_base: string
}

export interface CompraSugerida {
  insumo_id: number
  insumo_nombre: string
  unidad_base: string
  stock_actual: number
  consumo_diario: number
  minimo_efectivo: number
  objetivo: number
  a_comprar: number // redondeada hacia arriba, en unidad_base
  prioridad: 'critica' | 'alta' | 'media'
  estimado: boolean // true si depende de prod/rendimiento estimado
}

export type NivelStock = 'ok' | 'media' | 'alta' | 'critica'

const nowIso = () => new Date().toISOString()

/** Aplica un movimiento y actualiza el stock en una transacción. */
async function aplicarMovimiento(
  insumoId: number,
  tipo: TipoMovimiento,
  cantidadBase: number, // + suma, − resta, en unidad_base
  referenciaId: number | null = null,
): Promise<void> {
  await db.transaction('rw', db.insumos, db.movimientos, async () => {
    const insumo = await db.insumos.get(insumoId)
    if (!insumo) throw new Error(`Insumo inexistente: ${insumoId}`)
    await db.movimientos.add({
      fecha_hora: nowIso(),
      insumo_id: insumoId,
      tipo,
      cantidad: cantidadBase,
      referencia_id: referenciaId,
    })
    await db.insumos.update(insumoId, {
      stock_actual: insumo.stock_actual + cantidadBase,
    })
  })
}

/** Entrada de compra / ajuste. Convierte la unidad dada a la base. */
export async function registrarEntrada(
  insumoId: number,
  cantidad: number,
  unidad: string,
  tipo: TipoMovimiento = 'entrada',
  referenciaId: number | null = null,
): Promise<void> {
  const insumo = await db.insumos.get(insumoId)
  if (!insumo) throw new Error(`Insumo inexistente: ${insumoId}`)
  const enBase = convert(cantidad, unidad, insumo.unidad_base)
  await aplicarMovimiento(insumoId, tipo, enBase, referenciaId)
}

/** Ajuste manual de stock ("deja harina en 5 kilos"). */
export async function ajustarStock(insumoId: number, cantidad: number, unidad: string): Promise<void> {
  const insumo = await db.insumos.get(insumoId)
  if (!insumo) throw new Error(`Insumo inexistente: ${insumoId}`)
  const enBase = convert(cantidad, unidad, insumo.unidad_base)
  const delta = enBase - insumo.stock_actual
  if (delta !== 0) await aplicarMovimiento(insumoId, 'ajuste', delta)
}

/** Stock inicial del onboarding (genera movimiento ajuste_inicial). */
export async function fijarStockInicial(
  insumoId: number,
  cantidad: number,
  unidad: string,
): Promise<void> {
  const insumo = await db.insumos.get(insumoId)
  if (!insumo) throw new Error(`Insumo inexistente: ${insumoId}`)
  const enBase = convert(cantidad, unidad, insumo.unidad_base)
  const delta = enBase - insumo.stock_actual
  if (delta !== 0) await aplicarMovimiento(insumoId, 'ajuste_inicial', delta)
}

/** Consumo (en base) de cada insumo para producir `piezas` de un producto. */
export async function calcularConsumo(
  productoId: number,
  piezas: number,
): Promise<Consumo[]> {
  const receta = await db.recetas.where('producto_id').equals(productoId).first()
  if (!receta) throw new Error('El producto aún no tiene receta')
  if (receta.rinde_piezas <= 0) throw new Error('La receta tiene rendimiento inválido')
  const detalles = await db.receta_detalle.where('receta_id').equals(receta.id!).toArray()
  const out: Consumo[] = []
  for (const d of detalles) {
    const insumo = await db.insumos.get(d.insumo_id)
    if (!insumo) continue
    const cantBase = convertirLectura(d.cantidad, d.unidad, insumo.unidad_base, `receta detalle ${d.id}`)
    if (cantBase === null) continue
    const consumo = d.modo === 'por_unidad' ? cantBase * piezas : cantBase * (piezas / receta.rinde_piezas)
    out.push({
      insumo_id: insumo.id!,
      insumo_nombre: insumo.nombre,
      cantidad_base: consumo,
      unidad_base: insumo.unidad_base,
    })
  }
  return out
}

export interface ViabilidadInsumo {
  insumo_id: number
  insumo_nombre: string
  unidad_base: string
  necesario: number
  disponible: number
  suficiente: boolean
  faltante: number
}

export interface Viabilidad {
  items: ViabilidadInsumo[]
  /** true si alcanza para todas las piezas pedidas. */
  viable: boolean
  /** piezas máximas posibles con el stock actual (null si no hay receta útil). */
  capacidadMaxima: number | null
}

/**
 * Motor de decisiones (§2 del spec): cruza receta + inventario.
 * Por insumo: necesario vs disponible, faltante y capacidad máxima.
 */
export async function viabilidadProduccion(productoId: number, piezas: number): Promise<Viabilidad> {
  const porPieza = await calcularConsumo(productoId, 1)
  const items: ViabilidadInsumo[] = []
  const consumos: number[] = []
  const stocks: number[] = []
  for (const c of porPieza) {
    const insumo = await db.insumos.get(c.insumo_id)
    if (!insumo) continue
    const necesario = c.cantidad_base * piezas
    const disponible = insumo.stock_actual
    items.push({
      insumo_id: insumo.id!,
      insumo_nombre: insumo.nombre,
      unidad_base: insumo.unidad_base,
      necesario,
      disponible,
      suficiente: disponible >= necesario,
      faltante: Math.max(0, necesario - disponible),
    })
    consumos.push(c.cantidad_base)
    stocks.push(disponible)
  }
  return {
    items,
    viable: items.length > 0 && items.every((i) => i.suficiente),
    capacidadMaxima: topeCapacidad(consumos, stocks),
  }
}

/**
 * Registra una producción: crea la producción y descuenta cada insumo
 * con movimientos tipo `produccion` (referencia_id = producción).
 * Permite stock negativo (la UI lo muestra como "Faltante").
 */
export async function registrarProduccion(
  productoId: number,
  piezas: number,
): Promise<{ produccion_id: number; consumos: Consumo[] }> {
  if (piezas <= 0) throw new Error('La cantidad debe ser mayor a 0')
  const consumos = await calcularConsumo(productoId, piezas)
  const produccionId = await db.transaction(
    'rw',
    db.producciones,
    db.insumos,
    db.movimientos,
    async () => {
      const id = (await db.producciones.add({
        fecha_hora: nowIso(),
        producto_id: productoId,
        cantidad: piezas,
      })) as number
      for (const c of consumos) {
        const insumo = (await db.insumos.get(c.insumo_id)) as Insumo
        await db.movimientos.add({
          fecha_hora: nowIso(),
          insumo_id: c.insumo_id,
          tipo: 'produccion',
          cantidad: -c.cantidad_base,
          referencia_id: id,
        })
        await db.insumos.update(c.insumo_id, {
          stock_actual: insumo.stock_actual - c.cantidad_base,
        })
      }
      return id
    },
  )
  return { produccion_id: produccionId, consumos }
}

/**
 * Anula una producción: revierte el stock con movimientos inversos tipo
 * `correccion` y borra la fila de producción. Los movimientos quedan como
 * trazabilidad (nunca se borra historial).
 */
export async function anularProduccion(produccionId: number): Promise<{ nombre: string; piezas: number }> {
  const prod = await db.producciones.get(produccionId)
  if (!prod) throw new Error('Producción inexistente')
  const producto = await db.productos.get(prod.producto_id)
  await corregirProduccion(produccionId, 0)
  await db.producciones.delete(produccionId)
  return { nombre: producto?.nombre ?? 'producto', piezas: prod.cantidad }
}

/**
 * Corrige una producción ya registrada mediante movimientos inversos
 * tipo `correccion` (nunca edita movimientos históricos).
 */
export async function corregirProduccion(
  produccionId: number,
  nuevaCantidad: number,
): Promise<Consumo[]> {
  if (nuevaCantidad < 0) throw new Error('La cantidad no puede ser negativa')
  const prod = await db.producciones.get(produccionId)
  if (!prod) throw new Error(`Producción inexistente: ${produccionId}`)
  const diffPiezas = nuevaCantidad - prod.cantidad // + más producción, − devolución
  if (diffPiezas === 0) return []
  const consumosDiff = await calcularConsumo(prod.producto_id, Math.abs(diffPiezas))
  const signo = diffPiezas > 0 ? -1 : 1 // más piezas = descuenta; menos = devuelve
  await db.transaction('rw', db.producciones, db.insumos, db.movimientos, async () => {
    for (const c of consumosDiff) {
      const insumo = (await db.insumos.get(c.insumo_id)) as Insumo
      const mov = signo * c.cantidad_base
      await db.movimientos.add({
        fecha_hora: nowIso(),
        insumo_id: c.insumo_id,
        tipo: 'correccion',
        cantidad: mov,
        referencia_id: produccionId,
      })
      await db.insumos.update(c.insumo_id, { stock_actual: insumo.stock_actual + mov })
    }
    await db.producciones.update(produccionId, { cantidad: nuevaCantidad })
  })
  return consumosDiff.map((c) => ({ ...c, cantidad_base: signo * c.cantidad_base }))
}

/** Consumo diario de un insumo sumando todos los productos que lo usan. */
export async function consumoDiario(
  insumoId: number,
): Promise<{ consumo: number; estimado: boolean }> {
  const detalles = await db.receta_detalle.where('insumo_id').equals(insumoId).toArray()
  let total = 0
  let estimado = false
  for (const d of detalles) {
    const receta = await db.recetas.get(d.receta_id)
    if (!receta) continue
    const producto = await db.productos.get(receta.producto_id)
    if (!producto) continue
    const insumo = await db.insumos.get(insumoId)
    if (!insumo) continue
    const cantBase = convertirLectura(d.cantidad, d.unidad, insumo.unidad_base, `consumo detalle ${d.id}`)
    if (cantBase === null) continue
    const porUnidad =
      d.modo === 'por_unidad' ? cantBase : cantBase / Math.max(receta.rinde_piezas, 1)
    const prodDiaria = producto.prod_diaria_est ?? FALLBACK_PROD_DIARIA
    if (producto.prod_diaria_est == null || receta.es_estimada) estimado = true
    total += porUnidad * prodDiaria
  }
  return { consumo: total, estimado }
}

/** Nivel de alerta derivado (se calcula, no se almacena). */
export function nivelDeStock(stock: number, minimo: number): NivelStock {
  if (stock <= 0) return 'critica'
  if (minimo > 0 && stock <= minimo * 0.5) return 'alta'
  if (minimo > 0 && stock <= minimo) return 'media'
  return 'ok'
}

/** Días que dura el stock al ritmo actual (Infinity si no hay consumo). */
export function diasRestantes(stock: number, consumoDiarioVal: number): number {
  if (consumoDiarioVal <= 0) return Number.POSITIVE_INFINITY
  return stock / consumoDiarioVal
}

/** Lista de compras automática (Reporte §13 + §20-21). */
export async function calcularCompras(): Promise<CompraSugerida[]> {
  const insumos = await db.insumos.toArray()
  const out: CompraSugerida[] = []
  for (const ins of insumos) {
    const { consumo, estimado } = await consumoDiario(ins.id!)
    const minimoEfectivo = ins.stock_minimo > 0 ? ins.stock_minimo : consumo * 3
    const estimadoMin = ins.stock_minimo <= 0 || estimado
    if (consumo <= 0 && ins.stock_actual > minimoEfectivo) continue
    const objetivo =
      consumo > 0 ? consumo * ins.dias_compra_frecuencia * 1.2 : ins.stock_objetivo
    if (ins.stock_actual > minimoEfectivo) continue
    const raw = objetivo - ins.stock_actual
    if (raw <= 0) continue
    out.push({
      insumo_id: ins.id!,
      insumo_nombre: ins.nombre,
      unidad_base: ins.unidad_base,
      stock_actual: ins.stock_actual,
      consumo_diario: consumo,
      minimo_efectivo: minimoEfectivo,
      objetivo,
      a_comprar: redondearHaciaArriba(raw, redondeoCompra(ins.unidad_base)),
      prioridad:
        ins.stock_actual <= 0 ? 'critica' : nivelDeStock(ins.stock_actual, minimoEfectivo) === 'alta' ? 'alta' : 'media',
      estimado: estimadoMin,
    })
  }
  return out.sort((a, b) => {
    const orden = { critica: 0, alta: 1, media: 2 }
    return orden[a.prioridad] - orden[b.prioridad]
  })
}
