/**
 * Suite de pruebas de la IA local (F2-LLM.2) — sin dispositivo ni Dexie.
 * Valida el adaptador JSON → ParsedCommand y la normalización de unidades,
 * que es donde una alucinación del modelo podría meter la pata.
 * Ejecutar: npm test
 */
import { normalizar } from '../numeros'
import { convertTolerante, normalizarUnidad } from '../units'
import {
  decodificarDecision,
  decodificarDecisiones,
  decodificarLlamadaXLAM,
  decidirAccion,
  decidirAcciones,
  type Catalogo,
  type Decision,
  type ResultadoIA,
} from './adaptador'

interface Fallo {
  nombre: string
  detalle: string
}

const fallos: Fallo[] = []

/** JSON.stringify con claves ordenadas: el orden de propiedades no importa. */
function ordenar(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(ordenar)
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>
    const out: Record<string, unknown> = {}
    for (const k of Object.keys(o).sort()) {
      if (o[k] !== undefined) out[k] = ordenar(o[k])
    }
    return out
  }
  return v
}

function esIgual(a: unknown, b: unknown): boolean {
  return JSON.stringify(ordenar(a)) === JSON.stringify(ordenar(b))
}

function comprobar(nombre: string, obtenido: unknown, esperado: unknown): void {
  if (!esIgual(obtenido, esperado)) {
    fallos.push({ nombre, detalle: `esperado ${JSON.stringify(esperado)} · obtenido ${JSON.stringify(obtenido)}` })
  }
}

function comprobarQue(nombre: string, condicion: boolean, detalle = ''): void {
  if (!condicion) fallos.push({ nombre, detalle: detalle || 'condición falsa' })
}

/** Catálogo falso: mismo contrato que el real, pero en memoria. */
function catalogoFalso(productos: string[], insumos: string[]): Catalogo {
  const resolver = (lista: string[]) => async (nombre: string) => {
    const n = normalizar(nombre)
    const exactos = lista.filter((x) => normalizar(x) === n)
    if (exactos.length === 1) return { nombre: exactos[0] }
    if (exactos.length > 1) return { opciones: exactos }
    const parciales = lista.filter((x) => normalizar(x).includes(n) || n.includes(normalizar(x)))
    if (parciales.length === 1) return { nombre: parciales[0] }
    if (parciales.length > 1) return { opciones: parciales }
    return {}
  }
  return { producto: resolver(productos), insumo: resolver(insumos) }
}

const CAT = catalogoFalso(
  ['Alfajor', 'Empanada de carne', 'Empanada de pollo'],
  ['Harina', 'Harina de trigo', 'Azúcar', 'Aceite'],
)

async function accion(d: Decision): Promise<ResultadoIA> {
  return decidirAccion(d, CAT)
}

const dec = (p: Partial<Decision> & { tool: Decision['tool'] }): Decision => ({
  respuesta: 'ok',
  ...p,
})

// ---------------------------------------------------------------- decodificar

function pruebasDecodificar(): void {
  comprobar(
    'JSON limpio',
    decodificarDecision('{"tool":"leer_compras","respuesta":"ok"}')?.tool,
    'leer_compras',
  )
  comprobar(
    'JSON con fences markdown',
    decodificarDecision('```json\n{"tool":"leer_compras","respuesta":"ok"}\n```')?.tool,
    'leer_compras',
  )
  comprobar(
    'JSON con texto alrededor',
    decodificarDecision('Claro, aquí va: {"tool":"consultar_stock","insumo":"Harina","respuesta":"ok"} espero que sirva')
      ?.insumo,
    'Harina',
  )
  comprobar('JSON roto → null', decodificarDecision('{"tool":"leer_compras",'), null)
  comprobar('Texto sin JSON → null', decodificarDecision('no entiendo'), null)
  comprobar('Entrada vacía → null', decodificarDecision(''), null)
  comprobar('Tool desconocida → null', decodificarDecision('{"tool":"borrar_todo","respuesta":"x"}'), null)
  comprobar(
    'Campos no string se ignoran',
    decodificarDecision('{"tool":"registrar_produccion","producto":123,"cantidad":"treinta","respuesta":"ok"}'),
    { tool: 'registrar_produccion', producto: undefined, insumo: undefined, cantidad: undefined, unidad: undefined, respuesta: 'ok' },
  )
  comprobar(
    'Comillas simples del modelo chico se reparan',
    decodificarDecision("{'tool':'registrar_produccion','producto':'alfajores','cantidad':'30','unidad':'pieces','respuesta':'ok'}"),
    { tool: 'registrar_produccion', producto: 'alfajores', insumo: undefined, cantidad: 30, unidad: 'pieces', respuesta: 'ok' },
  )
  comprobar(
    'Cantidad como texto con comillas dobles se repara',
    decodificarDecision('{"tool":"registrar_entrada","insumo":"Harina","cantidad":"2,5","unidad":"kg","respuesta":"ok"}')?.cantidad,
    2.5,
  )
  comprobar(
    'Cantidad con unidad pegada se repara con lo inicial',
    decodificarDecision('{"tool":"registrar_entrada","insumo":"Harina","cantidad":"10 kg","unidad":"kg","respuesta":"ok"}')?.cantidad,
    10,
  )
  comprobar('Mezcla de comillas no se toca → null', decodificarDecision(`{"tool":'leer_compras',"respuesta":"ok"}`), null)
  comprobar(
    'Eco del template antes del JSON se ignora',
    decodificarDecision(
      '{"\\"}{\\"type\\":\\"llama-chat\\",\\"prompt\\":\\"{}\\"}"}\n\n' +
        "{'tool':'registrar_produccion','producto':'alfajores','cantidad':'30','unidad':'pieces','respuesta':'ok'}",
    ),
    { tool: 'registrar_produccion', producto: 'alfajores', insumo: undefined, cantidad: 30, unidad: 'pieces', respuesta: 'ok' },
  )
  comprobar(
    'xLAM: llamada válida',
    decodificarLlamadaXLAM('{"tool_calls": [{"name": "registrar_produccion", "arguments": {"producto": "Alfajor", "cantidad": 30, "respuesta": "ok"}}]}'),
    { tool: 'registrar_produccion', producto: 'Alfajor', insumo: undefined, cantidad: 30, unidad: undefined, respuesta: 'ok' },
  )
  comprobar('xLAM: lista vacía → null', decodificarLlamadaXLAM('{"tool_calls": []}'), null)
  comprobar(
    'xLAM: cantidad como texto se repara',
    decodificarLlamadaXLAM('{"tool_calls": [{"name": "registrar_entrada", "arguments": {"insumo": "Harina", "cantidad": "2,5", "unidad": "kg", "respuesta": "ok"}}]}')?.cantidad,
    2.5,
  )
  comprobar('xLAM: tool desconocida → null', decodificarLlamadaXLAM('{"tool_calls": [{"name": "borrar_todo", "arguments": {}}]}'), null)
  comprobar('xLAM: sin JSON → null', decodificarLlamadaXLAM('no entendí'), null)
  comprobar(
    'multi: lista de 2 válida en orden',
    decodificarDecisiones('{"comandos": [{"tool":"registrar_entrada","insumo":"Harina","cantidad":5,"unidad":"kg","respuesta":"ok"},{"tool":"leer_compras","respuesta":"ok"}]}').map((d) => d.tool),
    ['registrar_entrada', 'leer_compras'],
  )
  comprobar(
    'multi: tope 4 aunque vengan 5',
    decodificarDecisiones(`{"comandos": [${Array.from({ length: 5 }, () => '{"tool":"leer_compras","respuesta":"ok"}').join(',')}]}`).length,
    4,
  )
  comprobar(
    'multi: filtra desconocidas y sigue',
    decodificarDecisiones('{"comandos": [{"tool":"borrar_todo","respuesta":"x"},{"tool":"leer_compras","respuesta":"ok"}]}').map((d) => d.tool),
    ['leer_compras'],
  )
  comprobar('multi: lista vacía → []', decodificarDecisiones('{"comandos": []}'), [])
  comprobar('multi: sin JSON → []', decodificarDecisiones('hola'), [])
  comprobar(
    'multi: objeto único sigue andando',
    decodificarDecisiones('{"tool":"leer_compras","respuesta":"ok"}').map((d) => d.tool),
    ['leer_compras'],
  )
  comprobar(
    'multi: lista suelta sin envelope',
    decodificarDecisiones('[{"tool":"consultar_stock","insumo":"Harina","respuesta":"ok"}]').map((d) => d.tool),
    ['consultar_stock'],
  )
  comprobar(
    'nueva tool consultar_receta',
    decodificarDecision('{"tool":"consultar_receta","producto":"Alfajor","respuesta":"ok"}'),
    { tool: 'consultar_receta', producto: 'Alfajor', insumo: undefined, cantidad: undefined, unidad: undefined, respuesta: 'ok' },
  )
  comprobar(
    'nueva tool consultar_produccion',
    decodificarDecision('{"tool":"consultar_produccion","producto":"Alfajor","cantidad":60,"respuesta":"ok"}')?.cantidad,
    60,
  )
  comprobar(
    'nueva tool ajustar_inventario',
    decodificarDecision('{"tool":"ajustar_inventario","insumo":"Harina","cantidad":5,"unidad":"kg","respuesta":"ok"}')?.tool,
    'ajustar_inventario',
  )
  comprobar(
    'nueva tool consultar_producciones',
    decodificarDecision('{"tool":"consultar_producciones","respuesta":"ok"}')?.tool,
    'consultar_producciones',
  )
  comprobar(
    'nueva tool crear_producto',
    decodificarDecision('{"tool":"crear_producto","producto":"Pan","respuesta":"ok"}')?.producto,
    'Pan',
  )
  comprobar(
    'nueva tool modificar_receta sin cantidad (quitar)',
    decodificarDecision('{"tool":"modificar_receta","producto":"Alfajor","insumo":"Azúcar","respuesta":"ok"}'),
    { tool: 'modificar_receta', producto: 'Alfajor', insumo: 'Azúcar', cantidad: undefined, unidad: undefined, respuesta: 'ok' },
  )
  comprobar(
    'nueva tool borrar_receta',
    decodificarDecision('{"tool":"borrar_receta","producto":"Alfajor","respuesta":"ok"}')?.tool,
    'borrar_receta',
  )
  comprobar(
    'nueva tool anular_produccion',
    decodificarDecision('{"tool":"anular_produccion","respuesta":"ok"}')?.tool,
    'anular_produccion',
  )
}

async function accionesVarias(decisiones: Decision[]): Promise<ResultadoIA> {
  return decidirAcciones(decisiones, CAT)
}

// ------------------------------------------------------------------ acciones

async function pruebasAcciones(): Promise<void> {
  // consultar_stock
  comprobar(
    'consultar_stock con insumo',
    await accion(dec({ tool: 'consultar_stock', insumo: 'harina' })),
    { tipo: 'comandos', comandos: [{ intent: 'consultar_stock', ingredient: 'Harina', confidence: 0.85 }] },
  )
  comprobar('consultar_stock general', await accion(dec({ tool: 'consultar_stock' })), {
    tipo: 'comandos',
    comandos: [{ intent: 'consultar_stock', confidence: 0.85 }],
  })
  const desconocido = await accion(dec({ tool: 'consultar_stock', insumo: 'levadura' }))
  comprobarQue(
    'consultar_stock de insumo inexistente no inventa',
    desconocido.tipo === 'texto' && desconocido.texto.includes('No conozco'),
    JSON.stringify(desconocido),
  )
  const ambiguo = await accion(dec({ tool: 'consultar_stock', insumo: 'harina de' }))
  comprobarQue(
    'consultar_stock ambiguo aclara con opciones',
    ambiguo.tipo === 'texto' && ambiguo.texto.includes('1)') && ambiguo.texto.includes('¿Cuál?'),
    JSON.stringify(ambiguo),
  )

  // registrar_produccion
  comprobar(
    'registrar_produccion válida',
    await accion(dec({ tool: 'registrar_produccion', producto: 'alfajor', cantidad: 30 })),
    { tipo: 'comandos', comandos: [{ intent: 'registrar_produccion', product: 'Alfajor', quantity: 30, confidence: 0.85 }] },
  )
  const sinCantidad = await accion(dec({ tool: 'registrar_produccion', producto: 'Alfajor' }))
  comprobarQue(
    'registrar_produccion sin cantidad pide el número',
    sinCantidad.tipo === 'texto' && sinCantidad.texto.includes('mayor que 0'),
    JSON.stringify(sinCantidad),
  )
  const sinProducto = await accion(dec({ tool: 'registrar_produccion', cantidad: 10 }))
  comprobarQue(
    'registrar_produccion sin producto pregunta',
    sinProducto.tipo === 'texto' && sinProducto.texto.includes('producto'),
    JSON.stringify(sinProducto),
  )
  const productoAjeno = await accion(dec({ tool: 'registrar_produccion', producto: 'torta de zanahoria', cantidad: 5 }))
  comprobarQue(
    'registrar_produccion de producto inexistente no inventa',
    productoAjeno.tipo === 'texto' && productoAjeno.texto.includes('No conozco'),
    JSON.stringify(productoAjeno),
  )

  // registrar_entrada (unidades: aquí es donde el modelo suele alucinar)
  comprobar(
    'registrar_entrada con unidad escrita rara se canoniza',
    await accion(dec({ tool: 'registrar_entrada', insumo: 'harina', cantidad: 2.5, unidad: 'kilos' })),
    { tipo: 'comandos', comandos: [{ intent: 'registrar_entrada', ingredient: 'Harina', quantity: 2.5, unit: 'kg', confidence: 0.85 }] },
  )
  comprobar(
    'registrar_entrada sin unidad usa la base',
    await accion(dec({ tool: 'registrar_entrada', insumo: 'aceite', cantidad: -1, unidad: 'L' })),
    { tipo: 'comandos', comandos: [{ intent: 'registrar_entrada', ingredient: 'Aceite', quantity: -1, unit: 'L', confidence: 0.85 }] },
  )
  const unidadMala = await accion(dec({ tool: 'registrar_entrada', insumo: 'harina', cantidad: 2, unidad: 'cucharadas' }))
  comprobarQue(
    'registrar_entrada con unidad inválida se niega',
    unidadMala.tipo === 'texto' && unidadMala.texto.includes('Unidad no válida'),
    JSON.stringify(unidadMala),
  )
  const cantCero = await accion(dec({ tool: 'registrar_entrada', insumo: 'harina', cantidad: 0 }))
  comprobarQue(
    'registrar_entrada con cantidad 0 se niega',
    cantCero.tipo === 'texto' && cantCero.texto.includes('distinta de 0'),
    JSON.stringify(cantCero),
  )

  // leer_compras
  comprobar('leer_compras', await accion(dec({ tool: 'leer_compras' })), {
    tipo: 'comandos',
    comandos: [{ intent: 'leer_compras', confidence: 0.85 }],
  })

  // agregar_receta_extra
  comprobar(
    'agregar_receta_extra completa',
    await accion(dec({ tool: 'agregar_receta_extra', producto: 'alfajor', insumo: 'azucar', cantidad: 50, unidad: 'gramos' })),
    {
      tipo: 'comandos',
      comandos: [{ intent: 'agregar_receta_extra', product: 'Alfajor', ingredient: 'Azúcar', quantity: 50, unit: 'g', confidence: 0.85 }],
    },
  )
  const sinInsumo = await accion(dec({ tool: 'agregar_receta_extra', producto: 'Alfajor', cantidad: 50 }))
  comprobarQue(
    'agregar_receta_extra sin insumo pregunta',
    sinInsumo.tipo === 'texto' && sinInsumo.texto.includes('ingrediente'),
    JSON.stringify(sinInsumo),
  )

  // responder
  comprobar('responder devuelve el texto del modelo', await accion(dec({ tool: 'responder', respuesta: 'Hola, ¿en qué te ayudo?' })), {
    tipo: 'texto',
    texto: 'Hola, ¿en qué te ayudo?',
  })
  comprobar('responder sin texto no devuelve vacío', await accion(dec({ tool: 'responder', respuesta: '' })), {
    tipo: 'texto',
    texto: 'Dime en qué te ayudo.',
  })

  // nuevas tools del spec
  comprobar(
    'consultar_receta resuelve producto',
    await accion(dec({ tool: 'consultar_receta', producto: 'alfajor' })),
    { tipo: 'comandos', comandos: [{ intent: 'consultar_receta', product: 'Alfajor', confidence: 0.85 }] },
  )
  comprobar(
    'consultar_produccion resuelve producto y cantidad',
    await accion(dec({ tool: 'consultar_produccion', producto: 'alfajor', cantidad: 60 })),
    { tipo: 'comandos', comandos: [{ intent: 'consultar_produccion', product: 'Alfajor', quantity: 60, confidence: 0.85 }] },
  )
  comprobar(
    'ajustar_inventario resuelve insumo y unidad',
    await accion(dec({ tool: 'ajustar_inventario', insumo: 'harina', cantidad: 5, unidad: 'kilos' })),
    { tipo: 'comandos', comandos: [{ intent: 'ajustar_inventario', ingredient: 'Harina', quantity: 5, unit: 'kg', confidence: 0.85 }] },
  )
  comprobar(
    'consultar_producciones no pide nada',
    await accion(dec({ tool: 'consultar_producciones' })),
    { tipo: 'comandos', comandos: [{ intent: 'consultar_producciones', product: 'hoy', confidence: 0.85 }] },
  )
  comprobar(
    'crear_producto envuelve nombre crudo',
    await accion(dec({ tool: 'crear_producto', producto: 'Pan' })),
    { tipo: 'comandos', comandos: [{ intent: 'crear_producto', product: 'Pan', confidence: 0.85 }] },
  )
  comprobar(
    'modificar_receta sin cantidad es quitar',
    await accion(dec({ tool: 'modificar_receta', producto: 'Alfajor', insumo: 'Azúcar' })),
    { tipo: 'comandos', comandos: [{ intent: 'modificar_receta', product: 'Alfajor', ingredient: 'Azúcar', quantity: undefined, unit: undefined, confidence: 0.85 }] },
  )
  comprobar(
    'borrar_receta resuelve producto',
    await accion(dec({ tool: 'borrar_receta', producto: 'alfajor' })),
    { tipo: 'comandos', comandos: [{ intent: 'borrar_receta', product: 'Alfajor', confidence: 0.85 }] },
  )
  comprobar(
    'anular_produccion sin parámetros',
    await accion(dec({ tool: 'anular_produccion' })),
    { tipo: 'comandos', comandos: [{ intent: 'anular_produccion', confidence: 0.85 }] },
  )

  // varias decisiones juntas
  comprobar(
    'decidirAcciones junta comandos en orden',
    await accionesVarias([
      dec({ tool: 'registrar_entrada', insumo: 'Harina', cantidad: 5, unidad: 'kg' }),
      dec({ tool: 'leer_compras' }),
    ]),
    {
      tipo: 'comandos',
      comandos: [
        { intent: 'registrar_entrada', ingredient: 'Harina', quantity: 5, unit: 'kg', confidence: 0.85 },
        { intent: 'leer_compras', confidence: 0.85 },
      ],
    },
  )
  const conTexto = await accionesVarias([
    dec({ tool: 'registrar_entrada', insumo: 'Harina', cantidad: 5, unidad: 'kg' }),
    dec({ tool: 'consultar_stock', insumo: 'levadura' }),
  ])
  comprobarQue(
    'decidirAcciones pausa en el primer texto',
    conTexto.tipo === 'texto' && conTexto.texto.includes('No conozco'),
    JSON.stringify(conTexto),
  )
  comprobar('decidirAcciones vacía → texto', await accionesVarias([]), {
    tipo: 'texto',
    texto: 'No entendí qué quieres hacer. Prueba con una frase más corta.',
  })
}

// -------------------------------------------------------------- unidades

function pruebasUnidades(): void {
  comprobar('normalizarUnidad kilos', normalizarUnidad('Kilos'), 'kg')
  comprobar('normalizarUnidad gramos', normalizarUnidad('gramos'), 'g')
  comprobar('normalizarUnidad litros', normalizarUnidad('litros'), 'L')
  comprobar('normalizarUnidad l minúscula', normalizarUnidad('l'), 'L')
  comprobar('normalizarUnidad garrafas', normalizarUnidad('garrafas'), 'garrafa')
  comprobar('normalizarUnidad unidades', normalizarUnidad('unidades'), 'unid')
  comprobar('normalizarUnidad pieces (lo escribe la IA)', normalizarUnidad('pieces'), 'unid')
  comprobar('normalizarUnidad inválida', normalizarUnidad('cucharadas'), null)
  comprobar('normalizarUnidad vacía', normalizarUnidad('   '), null)

  comprobar('convertTolerante kg→g', convertTolerante(2, 'kg', 'g'), 2000)
  comprobar('convertTolerante L→ml', convertTolerante(1.5, 'L', 'ml'), 1500)
  comprobar('convertTolerante unidad corrupta no lanza', convertTolerante(2, 'gramos', 'g'), 2)
  comprobar('convertTolerante incompatibles → null', convertTolerante(1, 'garrafa', 'kg'), null)
  comprobar('convertTolerante desconocida → null', convertTolerante(1, 'cucharadas', 'g'), null)
}

// ------------------------------------------------------ caso real completo

async function pruebasEndToEnd(): Promise<void> {
  // "hoy hice 30 alfajores" → el modelo debería emitir esto
  const bruto = '{"tool":"registrar_produccion","producto":"Alfajor","cantidad":30,"respuesta":"Anoto 30 alfajores."}'
  const d = decodificarDecision(bruto)
  comprobarQue('e2e: se decodifica', d !== null)
  if (d) {
    comprobar('e2e: comando de producción', await accion(d), {
      tipo: 'comandos',
      comandos: [{ intent: 'registrar_produccion', product: 'Alfajor', quantity: 30, confidence: 0.85 }],
    })
  }

  // "ya compré 2 kilos y medio de harina" → entrada 2.5 kg
  const bruto2 = '{"tool":"registrar_entrada","insumo":"Harina","cantidad":2.5,"unidad":"kilos","respuesta":"Listo."}'
  const d2 = decodificarDecision(bruto2)
  comprobarQue('e2e: se decodifica la entrada', d2 !== null)
  if (d2) {
    comprobar('e2e: comando de entrada en kg', await accion(d2), {
      tipo: 'comandos',
      comandos: [{ intent: 'registrar_entrada', ingredient: 'Harina', quantity: 2.5, unit: 'kg', confidence: 0.85 }],
    })
  }
}

/** Ejecuta toda la suite. Devuelve los fallos (vacío = todo bien). */
export async function correrPruebas(): Promise<Fallo[]> {
  fallos.length = 0
  pruebasDecodificar()
  await pruebasAcciones()
  pruebasUnidades()
  await pruebasEndToEnd()
  return [...fallos]
}
