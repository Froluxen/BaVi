/**
 * Adaptador IA local → contrato ParsedCommand (F2-LLM.2).
 *
 * La IA solo decide QUÉ tool llamar; nada más:
 * - los nombres de producto/insumo se resuelven con el mismo motor que usa
 *   el parser de reglas (inyectado como catálogo, así este módulo es puro
 *   y testeable sin Dexie),
 * - las unidades pasan por normalizarUnidad (nadie escribe "kilos"),
 * - si algo no cuadra devuelve un texto de error en vez de inventar.
 *
 * La ejecución destructiva sigue viva en jarvis.ts (confirmación obligatoria).
 */
import type { ParsedCommand } from '../intent'
import { normalizarUnidad } from '../units'

export const TOOLS = [
  'consultar_stock',
  'registrar_produccion',
  'registrar_entrada',
  'leer_compras',
  'agregar_receta_extra',
  'responder',
  'consultar_receta',
  'consultar_produccion',
  'ajustar_inventario',
  'consultar_producciones',
  'crear_producto',
  'crear_insumo',
  'crear_receta',
  'modificar_receta',
  'agregar_a_compras',
  'borrar_receta',
  'anular_produccion',
] as const

export type Tool = (typeof TOOLS)[number]

/** Salida cruda decodificada del modelo. */
export interface Decision {
  tool: Tool
  producto?: string
  insumo?: string
  cantidad?: number
  unidad?: string
  respuesta: string
}

export type ResultadoIA =
  | { tipo: 'comandos'; comandos: ParsedCommand[] }
  | { tipo: 'texto'; texto: string }

export type Resolucion = { nombre?: string; opciones?: string[] }

/** Catálogo inyectado: resuelve nombres como lo hace el parser de reglas. */
export interface Catalogo {
  producto(nombre: string): Promise<Resolucion>
  insumo(nombre: string): Promise<Resolucion>
}

/**
 * JSON Schema del contrato de salida. En Android NO se fuerza con gramática
 * (el JNI no implementa la conversión), así que documenta lo que el prompt
 * pide y lo que decodificarDecision exige.
 */
export const ESQUEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    tool: { type: 'string', enum: [...TOOLS] },
    producto: { type: 'string' },
    insumo: { type: 'string' },
    cantidad: { type: 'number' },
    unidad: { type: 'string' },
    respuesta: { type: 'string' },
  },
  required: ['tool', 'respuesta'],
} as const

/** Máximo de tools por mensaje (el modelo propone hasta 4). */
export const MAX_COMANDOS = 4

function texto(t: string): ResultadoIA {
  return { tipo: 'texto', texto: t }
}

function cmd(partial: Partial<ParsedCommand> & { intent: ParsedCommand['intent'] }): ParsedCommand {
  return { confidence: 0.85, ...partial }
}

/**
 * JSON.parse con reparación conservadora para modelos chicos (el Qwen3 0.6B
 * escribe comillas simples y cantidad como texto). Solo toca patrones
 * inequívocos; lo demás sigue devolviendo null.
 */
function parsearTolerante(t: string): unknown {
  let s = t
  // Todo con comillas simples y ninguna doble: se convierten enteras.
  if (!s.includes('"')) s = s.replace(/'/g, '"')
  // cantidad como texto ("30", "2,5", "10 kg") → número con lo que empiece.
  // Las palabras ("treinta") no se tocan: se ignoran como antes.
  const m = s.match(/"cantidad"\s*:\s*"(-?\d+(?:[.,]\d+)?)[^"]*"/)
  if (m) s = s.replace(m[0], `"cantidad":${m[1].replace(',', '.')}`)
  try {
    return JSON.parse(s)
  } catch {
    return null
  }
}

/**
 * Acepta JSON crudo del modelo (con o sin fences/explicación alrededor)
 * y devuelve una Decision válida, o null si no es utilizable.
 */
export function decodificarDecision(bruto: string): Decision | null {
  const todas = decodificarDecisiones(bruto)
  return todas.length > 0 ? todas[0] : null
}

/** Un objeto tool crudo → Decision validada, o null. */
function aDecision(o: Record<string, unknown>): Decision | null {
  if (typeof o.tool !== 'string' || !(TOOLS as readonly string[]).includes(o.tool)) return null
  return {
    tool: o.tool as Tool,
    producto: typeof o.producto === 'string' && o.producto.trim() ? o.producto.trim() : undefined,
    insumo: typeof o.insumo === 'string' && o.insumo.trim() ? o.insumo.trim() : undefined,
    cantidad: typeof o.cantidad === 'number' && Number.isFinite(o.cantidad) ? o.cantidad : undefined,
    unidad: typeof o.unidad === 'string' && o.unidad.trim() ? o.unidad.trim() : undefined,
    respuesta: typeof o.respuesta === 'string' ? o.respuesta.trim() : '',
  }
}

/**
 * Acepta un objeto tool único, {"comandos":[...]} o una lista suelta
 * [{...}] (máx MAX_COMANDOS). Devuelve las decisiones válidas en orden.
 */
export function decodificarDecisiones(bruto: string): Decision[] {
  if (!bruto) return []
  const limpio = bruto.replace(/```[a-z]*/gi, '').trim()
  const fin = limpio.lastIndexOf('}')
  if (fin <= 0) return []
  // El modelo a veces antepone eco del template: se ancla en la primera clave
  // útil ("tool" o "comandos") y se recorta desde la llave que la abre.
  const clave = limpio.search(/['"](tool|comandos)['"]\s*:/)
  const ini = clave >= 0 ? limpio.lastIndexOf('{', clave) : limpio.indexOf('{')
  if (ini < 0 || fin <= ini) return []
  const obj: unknown = parsearTolerante(limpio.slice(ini, fin + 1))
  if (typeof obj !== 'object' || obj === null) return []
  if (Array.isArray(obj)) {
    const out: Decision[] = []
    for (const item of obj.slice(0, MAX_COMANDOS)) {
      if (typeof item !== 'object' || item === null) continue
      const d = aDecision(item as Record<string, unknown>)
      if (d) out.push(d)
    }
    return out
  }
  const o = obj as Record<string, unknown>
  const lista = Array.isArray(o['comandos']) ? o['comandos'].slice(0, MAX_COMANDOS) : [o]
  const out: Decision[] = []
  for (const item of lista) {
    if (typeof item !== 'object' || item === null) continue
    const d = aDecision(item as Record<string, unknown>)
    if (d) out.push(d)
  }
  return out
}

/**
 * Salida nativa xLAM {"tool_calls":[{name, arguments}]} → Decision.
 * Los argumentos traen `respuesta` obligatoria (así lo pide el schema).
 * Lista vacía o tool desconocida → null (responde el respaldo de reglas).
 */
export function decodificarLlamadaXLAM(bruto: string): Decision | null {
  if (!bruto) return null
  const limpio = bruto.replace(/```[a-z]*/gi, '').trim()
  const ini = limpio.indexOf('{')
  const fin = limpio.lastIndexOf('}')
  if (ini < 0 || fin <= ini) return null
  const obj: unknown = parsearTolerante(limpio.slice(ini, fin + 1))
  if (typeof obj !== 'object' || obj === null) return null
  const llamadas = (obj as { tool_calls?: unknown }).tool_calls
  if (!Array.isArray(llamadas) || llamadas.length === 0) return null
  const primera = llamadas[0] as Record<string, unknown>
  if (typeof primera !== 'object' || primera === null) return null
  if (typeof primera['name'] !== 'string' || !(TOOLS as readonly string[]).includes(primera['name'])) return null
  const args = (
    typeof primera['arguments'] === 'object' && primera['arguments'] !== null ? primera['arguments'] : {}
  ) as Record<string, unknown>
  const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined)
  // cantidad: número o texto numérico ("30", "2,5"). Las palabras se ignoran.
  let cantidad: number | undefined
  const c = args['cantidad']
  if (typeof c === 'number' && Number.isFinite(c)) {
    cantidad = c
  } else if (typeof c === 'string' && c.trim()) {
    const n = Number(c.trim().replace(',', '.'))
    if (Number.isFinite(n)) cantidad = n
  }
  return {
    tool: primera['name'] as Tool,
    producto: str(args['producto']),
    insumo: str(args['insumo']),
    cantidad,
    unidad: str(args['unidad']),
    respuesta: str(args['respuesta']) ?? '',
  }
}

function unidadOError(d: Decision): { unidad?: string; error?: string } {
  if (!d.unidad) return {}
  const u = normalizarUnidad(d.unidad)
  if (!u) return { error: `Unidad no válida: "${d.unidad}". Usa g, kg, ml, L, unid o garrafa.` }
  return { unidad: u }
}

/** Vuelve a preguntar por entidad cuando hay varias coincidencias. */
function porAclarar(tipo: string, opciones: string[]): ResultadoIA {
  return texto(`Hay varios ${tipo} similares: ${opciones.map((o, i) => `${i + 1}) ${o}`).join(', ')}. ¿Cuál?`)
}

/**
 * Valida la decisión y la convierte en comando(s) ejecutables.
 * Nunca lanza: devuelve texto de error si los datos no son utilizables.
 */
export async function decidirAccion(d: Decision, cat: Catalogo): Promise<ResultadoIA> {
  switch (d.tool) {
    case 'responder':
      return texto(d.respuesta || 'Dime en qué te ayudo.')

    case 'leer_compras':
      return { tipo: 'comandos', comandos: [cmd({ intent: 'leer_compras' })] }

    case 'consultar_stock': {
      if (!d.insumo) return { tipo: 'comandos', comandos: [cmd({ intent: 'consultar_stock' })] }
      const r = await cat.insumo(d.insumo)
      if (r.opciones?.length) return porAclarar('insumos', r.opciones)
      if (!r.nombre) return texto(`No conozco "${d.insumo}". Agrégalo primero en Inventario.`)
      return { tipo: 'comandos', comandos: [cmd({ intent: 'consultar_stock', ingredient: r.nombre })] }
    }

    case 'registrar_produccion': {
      if (!d.producto) return texto('¿Qué producto hiciste? Dime el nombre y cuántas piezas.')
      if (d.cantidad === undefined || d.cantidad <= 0) {
        return texto('¿Cuántas piezas? Indica un número mayor que 0.')
      }
      const r = await cat.producto(d.producto)
      if (r.opciones?.length) return porAclarar('productos', r.opciones)
      if (!r.nombre) return texto(`No conozco "${d.producto}". Agrégalo primero en Recetas.`)
      return {
        tipo: 'comandos',
        comandos: [cmd({ intent: 'registrar_produccion', product: r.nombre, quantity: d.cantidad })],
      }
    }

    case 'registrar_entrada': {
      if (!d.insumo) return texto('¿De qué insumo es la entrada? Dime el nombre y la cantidad.')
      if (d.cantidad === undefined || d.cantidad === 0) {
        return texto('¿Cuánto? Indica una cantidad distinta de 0.')
      }
      const u = unidadOError(d)
      if (u.error) return texto(u.error)
      const r = await cat.insumo(d.insumo)
      if (r.opciones?.length) return porAclarar('insumos', r.opciones)
      if (!r.nombre) return texto(`No conozco "${d.insumo}". Agrégalo primero en Inventario.`)
      return {
        tipo: 'comandos',
        comandos: [
          cmd({ intent: 'registrar_entrada', ingredient: r.nombre, quantity: d.cantidad, unit: u.unidad }),
        ],
      }
    }

    case 'agregar_receta_extra': {
      if (!d.producto) return texto('¿A qué producto le agrego el ingrediente?')
      if (!d.insumo) return texto('¿Qué ingrediente agrego?')
      if (d.cantidad === undefined || d.cantidad <= 0) return texto('¿Cuánto agrego? Indica un número mayor que 0.')
      const u = unidadOError(d)
      if (u.error) return texto(u.error)
      const prod = await cat.producto(d.producto)
      if (prod.opciones?.length) return porAclarar('productos', prod.opciones)
      if (!prod.nombre) return texto(`No conozco "${d.producto}". Agrégalo primero en Recetas.`)
      const ins = await cat.insumo(d.insumo)
      if (ins.opciones?.length) return porAclarar('insumos', ins.opciones)
      if (!ins.nombre) return texto(`No conozco "${d.insumo}". Agrégalo primero en Inventario.`)
      return {
        tipo: 'comandos',
        comandos: [
          cmd({
            intent: 'agregar_receta_extra',
            product: prod.nombre,
            ingredient: ins.nombre,
            quantity: d.cantidad,
            unit: u.unidad,
          }),
        ],
      }
    }

    case 'consultar_receta': {
      if (!d.producto) return texto('¿De qué producto quieres ver la receta?')
      const r = await cat.producto(d.producto)
      if (r.opciones?.length) return porAclarar('productos', r.opciones)
      if (!r.nombre) return texto(`No conozco "${d.producto}". Agrégalo primero en Recetas.`)
      return { tipo: 'comandos', comandos: [cmd({ intent: 'consultar_receta', product: r.nombre })] }
    }

    case 'consultar_produccion': {
      if (!d.producto) return texto('¿De qué producto quieres saber si alcanza?')
      if (d.cantidad === undefined || d.cantidad <= 0) {
        return texto('¿Cuántas piezas? Di por ejemplo "quiero hacer 60 alfajores".')
      }
      const r = await cat.producto(d.producto)
      if (r.opciones?.length) return porAclarar('productos', r.opciones)
      if (!r.nombre) return texto(`No conozco "${d.producto}". Agrégalo primero en Recetas.`)
      return {
        tipo: 'comandos',
        comandos: [cmd({ intent: 'consultar_produccion', product: r.nombre, quantity: d.cantidad })],
      }
    }

    case 'ajustar_inventario': {
      if (!d.insumo) return texto('¿Qué insumo ajusto? Dime el nombre y la cantidad.')
      if (d.cantidad === undefined || d.cantidad < 0) {
        return texto('¿En cuánto lo dejo? Di por ejemplo "deja harina en 5 kilos".')
      }
      const u = unidadOError(d)
      if (u.error) return texto(u.error)
      const r = await cat.insumo(d.insumo)
      if (r.opciones?.length) return porAclarar('insumos', r.opciones)
      if (!r.nombre) return texto(`No conozco "${d.insumo}". Agrégalo primero en Inventario.`)
      return {
        tipo: 'comandos',
        comandos: [cmd({ intent: 'ajustar_inventario', ingredient: r.nombre, quantity: d.cantidad, unit: u.unidad })],
      }
    }

    case 'consultar_producciones': {
      const cuando = d.producto === 'ayer' ? 'ayer' : 'hoy'
      return { tipo: 'comandos', comandos: [cmd({ intent: 'consultar_producciones', product: cuando })] }
    }

    case 'crear_producto': {
      if (!d.producto) return texto('¿Qué producto creo? Dime el nombre.')
      const r = await cat.producto(d.producto)
      if (r.nombre) return texto(`El producto "${r.nombre}" ya existe.`)
      return { tipo: 'comandos', comandos: [cmd({ intent: 'crear_producto', product: d.producto.trim() })] }
    }

    case 'crear_insumo': {
      if (!d.insumo) return texto('¿Qué insumo creo? Dime el nombre y la unidad.')
      if (!d.unidad) return texto('¿En qué unidad lo medimos? Di por ejemplo "crea harina en kilos".')
      const u = unidadOError(d)
      if (u.error) return texto(u.error)
      const r = await cat.insumo(d.insumo)
      if (r.nombre) return texto(`El insumo "${r.nombre}" ya existe.`)
      return {
        tipo: 'comandos',
        comandos: [cmd({ intent: 'crear_insumo', ingredient: d.insumo.trim(), unit: u.unidad })],
      }
    }

    case 'crear_receta': {
      if (!d.producto) return texto('¿Para qué producto es la receta?')
      if (d.cantidad === undefined || d.cantidad <= 0) {
        return texto('¿Para cuántas piezas rinde?')
      }
      const r = await cat.producto(d.producto)
      if (!r.nombre) return texto(`No conozco "${d.producto}". Créalo primero como producto.`)
      return {
        tipo: 'comandos',
        comandos: [cmd({ intent: 'crear_receta', product: r.nombre, quantity: d.cantidad })],
      }
    }

    case 'modificar_receta': {
      if (!d.producto) return texto('¿De qué producto cambio la receta?')
      if (!d.insumo) return texto('¿Qué ingrediente cambio?')
      const prod = await cat.producto(d.producto)
      if (!prod.nombre) return texto(`No conozco "${d.producto}".`)
      const ins = await cat.insumo(d.insumo)
      if (!ins.nombre) return texto(`No conozco "${d.insumo}".`)
      const u = unidadOError(d)
      if (u.error) return texto(u.error)
      return {
        tipo: 'comandos',
        comandos: [
          cmd({ intent: 'modificar_receta', product: prod.nombre, ingredient: ins.nombre, quantity: d.cantidad, unit: u.unidad }),
        ],
      }
    }

    case 'agregar_a_compras': {
      if (!d.insumo) return texto('¿Qué anoto en la lista?')
      const r = await cat.insumo(d.insumo)
      if (r.opciones?.length) return porAclarar('insumos', r.opciones)
      if (!r.nombre) return texto(`No conozco "${d.insumo}". Agrégalo primero en Inventario.`)
      return { tipo: 'comandos', comandos: [cmd({ intent: 'agregar_a_compras', ingredient: r.nombre })] }
    }

    case 'borrar_receta': {
      if (!d.producto) return texto('¿De qué producto borro la receta?')
      const r = await cat.producto(d.producto)
      if (r.opciones?.length) return porAclarar('productos', r.opciones)
      if (!r.nombre) return texto(`No conozco "${d.producto}".`)
      return { tipo: 'comandos', comandos: [cmd({ intent: 'borrar_receta', product: r.nombre })] }
    }

    case 'anular_produccion': {
      if (!d.producto) {
        return { tipo: 'comandos', comandos: [cmd({ intent: 'anular_produccion' })] }
      }
      const r = await cat.producto(d.producto)
      if (r.opciones?.length) return porAclarar('productos', r.opciones)
      if (!r.nombre) return texto(`No conozco "${d.producto}".`)
      return { tipo: 'comandos', comandos: [cmd({ intent: 'anular_produccion', product: r.nombre })] }
    }
  }
  return texto('No entendí qué quieres hacer. Prueba con una frase más corta.')
}

/**
 * Convierte varias decisiones en un resultado: corre decidirAccion por cada
 * una y junta los comandos en orden. Si alguna pide texto (aclaración o
 * error), se devuelve ese texto y se pausa el resto.
 */
export async function decidirAcciones(decs: Decision[], cat: Catalogo): Promise<ResultadoIA> {
  const comandos: ParsedCommand[] = []
  for (const d of decs) {
    const r = await decidirAccion(d, cat)
    if (r.tipo === 'texto') return r
    comandos.push(...r.comandos)
  }
  if (comandos.length === 0) return texto('No entendí qué quieres hacer. Prueba con una frase más corta.')
  return { tipo: 'comandos', comandos }
}
