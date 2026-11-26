/**
 * Setup con IA: alta guiada por conversación (modo de Jarvis).
 * El estado vive en config `setup_estado` (sobrevive cierres). Parseo con
 * reglas (números, unidades, sí/no): ningún modelo requerido.
 * Fases: ollama → negocio → productos → por producto
 * (rinde → diaria → insumos → metodo → receta_conf) → stock → fin.
 */
import { consumoDiario, fijarStockInicial } from './core'
import { db, type Metodo } from './db'
import { parsearJsonSeguro, resolverMencion, validarAccion, validarConfirmacion, validarExtraccion, validarLista, validarMetodo, type AccionLista, type Extraccion } from './extraccion'
import { asegurarCerebro, completarJson } from './ia/cerebro'
import { hayOllama, OLLAMA_DEFECTO } from './ia/remoto'
import { SKILL_CANTIDAD, SKILL_LISTA, SKILL_METODO, SKILL_NOMBRE, SKILL_SI_NO, SKILL_UNIDAD } from './ia/skills-setup'
import { leerCantidad, normalizar, UNIDAD_SINONIMOS } from './numeros'
import { resolverEntidad } from './parser'
import { minimoSeguridad, objetivoSeguridad } from './stock-seguridad'
import { normalizarUnidad, redondearHaciaArriba, redondeoCompra } from './units'

export type FaseSetup =
  | 'inactivo'
  | 'negocio'
  | 'negocio_conf'
  | 'productos'
  | 'productos_conf'
  | 'rinde'
  | 'diaria'
  | 'insumos'
  | 'metodo'
  | 'receta_conf'
  | 'stock'

export interface BorradorProducto {
  id?: number
  nombre: string
}

export interface EstadoSetup {
  fase: FaseSetup
  /** Qué IA interpreta (local, pc o reglas). 'local' por defecto. */
  ia?: 'local' | 'pc' | 'reglas'
  negocio?: string
  productos?: BorradorProducto[]
  idx?: number
  rinde?: number
  diaria?: number | null
  recetaId?: number
  insumoPend?: { nombre: string; cantidad?: number } | null
  stockIds?: number[]
  stockIdx?: number
  /** Ya se repreguntó el método una vez (a la segunda va 'otro'). */
  metodoRetry?: boolean
}

const CLAVE = 'setup_estado'
const ATRAS: Partial<Record<FaseSetup, FaseSetup>> = {
  negocio_conf: 'negocio',
  productos: 'negocio',
  productos_conf: 'productos',
  rinde: 'productos_conf',
  diaria: 'rinde',
  insumos: 'diaria',
  metodo: 'insumos',
  receta_conf: 'metodo',
}

const FASES: FaseSetup[] = [
  'inactivo',
  'negocio',
  'negocio_conf',
  'productos',
  'productos_conf',
  'rinde',
  'diaria',
  'insumos',
  'metodo',
  'receta_conf',
  'stock',
]

export async function leerSetup(): Promise<EstadoSetup> {
  try {
    const r = await db.config.get(CLAVE)
    if (!r) return { fase: 'inactivo' }
    const parsed = (JSON.parse(r.value) as Partial<EstadoSetup>) ?? {}
    // Migración: la fase 'ollama' se eliminó (el piloto es solo botón en
    // Ajustes). Un setup atascado ahí continúa en negocio.
    if ((parsed.fase as string) === 'ollama') return { fase: 'negocio' }
    const e: EstadoSetup = { fase: 'inactivo', ...parsed }
    if (!FASES.includes(e.fase)) return { fase: 'inactivo' }
    return e
  } catch {
    return { fase: 'inactivo' }
  }
}

async function guardarSetup(e: EstadoSetup): Promise<void> {
  await db.config.put({ key: CLAVE, value: JSON.stringify(e) })
}

export async function setupActivo(): Promise<boolean> {
  return (await leerSetup()).fase !== 'inactivo'
}

/** Arranca desde el botón Comenzar. No borra nada: si hay datos, se agregan. */
export async function iniciarSetup(ia: 'local' | 'pc' | 'reglas' = 'local'): Promise<void> {
  await guardarSetup({ fase: 'negocio', ia })
}

/** Primera pregunta según la fase (al abrir Jarvis a medias también sirve). */
export async function introSetup(): Promise<string | null> {
  const e = await leerSetup()
  if (e.fase === 'inactivo') return null
  return pregunta(e)
}

function esSi(norm: string): boolean {
  return /^(si|sip|vale|dale|ok|correcto|de una|confirmo|confirmado|así es|así mismo)$/.test(norm)
}

function esNo(norm: string): boolean {
  return /^(no|nel|para nada|mejor no|así no|incorrecto)$/.test(norm)
}

// OJO: norm ya viene sin tildes (normalizar), por eso solo formas sin tilde.
function esListo(norm: string): boolean {
  return /^(listo|ya|termine|eso es todo|ya esta|fin|nada mas|ya estaria|suficiente|terminamos|eso seria todo|con eso basta|con eso es suficiente|estamos)$/.test(norm)
}

/** "no sé" en todas sus formas (diaria y otros). */
function esNoSe(norm: string): boolean {
  return /^(no se|ni idea|no lo se|no estoy seguro|no estoy segura|no lo se la verdad|quien sabe)$/.test(norm)
}

/** Saltar un paso (stock y otros). */
function esSaltar(norm: string): boolean {
  return /^(despues|omitir|saltar|luego|mas tarde|otro dia|paso|la proxima)$/.test(norm)
}

/** Singular rústico para comparar duplicados (pan/panes). */
function singular(s: string): string {
  if (s.endsWith('es') && s.length > 4) return s.slice(0, -2)
  if (s.endsWith('s') && s.length > 3) return s.slice(0, -1)
  return s
}

/** Quita muletillas del inicio ("tengo", "lleva", "este", "pues"...) para leer el número. */
function tokensUtiles(norm: string): string[] {
  const RELLENO = /^(tengo|tienes|tiene|hay|me|queda|quedan|resta|restan|lleva|llevan|ponle|pon|agrega|agregale|anota|rinde|rinden|hago|hace|hacen|son|es|salen|sale|de|el|la|los|las|unos|unas|que|para|por|este|esta|esto|pues|bueno|eh|mira|o|sea|creo|aprox|aproximadamente)$/
  let toks = norm.split(' ').filter(Boolean)
  while (toks.length > 1 && RELLENO.test(toks[0])) toks = toks.slice(1)
  return toks
}

/**
 * Un ingrediente en cualquier orden ("un kilo de harina", "harina un kilo",
 * "de harina 2 kilos"). Busca la primera cantidad y arma el resto alrededor.
 */
function extraerUno(norm: string): { cantidad: number; unidad?: string; nombre: string } | null {
  const toks = tokensUtiles(norm)
  for (let i = 0; i < toks.length; i++) {
    const c = leerCantidadLista(toks.slice(i).join(' '))
    if (!c) continue
    let resto = c.resto
    const unidad = resto.length > 0 ? UNIDAD_SINONIMOS[resto[0]] : undefined
    if (unidad) resto = resto.slice(1)
    if (resto[0] === 'de') resto = resto.slice(1)
    const previos = toks
      .slice(0, i)
      .filter((x) => x !== 'de' && !(x in UNIDAD_SINONIMOS) && !/^(el|la|los|las|un|una|unos|unas)$/.test(x))
    const nombre = limpiarNombre([...previos, ...resto].join(' ').trim())
    if (!nombre) continue
    return { cantidad: c.valor, unidad, nombre: nombre.slice(0, 60) }
  }
  return null
}

/** Limpia la cola ("más o menos", "aprox") del nombre de un insumo. */
function limpiarNombre(s: string): string {
  return s
    .replace(/\s+(mas o menos|aprox|aproximadamente|como|mas)$/, '')
    .trim()
}

/** leerCantidad + docenas, pegados ("2kg"), fracciones y 1/2. Para voz (setup y pantallas). */
export function leerCantidadLista(norm: string): { valor: number; resto: string[] } | null {
  let toks = tokensUtiles(norm)
  if (toks.length > 0) {
    const pegado = toks[0].match(/^(\d[\d.,]*)([a-zñ]+)$/)
    if (pegado) toks = [pegado[1], pegado[2], ...toks.slice(1)]
    const frac = toks[0].match(/^(\d+)\/(\d+)$/)
    if (frac && Number(frac[2]) > 0) return { valor: Number(frac[1]) / Number(frac[2]), resto: toks.slice(1) }
  }
  if (/^(tres cuartos|3 cuartos)$/.test(toks.slice(0, 2).join(' '))) {
    return { valor: 0.75, resto: toks.slice(2) }
  }
  if (/^(un tercio|una tercia|1 tercio)$/.test(toks.slice(0, 2).join(' '))) {
    return { valor: 1 / 3, resto: toks.slice(2) }
  }
  const c = leerCantidad(toks)
  if (!c) return null
  let { valor, resto } = c
  if (resto[0] === 'docena' || resto[0] === 'docenas' || resto[0] === 'dozena' || resto[0] === 'dozenas') {
    valor = valor * 12
    resto = resto.slice(1)
  }
  return { valor, resto }
}

async function conTope<T>(p: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      p,
      new Promise<null>((res) => {
        timer = setTimeout(() => res(null), ms)
      }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

/**
 * Pregunta a una IA (local o PC) con un sistema dado. null si no hay cómo
 * (sin modelo, PC apagado, error). Exportada para el dictado de pantallas.
 */
export async function preguntarIA(
  ia: 'local' | 'pc' | 'reglas',
  sistema: string,
  usuario: string,
): Promise<string | null> {
  if (ia === 'reglas') return null
  try {
    if (ia === 'pc') {
      if (!(await hayOllama(OLLAMA_DEFECTO.url))) return null
      const ctl = new AbortController()
      const r = await conTope(
        fetch(`${OLLAMA_DEFECTO.url}/api/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: OLLAMA_DEFECTO.modelo,
            messages: [
              { role: 'system', content: sistema },
              { role: 'user', content: usuario },
            ],
            stream: false,
            think: false,
            options: { temperature: 0.2, num_predict: 60 },
          }),
          signal: ctl.signal,
        }).then((x) => (x.ok ? x.json() : null)),
        25000,
      )
      const j = r as { message?: { content?: string } } | null
      return j?.message?.content?.trim() || null
    }
    if (!(await asegurarCerebro())) return null
    return await conTope(
      completarJson(
        [
          { role: 'system' as const, content: sistema },
          { role: 'user' as const, content: usuario },
        ],
        { temperature: 0.2, nPredict: 60, noThink: true },
      ),
      25000,
    )
  } catch {
    return null
  }
}

/**
 * La IA solo REFORMULA lo dicho para respuestas que las reglas no
 * entendieron. Todo se valida; si algo no calza, null (re-preguntar).
 */
async function extraerDatos(e: EstadoSetup, texto: string): Promise<Extraccion | null> {
  if ((e.ia ?? 'local') === 'reglas') return null
  const bruto = await preguntarIA(
    e.ia ?? 'local',
    [SKILL_CANTIDAD, SKILL_UNIDAD, SKILL_NOMBRE, 'Responde SOLO un JSON: {"cantidad": número o null, "unidad": "g|kg|ml|L|unid|garrafa" o null, "nombre": texto o null}. Sin explicaciones.'].join('\n'),
    texto,
  )
  if (!bruto) return null
  return validarExtraccion(parsearJsonSeguro(bruto))
}

async function extraerMetodo(e: EstadoSetup, texto: string): Promise<Metodo | null> {
  if ((e.ia ?? 'local') === 'reglas') return null
  const bruto = await preguntarIA(
    e.ia ?? 'local',
    [SKILL_METODO, 'Responde SOLO {"metodo":"horneado|frito|mixto|otro"}. Sin explicaciones.'].join('\n'),
    texto,
  )
  if (!bruto) return null
  return validarMetodo(parsearJsonSeguro(bruto))
}

/** Clasifica sí/no con la IA elegida. null = ambiguo o sin IA (re-preguntar). */
async function confirmarIA(e: EstadoSetup, texto: string): Promise<'si' | 'no' | null> {
  if ((e.ia ?? 'local') === 'reglas') return null
  const bruto = await preguntarIA(
    e.ia ?? 'local',
    [SKILL_SI_NO, 'Responde SOLO {"r":"si|no|?"}. Sin explicaciones.'].join('\n'),
    texto,
  )
  if (!bruto) return null
  return validarConfirmacion(parsearJsonSeguro(bruto))
}

/**
 * Extrae VARIOS insumos con la IA elegida (para dictados que las reglas no
 * pudieron partir). Todo validado; lo inválido se ignora.
 */
async function extraerLote(
  e: EstadoSetup,
  texto: string,
): Promise<{ hechos: string[]; falta: { nombre: string; cantidad: number } | null }> {
  const vacio = { hechos: [], falta: null }
  if ((e.ia ?? 'local') === 'reglas') return vacio
  const bruto = await preguntarIA(
    e.ia ?? 'local',
    [SKILL_CANTIDAD, SKILL_UNIDAD, SKILL_NOMBRE, 'Extrae los ingredientes del mensaje. Responde SOLO un JSON: {"items": [{"cantidad": número, "unidad": "g|kg|ml|L|unid|garrafa" o null, "nombre": texto}]}. Sin explicaciones.'].join('\n'),
    texto,
  )
  if (!bruto) return vacio
  const hechos: string[] = []
  let falta: { nombre: string; cantidad: number } | null = null
  for (const it of validarLista(parsearJsonSeguro(bruto))) {
    if (it.unidad) {
      await cerrarInsumo(e, it.nombre, it.cantidad, it.unidad)
      hechos.push(`${it.cantidad} ${it.unidad} de ${it.nombre}`)
    } else if (!falta) {
      falta = { nombre: it.nombre, cantidad: it.cantidad }
    }
  }
  if (falta) {
    e.insumoPend = falta
    await guardarSetup(e)
  }
  return { hechos, falta }
}

/** ¿Parece dictado múltiple (varios ingredientes de una vez)? */
function esMultiple(norm: string): boolean {
  return /\sy\s|[,;]|ademas|tambien|aparte/.test(norm)
}

/** Palabras que valen como número (para detectar dictado múltiple). */
const NUMEROS_PALABRA = new Set(
  'cero uno un una dos tres cuatro cinco seis siete ocho nueve diez once doce trece catorce quince dieciseis diecisiete dieciocho diecinueve veinte treinta cuarenta cincuenta sesenta setenta ochenta noventa cien ciento mil docena docenas'.split(
    ' ',
  ),
)

/** ¿Hay 2+ números? Probable multi sin conectores ("2 kilos harina 1 litro leche"). */
function pareceMultiple(norm: string): boolean {
  if (esMultiple(norm)) return true
  const toks = norm.split(' ').filter(Boolean)
  let n = 0
  for (const t of toks) {
    if (/^\d/.test(t) || t in NUMEROS_PALABRA || t === 'medio' || t === 'media' || t === 'docena' || t === 'docenas') n++
  }
  return n >= 2
}

/**
 * Parte un dictado múltiple con reglas (todo o nada): cada segmento debe
 * traer cantidad+unidad+nombre. null si no hay al menos 2 segmentos.
 */
function parseMultiReglas(
  norm: string,
): { items: { nombre: string; cantidad: number; unidad: string }[]; fallidos: number } | null {
  const segs = norm
    .split(/\s+y\s+|[,;]/)
    .map((s) => s.trim())
    .filter(Boolean)
  if (segs.length < 2) return null
  const items: { nombre: string; cantidad: number; unidad: string }[] = []
  let fallidos = 0
  for (const seg of segs) {
    const c = leerCantidadLista(seg)
    if (!c) {
      fallidos++
      continue
    }
    let resto = c.resto
    const unidad = resto.length > 0 ? UNIDAD_SINONIMOS[resto[0]] : undefined
    if (unidad) resto = resto.slice(1)
    if (resto[0] === 'de') resto = resto.slice(1)
    const nombre = resto.join(' ').trim()
    if (!unidad || !nombre) {
      fallidos++
      continue
    }
    items.push({ nombre: nombre.length > 60 ? nombre.slice(0, 60) : nombre, cantidad: c.valor, unidad })
  }
  return { items, fallidos }
}

function pregunta(e: EstadoSetup): string {
  switch (e.fase) {
    case 'negocio':
      return 'Empezamos tu setup. ¿Cómo se llama tu negocio?'
    case 'negocio_conf':
      return `¿«${e.negocio}» está bien? Di sí o dime el nombre correcto.`
    case 'productos':
      return 'Dime tus productos uno por uno. Cuando termines di «listo».'
    case 'productos_conf': {
      const lista = (e.productos ?? []).map((p, i) => `${i + 1}) ${p.nombre}`).join(', ')
      return `Tengo: ${lista}. ¿Está completa la lista? Di sí, o dime qué cambio con «agrega X» o «quita X».`
    }
    case 'rinde':
      return `¿Cuántas piezas rinden los ${nombreActual(e)}?`
    case 'diaria':
      return `¿Cuántos ${nombreActual(e)} haces por día, más o menos? Si no sabes, di «no sé».`
    case 'insumos':
      return `¿Qué llevan los ${nombreActual(e)}? Dime uno por uno con cantidad y unidad, ej «un kilo de harina». Di «listo» al terminar.`
    case 'metodo':
      return `¿Y cómo se preparan: al horno, fritos, mixtos u otro?`
    case 'receta_conf':
      return '¿La guardamos así? Di sí o «otra vez» para repetirla.'
    case 'stock': {
      const n = e.stockIds?.length ?? 0
      return n === 0 ? '' : 'Ahora el inventario inicial.'
    }
    default:
      return ''
  }
}

function nombreActual(e: EstadoSetup): string {
  return e.productos?.[e.idx ?? 0]?.nombre ?? 'productos'
}

/** Responde el turno del setup. null = no hay setup activo. */
export async function procesarSetup(texto: string): Promise<string | null> {
  const e = await leerSetup()
  if (e.fase === 'inactivo') return null
  const t = texto.trim()
  if (!t) return 'Te escucho.'
  // La cortesía no significa nada: se quita antes de todo.
  const norm = normalizar(t).replace(/\b(por favor|porfa|porfi)\b/g, '').replace(/\s+/g, ' ').trim()

  if (/^(salir|cancelar|terminar setup|salir del setup|sal|chao|adios|hasta luego|nos vemos)$/.test(norm)) {
    await guardarSetup({ fase: 'inactivo' })
    return 'Salgo del setup guardando lo avanzado. Cuando quieras seguimos desde Ajustes, Rehacer setup.'
  }
  if (/^(atras|volver|anterior|me equivoque|corrige|corrigeme)$/.test(norm)) {
    const anterior = ATRAS[e.fase]
    if (!anterior) return 'Estás al inicio, no hay atrás.'
    e.fase = anterior
    await guardarSetup(e)
    return pregunta(e)
  }
  if (/^(ayuda|que hago|no entiendo|ayudame|que tengo que hacer|como sigo|que sigue)$/.test(norm)) return pregunta(e)

  switch (e.fase) {
    case 'negocio':
      return pasoNegocio(e, t)
    case 'negocio_conf':
      return pasoNegocioConf(e, t)
    case 'productos':
      return pasoProductos(e, t, norm)
    case 'productos_conf':
      return pasoProductosConf(e, t, norm)
    case 'rinde':
      return pasoRinde(e, t, norm)
    case 'diaria':
      return pasoDiaria(e, t, norm)
    case 'insumos':
      return pasoInsumos(e, t, norm)
    case 'metodo':
      return pasoMetodo(e, t, norm)
    case 'receta_conf':
      return pasoRecetaConf(e, t, norm)
    case 'stock':
      return pasoStock(e, t, norm)
    default:
      return pregunta(e)
  }
}

async function pasoNegocio(e: EstadoSetup, t: string): Promise<string> {
  if (t.length < 2) return 'Dime el nombre con al menos 2 letras.'
  // Guardián: un comando/saludo no es un nombre ("sí", "listo", "hola"...).
  if (/^(si|no|ya|listo|gracias|hola|buenas|adios|ayuda|no se|ni idea)$/.test(normalizar(t))) {
    return 'Dime el nombre de tu negocio.'
  }
  e.negocio = t
  e.fase = 'negocio_conf'
  await guardarSetup(e)
  return pregunta(e)
}

async function pasoNegocioConf(e: EstadoSetup, t: string): Promise<string> {
  const norm = normalizar(t)
  if (esSi(norm)) {
    await db.config.put({ key: 'nombre_negocio', value: e.negocio ?? t })
    e.fase = 'productos'
    await guardarSetup(e)
    return `Anotado. ` + pregunta(e)
  }
  if (esNo(norm)) {
    e.fase = 'negocio'
    await guardarSetup(e)
    return 'Dime el nombre correcto.'
  }
  const conf = await confirmarIA(e, t)
  if (conf === 'si') {
    await db.config.put({ key: 'nombre_negocio', value: e.negocio ?? t })
    e.fase = 'productos'
    await guardarSetup(e)
    return `Anotado. ` + pregunta(e)
  }
  if (conf === 'no') {
    e.fase = 'negocio'
    await guardarSetup(e)
    return 'Dime el nombre correcto.'
  }
  e.negocio = t
  await guardarSetup(e)
  return pregunta(e)
}

async function pasoProductos(e: EstadoSetup, t: string, norm: string): Promise<string> {
  const lista = (e.productos ??= [])
  if (esListo(norm)) {
    if (lista.length === 0) return 'Dime al menos un producto para seguir.'
    e.fase = 'productos_conf'
    await guardarSetup(e)
    return pregunta(e)
  }
  // Quitar del borrador (con verbo).
  if (/^(quita|saca|elimina|borra|quitale|quítale|fuera)\b/.test(norm)) {
    const qi = resolverMencion(norm, lista.map((p) => p.nombre))
    if (qi == null) return `No veo eso en la lista. Dime otro o «listo».`
    const [x] = lista.splice(qi, 1)
    await guardarSetup(e)
    if (lista.length === 0) return `Quité ${x.nombre}. La lista quedó vacía, dime productos.`
    return `Quité ${x.nombre}. ¿Cuál más?`
  }
  const nombre = t.length > 60 ? t.slice(0, 60) : t
  if (lista.some((p) => normalizar(p.nombre) === norm || singular(normalizar(p.nombre)) === singular(norm))) return `Ya tengo ${nombre} en la lista. Dime otro o «listo».`
  // Número suelto sin verbo: guiar (antes se agregaba basura).
  const pelado = norm.replace(/^(el|la|los|las)\s+/, '')
  if (/^\d+$/.test(pelado) || /^(primer[oa]s?|segund[oa]s?|tercer[oa]s?|cuart[oa]s?|quint[oa]s?|ultimo|final)/.test(pelado)) {
    return `Si quieres quitar, di por ejemplo «quita el 2».`
  }
  const r = await resolverEntidad(nombre, 'producto')
  if (r.entidad) {
    lista.push({ id: r.entidad.id, nombre: r.entidad.nombre })
    await guardarSetup(e)
    return `Ya tienes ${r.entidad.nombre}, lo marco. ¿Cuál más?`
  }
  if (r.opciones?.length) {
    return `Se parece a: ${r.opciones.map((o) => o.nombre).join(', ')}. Di el nombre exacto si es alguno, o uno nuevo.`
  }
  lista.push({ nombre })
  await guardarSetup(e)
  return `Anotado ${nombre}. ¿Cuál más?`
}

async function confirmarProductos(e: EstadoSetup): Promise<string> {
  const lista = e.productos ?? []
  for (const p of lista) {
    if (p.id == null) {
      p.id = (await db.productos.add({ nombre: p.nombre, metodo: 'otro', prod_diaria_est: null })) as number
    }
  }
  e.idx = 0
  e.fase = 'rinde'
  await guardarSetup(e)
  return pregunta(e)
}

async function extraerAccion(
  e: EstadoSetup,
  texto: string,
): Promise<{ accion: AccionLista; nombre: string | null } | null> {
  if ((e.ia ?? 'local') === 'reglas') return null
  const bruto = await preguntarIA(
    e.ia ?? 'local',
    [SKILL_LISTA, 'Responde SOLO {"accion":"agregar|quitar|confirmar|terminar","nombre": texto o null}. Sin explicaciones.'].join('\n'),
    texto,
  )
  if (!bruto) return null
  return validarAccion(parsearJsonSeguro(bruto))
}

async function pasoProductosConf(e: EstadoSetup, t: string, norm: string): Promise<string> {
  const lista = e.productos ?? []
  if (esSi(norm)) return confirmarProductos(e)
  if (esNo(norm)) {
    e.fase = 'productos'
    await guardarSetup(e)
    return 'Dime los productos de nuevo o agrega los que falten.'
  }
  // Agregar explícito (antes de resolver, para no quitar duplicados).
  const mAgrega = norm.match(/^(agrega|anade|suma|agregar|anadir)\s+(.+)$/)
  if (mAgrega) {
    const nombre = mAgrega[2].trim().slice(0, 60)
    if (nombre.length < 2) return pregunta(e)
    if (lista.some((p) => normalizar(p.nombre) === normalizar(nombre) || singular(normalizar(p.nombre)) === singular(normalizar(nombre)))) {
      return `«${nombre}» ya está en la lista.`
    }
    lista.push({ nombre })
    await guardarSetup(e)
    return pregunta(e)
  }
  // Quitar: verbo, número, ordinal o referencia suelta.
  const qi = resolverMencion(norm, lista.map((p) => p.nombre))
  if (qi != null) {
    const [x] = lista.splice(qi, 1)
    await guardarSetup(e)
    if (lista.length === 0) {
      e.fase = 'productos'
      await guardarSetup(e)
      return `Quité ${x.nombre}. La lista quedó vacía, dime productos.`
    }
    return `Quité ${x.nombre}. ` + pregunta(e)
  }
  // IA: clasificar intención (agregar/quitar/confirmar/terminar).
  const acc = await extraerAccion(e, t)
  if (acc?.accion === 'confirmar' || acc?.accion === 'terminar') return confirmarProductos(e)
  const conf = await confirmarIA(e, t)
  if (conf === 'si') return confirmarProductos(e)
  if (conf === 'no') {
    e.fase = 'productos'
    await guardarSetup(e)
    return 'Dime los productos de nuevo o agrega los que falten.'
  }
  if (acc?.accion === 'quitar' && acc.nombre) {
    const q2 = resolverMencion(acc.nombre, lista.map((p) => p.nombre))
    if (q2 != null) {
      const [x] = lista.splice(q2, 1)
      await guardarSetup(e)
      return `Quité ${x.nombre}. ` + pregunta(e)
    }
  }
  if (acc?.accion === 'agregar' && acc.nombre && acc.nombre.length >= 2) {
    const an = acc.nombre
    if (!lista.some((p) => normalizar(p.nombre) === normalizar(an) || singular(normalizar(p.nombre)) === singular(normalizar(an)))) {
      lista.push({ nombre: an.slice(0, 60) })
      await guardarSetup(e)
    }
    return pregunta(e)
  }
  return 'No te entendí. Di «sí», «agrega X» o «quita X».'
}

async function idProductoActual(e: EstadoSetup): Promise<number> {
  const p = e.productos?.[e.idx ?? 0]
  if (p?.id != null) return p.id
  const encontrado = await db.productos.where('nombre').equals(p?.nombre ?? '').first()
  if (!encontrado?.id) throw new Error('Producto del setup no encontrado')
  return encontrado.id
}

async function pasoRinde(e: EstadoSetup, t: string, norm: string): Promise<string> {
  const c = leerCantidadLista(norm)
  let rinde = c ? Math.max(1, Math.round(c.valor)) : 0
  if (rinde <= 0) {
    const ext = await extraerDatos(e, t)
    rinde = ext?.cantidad != null ? Math.max(1, Math.round(ext.cantidad)) : 0
  }
  if (rinde <= 0) return `Dime con un número cuántas piezas rinden los ${nombreActual(e)}.`
  const recetaId = (await db.recetas.add({ producto_id: await idProductoActual(e), rinde_piezas: rinde, es_estimada: false })) as number
  e.rinde = rinde
  e.recetaId = recetaId
  e.fase = 'diaria'
  await guardarSetup(e)
  return pregunta(e)
}

async function pasoDiaria(e: EstadoSetup, t: string, norm: string): Promise<string> {
  let diaria: number | null = null
  if (!esNoSe(norm)) {
    const c = leerCantidadLista(norm)
    let v = c ? Math.max(0, Math.round(c.valor)) : 0
    if (v <= 0) {
      const ext = await extraerDatos(e, t)
      v = ext?.cantidad != null ? Math.max(0, Math.round(ext.cantidad)) : 0
    }
    if (v <= 0) return `Dime cuántos ${nombreActual(e)} haces por día, o «no sé».`
    diaria = v
  }
  await db.productos.update(await idProductoActual(e), { prod_diaria_est: diaria })
  e.diaria = diaria
  e.fase = 'insumos'
  e.insumoPend = null
  await guardarSetup(e)
  return pregunta(e)
}

async function pasoInsumos(e: EstadoSetup, t: string, norm: string): Promise<string> {
  if (esListo(norm)) {
    const n = await db.receta_detalle.where('receta_id').equals(e.recetaId ?? -1).count()
    if (n === 0) return 'Dime al menos un ingrediente para la receta.'
    e.insumoPend = null
    e.fase = 'metodo'
    await guardarSetup(e)
    return pregunta(e)
  }
  // Quitar ingrediente ya anotado (con verbo: los números sueltos son cantidades).
  if (/^(quita|saca|elimina|borra|quitale|quítale|fuera)\b/.test(norm)) {
    const dets = await db.receta_detalle.where('receta_id').equals(e.recetaId ?? -1).toArray()
    const nombres: string[] = []
    for (const d of dets) nombres.push((await db.insumos.get(d.insumo_id))?.nombre ?? '')
    const qi = resolverMencion(norm, nombres)
    if (qi == null) return `No veo eso en la receta.`
    const fila = dets[qi]
    if (!fila?.id) return `No veo eso en la receta.`
    await db.receta_detalle.delete(fila.id)
    return `Quité ${nombres[qi] ?? 'eso'} de la receta. ¿Qué más lleva? (di «listo»)`
  }
  // ¿solo la unidad que faltaba?
  if (e.insumoPend && e.insumoPend.cantidad != null) {
    const toks = norm.split(' ').filter(Boolean)
    const uni = toks.map((x) => UNIDAD_SINONIMOS[x]).find(Boolean)
    if (!uni) return `¿En qué unidad van esos ${e.insumoPend.nombre}? Di gramos, kilos, litros…`
    return cerrarInsumo(e, e.insumoPend.nombre, e.insumoPend.cantidad, uni)
  }
  // Dictado múltiple: primero reglas todo-o-nada (exacto y determinista en
  // todos los modos); si no alcanza, la IA elegida; si tampoco, sigue el
  // parseo simple de abajo (primer ingrediente + pregunta).
  // Sin conectores también vale si hay 2+ números ("2 kilos harina 1 litro leche").
  if (esMultiple(norm) || pareceMultiple(norm)) {
    const m = parseMultiReglas(norm)
    if (m && m.fallidos === 0 && m.items.length > 0) {
      for (const it of m.items) await cerrarInsumo(e, it.nombre, it.cantidad, it.unidad)
      return `Anotado: ${m.items.map((it) => `${it.cantidad} ${it.unidad} de ${it.nombre}`).join(', ')}. ¿Qué más lleva? (di «listo»)`
    }
    const r = await extraerLote(e, t)
    if (r.hechos.length > 0 && !r.falta) {
      return `Anoté ${r.hechos.join(', ')}. ¿Qué más lleva? (di «listo»)`
    }
    if (r.falta) {
      const base = r.hechos.length > 0 ? `Anoté ${r.hechos.join(', ')}. ` : ''
      return `${base}¿${r.falta.cantidad} de ${r.falta.nombre} en qué unidad? Di gramos, kilos, litros…`
    }
  }
  const uno = extraerUno(norm)
  if (!uno) {
    // La IA elegida intenta reformular; si no puede, se pide cantidad.
    const ext = await extraerDatos(e, t)
    if (ext?.cantidad != null && ext.cantidad > 0) {
      const nombre = (ext.nombre ?? t).trim().slice(0, 60) || t.slice(0, 60)
      if (ext.unidad) return cerrarInsumo(e, nombre, ext.cantidad, ext.unidad)
      e.insumoPend = { nombre, cantidad: ext.cantidad }
      await guardarSetup(e)
      return `¿${ext.cantidad} de ${nombre} en qué unidad? Di gramos, kilos, litros…`
    }
    // ¿solo el nombre? se pide cantidad
    const nombre = t.length > 60 ? t.slice(0, 60) : t
    e.insumoPend = { nombre }
    await guardarSetup(e)
    return `¿Cuánto lleva de ${nombre}? Dime cantidad y unidad.`
  }
  // Si quedó un número adentro, era multi ("harina 1 litro leche"): de a uno.
  if (/\d/.test(uno.nombre)) return 'Mezclaste varios: dime un ingrediente por vez.'
  if (!uno.unidad) {
    e.insumoPend = { nombre: uno.nombre, cantidad: uno.cantidad }
    await guardarSetup(e)
    return `¿${uno.cantidad} de ${uno.nombre} en qué unidad? Di gramos, kilos, litros…`
  }
  return cerrarInsumo(e, uno.nombre, uno.cantidad, uno.unidad)
}

async function cerrarInsumo(e: EstadoSetup, nombre: string, cantidad: number, unidad: string): Promise<string> {
  const base = normalizarUnidad(unidad) ?? 'unid'
  const r = await resolverEntidad(nombre, 'insumo')
  let iid: number
  let etiqueta = nombre
  if (r.entidad?.id != null) {
    iid = r.entidad.id
    etiqueta = r.entidad.nombre
  } else {
    iid = (await db.insumos.add({
      nombre,
      unidad_base: base as never,
      stock_actual: 0,
      stock_minimo: 0,
      stock_objetivo: 0,
      dias_compra_frecuencia: 7,
      es_aprox: false,
    })) as number
  }
  await db.receta_detalle.add({
    receta_id: e.recetaId ?? -1,
    insumo_id: iid,
    cantidad,
    unidad: base,
    tipo: 'ingrediente',
    modo: 'por_lote',
  })
  e.insumoPend = null
  await guardarSetup(e)
  return `Anotado: ${cantidad} ${base} de ${etiqueta}. ¿Qué más lleva? (di «listo»)`
}

async function pasoMetodo(e: EstadoSetup, t: string, norm: string): Promise<string> {
  let metodo: Metodo | null = null
  if (/horn/.test(norm)) metodo = 'horneado'
  else if (/fri|frit/.test(norm)) metodo = 'frito'
  else if (/mixt/.test(norm)) metodo = 'mixto'
  else metodo = await extraerMetodo(e, t)
  if (!metodo) {
    if (!e.metodoRetry) {
      e.metodoRetry = true
      await guardarSetup(e)
      return '¿Al horno, frito, mixto u otro?'
    }
    metodo = 'otro'
  }
  await db.productos.update(await idProductoActual(e), { metodo })
  e.metodoRetry = undefined
  e.fase = 'receta_conf'
  await guardarSetup(e)
  const nota = metodo === 'otro' ? ' Lo dejo como «otro», lo cambias en Recetas.' : ''
  return `${await resumenReceta(e)}${nota} ¿La guardamos así? Di sí o «otra vez» para repetirla.`
}

async function resumenReceta(e: EstadoSetup): Promise<string> {
  const dets = await db.receta_detalle.where('receta_id').equals(e.recetaId ?? -1).toArray()
  const partes: string[] = []
  for (const d of dets) {
    const ins = await db.insumos.get(d.insumo_id)
    partes.push(`${d.cantidad} ${d.unidad} de ${ins?.nombre ?? 'insumo'}`)
  }
  const diariaTxt = e.diaria != null ? `, ${e.diaria} por día` : ''
  return `Receta de ${nombreActual(e)}: rinde ${e.rinde} piezas${diariaTxt}, lleva ${partes.join(', ') || 'nada'}.`
}

async function pasoRecetaConf(e: EstadoSetup, t: string, norm: string): Promise<string> {
  if (esSi(norm)) {
    const total = e.productos?.length ?? 0
    e.idx = (e.idx ?? 0) + 1
    e.rinde = undefined
    e.diaria = undefined
    e.recetaId = undefined
    e.metodoRetry = undefined
    if ((e.idx ?? 0) < total) {
      e.fase = 'rinde'
      await guardarSetup(e)
      return `Vamos con ${nombreActual(e)}. ` + pregunta(e)
    }
    return iniciarStock(e)
  }
  if (
    esNo(norm) ||
    /^(otra vez|de nuevo|repetir|repite|empezar de nuevo|empieza de nuevo|desde cero|corrige|otra)$/.test(norm)
  ) {
    return repetirReceta(e)
  }
  const conf = await confirmarIA(e, t)
  if (conf === 'si') {
    const total = e.productos?.length ?? 0
    e.idx = (e.idx ?? 0) + 1
    e.rinde = undefined
    e.diaria = undefined
    e.recetaId = undefined
    e.metodoRetry = undefined
    if ((e.idx ?? 0) < total) {
      e.fase = 'rinde'
      await guardarSetup(e)
      return `Vamos con ${nombreActual(e)}. ` + pregunta(e)
    }
    return iniciarStock(e)
  }
  if (conf === 'no') return repetirReceta(e)
  return 'Di sí para guardar u «otra vez» para repetir la receta.'
}

async function repetirReceta(e: EstadoSetup): Promise<string> {
  const rid = e.recetaId ?? -1
  await db.receta_detalle.where('receta_id').equals(rid).delete()
  await db.recetas.delete(rid)
  e.rinde = undefined
  e.recetaId = undefined
  e.metodoRetry = undefined
  e.fase = 'rinde'
  await guardarSetup(e)
  return `La borro y empezamos de nuevo. ` + pregunta(e)
}

async function iniciarStock(e: EstadoSetup): Promise<string> {
  const dets = await db.receta_detalle.toArray()
  const ids = [...new Set(dets.map((d) => d.insumo_id))]
  if (ids.length === 0) {
    return terminarSetup([])
  }
  e.stockIds = ids
  e.stockIdx = 0
  e.fase = 'stock'
  await guardarSetup(e)
  const primero = await db.insumos.get(ids[0])
  return `Recetas listas. Ahora el inventario inicial, uno por uno. ¿Cuánta ${primero?.nombre ?? 'insumo'} tienes ahora? (puedes decir «después»)`
}

async function pasoStock(e: EstadoSetup, t: string, norm: string): Promise<string> {
  const ids = e.stockIds ?? []
  const i = e.stockIdx ?? 0
  const ins = await db.insumos.get(ids[i])
  if (!ins) return avanzarStock(e)
  if (esSaltar(norm) || esNoSe(norm)) return avanzarStock(e)
  const c = leerCantidadLista(norm)
  let valor = c && c.valor >= 0 ? c.valor : null
  let unidad: string = ins.unidad_base
  if (c && c.resto.length > 0 && UNIDAD_SINONIMOS[c.resto[0]]) unidad = UNIDAD_SINONIMOS[c.resto[0]]
  if (valor == null) {
    const ext = await extraerDatos(e, t)
    if (ext?.cantidad != null && ext.cantidad >= 0) {
      valor = ext.cantidad
      if (ext.unidad) unidad = ext.unidad
    }
  }
  if (valor == null) return `Dime cuánto tienes de ${ins.nombre}: cantidad y unidad, o «después».`
  try {
    await fijarStockInicial(ins.id!, valor, unidad)
  } catch {
    return `Esa unidad no me cuadra para ${ins.nombre} (la tengo en ${ins.unidad_base}). Dime otra.`
  }
  return avanzarStock(e)
}

async function avanzarStock(e: EstadoSetup): Promise<string> {
  const ids = e.stockIds ?? []
  const i = (e.stockIdx ?? 0) + 1
  e.stockIdx = i
  if (i < ids.length) {
    await guardarSetup(e)
    const ins = await db.insumos.get(ids[i])
    return `Anotado. ¿Cuánta ${ins?.nombre ?? 'insumo'} tienes ahora?`
  }
  return terminarSetup(ids)
}

/** Calcula mínimos y objetivos en silencio y cierra el setup. */
async function terminarSetup(ids: number[]): Promise<string> {
  const lineas: string[] = []
  const lista = ids.length > 0 ? ids : [...new Set((await db.receta_detalle.toArray()).map((d) => d.insumo_id))]
  for (const id of lista) {
    const ins = await db.insumos.get(id)
    if (!ins) continue
    const { consumo } = await consumoDiario(id)
    const minCrudo = minimoSeguridad(consumo)
    const paso = redondeoCompra(ins.unidad_base)
    const minimo = redondearHaciaArriba(minCrudo, paso)
    const objetivo = redondearHaciaArriba(objetivoSeguridad(consumo, minCrudo), paso)
    await db.insumos.update(id, { stock_minimo: minimo, stock_objetivo: objetivo })
    lineas.push(`${ins.nombre}: tienes ${ins.stock_actual} ${ins.unidad_base}, mínimo ${minimo}`)
  }
  const negocio = (await db.config.get('nombre_negocio'))?.value ?? 'tu negocio'
  const nProd = await db.productos.count()
  await db.config.put({ key: 'onboarding_completado', value: '1' })
  await guardarSetup({ fase: 'inactivo' })
  return [
    `¡Listo, ${negocio}! Quedaron ${nProd} productos con sus recetas.`,
    ...lineas,
    'Calculé tus mínimos de seguridad. Cuando quieras, hablamos en Bavi.',
  ].join('\n')
}
