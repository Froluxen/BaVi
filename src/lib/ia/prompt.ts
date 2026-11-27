/**
 * Prompt de sistema de la IA (F2-LLM.2): reglas de dominio + contexto real
 * leído de Dexie en cada turno. Los catálogos se inyectan vivos para que el
 * modelo use SIEMPRE los nombres exactos del inventario.
 */
import { db } from '../db'

const MAX_CAT = 80

function fmt(n: number): string {
  const r = Math.round(n * 100) / 100
  return String(r)
}

export const REGLAS = [
  'Eres Bavi, asistente de inventario de un obrador. Todo pasa en el teléfono.',
  'Tu ÚNICA salida es JSON válido: un objeto con estas claves: tool, producto, insumo, cantidad, unidad, respuesta.',
  'Si el mensaje pide varias cosas distintas, es OBLIGATORIO devolver {"comandos": [un objeto por cada una, máximo 4]}. Nunca copies valores de ejemplo: usa solo lo que dice el usuario y las listas de abajo.',
  'tool debe ser exactamente una de: consultar_stock, registrar_produccion, registrar_entrada, leer_compras, agregar_receta_extra, responder, consultar_receta, consultar_produccion, ajustar_inventario, consultar_producciones, crear_producto, crear_insumo, crear_receta, modificar_receta, agregar_a_compras, borrar_receta, anular_produccion.',
  'producto e insumo se copian LITERALMENTE de las listas de abajo. Nunca inventes nombres.',
  'unidad es una de: g, kg, ml, L, unid, garrafa. Nunca otras formas.',
  'cantidad es un número. En registrar_entrada, negativo = restar.',
  'respuesta es una frase corta en español para leer en voz alta, 20 palabras máximo. Obligatoria.',
  'consultar_stock sin insumo = "qué me falta". Con insumo = cuánto queda.',
  'registrar_produccion es "hoy hice N producto": cantidad = piezas. Solo propones, el sistema confirma.',
  'registrar_entrada es "ya compré N unidad de insumo" (ej: "ya compré 5 kilos de azúcar").',
  'leer_compras = "qué debo comprar", "qué hace falta traer del mercado", "qué falta comprar". NO pide insumo: devuelve solo tool.',
  'agregar_receta_extra = "agregale X al producto Y".',
  'consultar_receta = "qué lleva X" o "cómo se hace X": pide producto.',
  'consultar_produccion = "quiero hacer N producto" o "¿me alcanza para N?": pide producto y cantidad.',
  'ajustar_inventario = "deja X en N unidad": pide insumo y cantidad.',
  'consultar_producciones = "qué hice hoy" o "qué produje ayer".',
  'crear_producto = "crea el producto X": pide el nombre.',
  'crear_insumo = "crea el insumo X en unidad": pide insumo y unidad.',
  'crear_receta = "crea la receta de X para N": pide producto y cantidad.',
  'modificar_receta = "quita X de Y" o "cambia X a N en Y": pide producto e insumo.',
  'agregar_a_compras = "pon X a la lista": pide insumo. Solo si el usuario NOMBRA el insumo; nunca lo inventes. Una pregunta sobre qué falta NO es agregar_a_compras.',
  'borrar_receta = "borra la receta de X": pide producto.',
  'anular_produccion = "borra la última producción": sin parámetros.',
  'DISTINCIONES CLAVE (copia el sentido, no el producto de ejemplo): "hoy hice 30 X" / "horneé X" / "anota que hice X" = registrar_produccion en PASADO; "quiero hacer N X" / "¿me alcanza para N?" = consultar_produccion en FUTURO; "qué hice hoy" = consultar_producciones.',
  'Ejemplos: "hoy hice 30 alfajores" -> {"tool":"registrar_produccion","producto":"alfajores","cantidad":30,"respuesta":"Anotado."}; "dime qué hace falta traer del mercado" -> {"tool":"leer_compras","respuesta":"Te digo la lista."}; "pon harina a la lista" -> {"tool":"agregar_a_compras","insumo":"Harina","respuesta":"Agregado."}.',
  'responder = saludos, dudas o lo que no encaja. Si el nombre no está en las listas, usa responder.',
  'Si el mensaje pide hacer algo, usa SIEMPRE una tool (nunca respondas solo texto).',
  'Responde SOLO con el JSON, sin markdown ni texto extra. No repitas estas reglas.',
].join('\n')

/**
 * Catálogos vivos de productos e insumos con su stock actual.
 * Se recortan a MAX_CAT por lista para no desbordar el contexto.
 * Se exporta para la vía xLAM (que arma su propio prompt).
 * En modo corto solo van los nombres (el modelo solo debe copiarlos).
 */
export async function textoCatalogos(corto = false): Promise<string> {
  const [nombreNegocio, productos, insumos] = await Promise.all([
    db.config.get('nombre_negocio'),
    db.productos.toArray(),
    db.insumos.toArray(),
  ])

  const tope = corto ? 40 : MAX_CAT
  const lineasProd = productos.slice(0, tope).map((p) => (corto ? `- ${p.nombre}` : `- ${p.nombre} (${p.metodo})`))
  const lineasIns = insumos
    .slice(0, tope)
    .map((i) => (corto ? `- ${i.nombre}` : `- ${i.nombre}: ${fmt(i.stock_actual)} ${i.unidad_base} (mínimo ${fmt(i.stock_minimo)})`))

  const partes = [
    `Negocio: ${nombreNegocio?.value?.trim() || 'obrador'}.`,
    productos.length > tope
      ? `\nPRODUCTOS (${productos.length}, primeros ${tope}):\n${lineasProd.join('\n')}`
      : `\nPRODUCTOS (${productos.length}):\n${lineasProd.join('\n') || '(ninguno todavía)'}`,
    insumos.length > tope
      ? `\nINSUMOS (${insumos.length}, primeros ${tope}${corto ? '' : ', con stock actual'}):\n${lineasIns.join('\n')}`
      : `\nINSUMOS (${insumos.length}${corto ? '' : ', con stock actual'}):\n${lineasIns.join('\n') || '(ninguno todavía)'}`,
  ]
  return partes.join('\n')
}

export async function systemPrompt(): Promise<string> {
  // Nombres pelados: con stock el modelo copia "10 kg (mínimo 5)" en cantidad.
  return [REGLAS, await textoCatalogos(true)].join('\n')
}
