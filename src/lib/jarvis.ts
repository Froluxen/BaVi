/**
 * Ejecutor Jarvis: ParsedCommand → núcleo → texto hablable.
 * La voz nunca toca Dexie; todo pasa por core.ts.
 *
 * Cerebros (F2-LLM): primero intenta la IA local; si no decide (sin modelo,
 * no soportado, JSON inútil o usuario en modo reglas) usa el parser de
 * reglas. Ambos comparten el mismo ejecutor y el mismo estado de
 * confirmación, así que la regla de "nada se descuenta sin un sí" no cambia.
 */
import {
  ajustarStock,
  anularProduccion,
  calcularCompras,
  calcularConsumo,
  consumoDiario,
  diasRestantes,
  nivelDeStock,
  registrarEntrada,
  registrarProduccion,
  viabilidadProduccion,
} from './core'
import { db } from './db'
import { decidirIA, type Turno } from './ia'
import { decidirRemoto } from './ia/remoto'
import { trazar } from './ia/traza'
import { procesarSetup } from './setup'
import type { ParsedCommand } from './intent'
import { normalizar } from './numeros'
import { fijarPendiente, leerPendiente } from './pendiente'
import { parse, type Entidad, type ResultadoParse } from './parser'
import { convert, normalizarUnidad } from './units'

export interface Respuesta {
  texto: string
}

const AYUDA =
  'Puedo ayudarte con: consultar stock ("cuánta harina me queda", "qué me falta"), ' +
  'registrar producción ("hoy hice 30 alfajores"), registrar compras ("ya compré 2 kilos de harina"), ' +
  'leer la lista de compras y agregar ingredientes a recetas. Dime qué necesitas.'

const PRESENTACION =
  'Soy Bavi, tu asistente de inventario. Pregúntame "qué me falta" o dime "hoy hice 30 alfajores".'

async function idProducto(nombre: string): Promise<number> {
  const p = await db.productos.where('nombre').equals(normalizar(nombre)).first()
    ?? (await db.productos.toArray()).find((x) => normalizar(x.nombre) === normalizar(nombre))
  if (!p?.id) throw new Error(`No encontré el producto "${nombre}"`)
  return p.id
}

async function insumoPorNombre(nombre: string) {
  const ins = (await db.insumos.toArray()).find((x) => normalizar(x.nombre) === normalizar(nombre))
  if (!ins) throw new Error(`No encontré el insumo "${nombre}"`)
  return ins
}

/**
 * Unidad escrita por el usuario/IA → canónica y compatible con la base.
 * Lanza un error legible si no sirve; nada se guarda con unidades raras.
 */
function unidadValida(unidad: string | undefined, unidadBase: string): string {
  if (!unidad) return unidadBase
  const u = normalizarUnidad(unidad)
  if (!u) throw new Error(`Unidad no válida: "${unidad}". Usa g, kg, ml, L, unid o garrafa`)
  convert(1, u, unidadBase)
  return u
}

async function confirmarProduccion(): Promise<string> {
  const p = leerPendiente()
  if (p?.tipo !== 'produccion') return 'No hay nada pendiente de confirmar.'
  const items = p.items
  fijarPendiente(null)
  const partes: string[] = []
  for (const it of items) {
    const { consumos } = await registrarProduccion(it.productoId, it.piezas)
    partes.push(`${it.piezas} ${it.nombre}: ${consumos.map((c) => `${redondeo(c.cantidad_base)} ${c.unidad_base} de ${c.insumo_nombre}`).join(', ')}`)
  }
  const compras = await calcularCompras()
  const extra = compras.length > 0 ? ` La lista de compras tiene ${compras.length} pendiente(s).` : ' Todo sigue abastecido.'
  return `Descontado. ${partes.join('. ')}.${extra}`
}

function redondeo(n: number): number {
  return Math.round(n * 100) / 100
}

async function pedirConfirmacion(items: { productoId: number; nombre: string; piezas: number }[]): Promise<string> {
  const lineas: string[] = []
  for (const it of items) {
    let consumos
    try {
      consumos = await calcularConsumo(it.productoId, it.piezas)
    } catch {
      return `${it.nombre} aún no tiene receta con ingredientes. Defínela primero en Recetas.`
    }
    lineas.push(`${it.piezas} ${it.nombre} usa ${consumos.map((c) => `${redondeo(c.cantidad_base)} ${c.unidad_base} de ${c.insumo_nombre}`).join(', ')}`)
  }
  fijarPendiente({ tipo: 'produccion', items })
  return `${lineas.join('. ')}. ¿Confirmas? Di sí para descontar.`
}

async function ejecutarComando(cmd: ParsedCommand): Promise<string> {
  switch (cmd.intent) {
    case 'ayuda':
      return AYUDA
    case 'presentacion':
      return PRESENTACION
    case 'confirmacion':
      if (!leerPendiente()) return 'No hay nada pendiente. ' + AYUDA
      if (cmd.quantity === 1 && leerPendiente()?.tipo === 'produccion') return confirmarProduccion()
      if (cmd.quantity === 1 && leerPendiente()?.tipo === 'anular_produccion') {
        const p = leerPendiente()
        if (p?.tipo !== 'anular_produccion') return 'No hay nada pendiente. ' + AYUDA
        fijarPendiente(null)
        const r = await anularProduccion(p.produccionId)
        return `Anulada la producción de ${r.piezas} ${r.nombre}: stock devuelto.`
      }
      fijarPendiente(null)
      return 'Cancelado, no desconté nada.'
    case 'consultar_stock': {
      if (!cmd.ingredient) {
        const insumos = await db.insumos.orderBy('nombre').toArray()
        const crit = insumos.filter((i) => nivelDeStock(i.stock_actual, i.stock_minimo) !== 'ok')
        if (crit.length === 0) return 'Todo está por encima del mínimo. Buen nivel de stock.'
        const top = crit.slice(0, 5).map((c) => `${c.nombre}: ${c.stock_actual} ${c.unidad_base}`).join(', ')
        return `En alerta: ${top}${crit.length > 5 ? ` y ${crit.length - 5} más. Míralos en Inventario` : ''}.`
      }
      const ins = await insumoPorNombre(cmd.ingredient)
      const { consumo } = await consumoDiario(ins.id!)
      const dias = diasRestantes(ins.stock_actual, consumo)
      const dura = consumo <= 0 ? 'sin consumo registrado aún' : `te dura ≈ ${dias.toFixed(1)} días`
      return `${ins.nombre}: tienes ${ins.stock_actual} ${ins.unidad_base} (mínimo ${ins.stock_minimo}). ${dura}.`
    }
    case 'registrar_produccion': {
      const pid = await idProducto(cmd.product!)
      return pedirConfirmacion([{ productoId: pid, nombre: cmd.product!, piezas: cmd.quantity! }])
    }
    case 'registrar_entrada': {
      const ins = await insumoPorNombre(cmd.ingredient!)
      const u = unidadValida(cmd.unit, ins.unidad_base)
      await registrarEntrada(ins.id!, cmd.quantity!, u, cmd.quantity! < 0 ? 'salida' : 'entrada')
      const act = (await db.insumos.get(ins.id!))!
      return `Anotado. ${ins.nombre} ahora: ${redondeo(act.stock_actual)} ${act.unidad_base}.`
    }
    case 'leer_compras': {
      const lista = await calcularCompras()
      if (lista.length === 0) return 'Nada que comprar, todo abastecido.'
      const top = lista.slice(0, 5).map((s) => `${s.insumo_nombre}: ${s.a_comprar} ${s.unidad_base}`).join(', ')
      return `Debes comprar: ${top}${lista.length > 5 ? `. Y ${lista.length - 5} más en la pantalla Compras` : ''}.`
    }
    case 'agregar_receta_extra': {
      const pid = await idProducto(cmd.product!)
      const receta = await db.recetas.where('producto_id').equals(pid).first()
      if (!receta) return `Ese producto aún no tiene receta con rendimiento. Defínela primero en Recetas.`
      const ins = await insumoPorNombre(cmd.ingredient!)
      const u = unidadValida(cmd.unit, ins.unidad_base)
      await db.receta_detalle.add({
        receta_id: receta.id!, insumo_id: ins.id!, cantidad: cmd.quantity!,
        unidad: u, tipo: 'ingrediente', modo: 'por_unidad',
      })
      return `Agregado a ${cmd.product}: ${cmd.quantity} ${u} de ${ins.nombre} por unidad. Si era por lote, corrígelo en Recetas.`
    }
    case 'consultar_receta': {
      const pid = await idProducto(cmd.product!)
      const receta = await db.recetas.where('producto_id').equals(pid).first()
      if (!receta) return `Ese producto aún no tiene receta. Defínela primero en Recetas.`
      const dets = await db.receta_detalle.where('receta_id').equals(receta.id!).toArray()
      if (dets.length === 0) return `La receta de ${cmd.product} aún no tiene ingredientes.`
      const partes: string[] = []
      for (const d of dets) {
        const ins = await db.insumos.get(d.insumo_id)
        partes.push(`${d.cantidad} ${d.unidad} de ${ins?.nombre ?? 'insumo'}`)
      }
      return `${cmd.product} (rinde ${receta.rinde_piezas}): ${partes.join(', ')}.`
    }
    case 'consultar_produccion': {
      const pid = await idProducto(cmd.product!)
      let v
      try {
        v = await viabilidadProduccion(pid, cmd.quantity!)
      } catch {
        return `${cmd.product} aún no tiene receta con ingredientes. Defínela primero en Recetas.`
      }
      if (v.items.length === 0) return `Ese producto aún no tiene receta con ingredientes.`
      const lineas = v.items.map((i) => {
        const nec = fmtCant(i.necesario, i.unidad_base)
        const disp = fmtCant(i.disponible, i.unidad_base)
        const estado = i.suficiente ? 'suficiente' : `faltan ${fmtCant(i.faltante, i.unidad_base)}`
        return `${i.insumo_nombre}: ${nec} de ${disp} (${estado})`
      })
      const cap = v.capacidadMaxima == null ? '' : ` Capacidad máxima: ${v.capacidadMaxima}.`
      const veredicto = v.viable ? 'Sí alcanza.' : 'No alcanza.'
      return `Para ${cmd.quantity} ${cmd.product}: ${lineas.join(', ')}.${cap} ${veredicto}`
    }
    case 'ajustar_inventario': {
      const ins = await insumoPorNombre(cmd.ingredient!)
      const u = unidadValida(cmd.unit, ins.unidad_base)
      await ajustarStock(ins.id!, cmd.quantity!, u)
      const act = (await db.insumos.get(ins.id!))!
      return `Ajustado. ${ins.nombre} ahora: ${redondeo(act.stock_actual)} ${act.unidad_base}.`
    }
    case 'consultar_producciones': {
      const base = new Date()
      if (cmd.product === 'ayer') base.setDate(base.getDate() - 1)
      const pref = `${base.getFullYear()}-${String(base.getMonth() + 1).padStart(2, '0')}-${String(base.getDate()).padStart(2, '0')}`
      const prods = (await db.producciones.orderBy('fecha_hora').reverse().toArray()).filter((p) => p.fecha_hora.startsWith(pref))
      if (prods.length === 0) return cmd.product === 'ayer' ? 'Ayer no hubo producciones.' : 'Hoy no hay producciones todavía.'
      const partes: string[] = []
      for (const p of prods.slice(0, 8)) {
        const prod = await db.productos.get(p.producto_id)
        partes.push(`${p.cantidad} ${prod?.nombre ?? 'producto'}`)
      }
      const cuando = cmd.product === 'ayer' ? 'Ayer' : 'Hoy'
      return `${cuando}: ${partes.join(', ')}.${prods.length > 8 ? ' Y más en Historial.' : ''}`
    }
    case 'crear_producto': {
      const existe = await db.productos.where('nombre').equals(normalizar(cmd.product!)).first()
        ?? (await db.productos.toArray()).find((x) => normalizar(x.nombre) === normalizar(cmd.product!))
      if (existe) return `El producto "${existe.nombre}" ya existe.`
      await db.productos.add({ nombre: cmd.product!, metodo: 'otro', prod_diaria_est: null })
      return `Creado el producto ${cmd.product}. Define su receta en Recetas.`
    }
    case 'crear_insumo': {
      const ins = (await db.insumos.toArray()).find((x) => normalizar(x.nombre) === normalizar(cmd.ingredient!))
      if (ins) return `El insumo "${ins.nombre}" ya existe.`
      const u = unidadValida(cmd.unit, cmd.unit ?? 'unid')
      await db.insumos.add({
        nombre: cmd.ingredient!, unidad_base: u as never, stock_actual: 0,
        stock_minimo: 0, stock_objetivo: 0, dias_compra_frecuencia: 7, es_aprox: false,
      })
      return `Creado el insumo ${cmd.ingredient} (${u}).`
    }
    case 'crear_receta': {
      const pid = await idProducto(cmd.product!)
      const ya = await db.recetas.where('producto_id').equals(pid).first()
      if (ya) return `${cmd.product} ya tiene receta. Mírala en Recetas.`
      await db.recetas.add({ producto_id: pid, rinde_piezas: cmd.quantity!, es_estimada: false })
      return `Creada la receta de ${cmd.product} para ${cmd.quantity} piezas. Agrégale ingredientes.`
    }
    case 'modificar_receta': {
      const pid = await idProducto(cmd.product!)
      const receta = await db.recetas.where('producto_id').equals(pid).first()
      if (!receta) return `Ese producto aún no tiene receta.`
      const ins = await insumoPorNombre(cmd.ingredient!)
      const det = (await db.receta_detalle.where('receta_id').equals(receta.id!).toArray()).find((d) => d.insumo_id === ins.id)
      if (!det) return `${ins.nombre} no está en la receta de ${cmd.product}.`
      if (cmd.quantity == null) {
        await db.receta_detalle.delete(det.id!)
        return `Quitado ${ins.nombre} de ${cmd.product}.`
      }
      const u = unidadValida(cmd.unit, ins.unidad_base)
      await db.receta_detalle.update(det.id!, { cantidad: cmd.quantity, unidad: u })
      return `Actualizado ${ins.nombre} en ${cmd.product}: ${cmd.quantity} ${u}.`
    }
    case 'agregar_a_compras': {
      const ins = await insumoPorNombre(cmd.ingredient!)
      const lista = await calcularCompras()
      const ya = lista.find((s) => s.insumo_id === ins.id)
      if (ya) return `Ya está en tu lista: ${ins.nombre}, ${ya.a_comprar} ${ya.unidad_base}.`
      return `Todavía no hace falta (tienes ${ins.stock_actual} ${ins.unidad_base}). Aparece sola cuando baje el stock.`
    }
    case 'borrar_receta': {
      const pid = await idProducto(cmd.product!)
      const receta = await db.recetas.where('producto_id').equals(pid).first()
      if (!receta) return `${cmd.product} no tiene receta para borrar.`
      const n = await db.receta_detalle.where('receta_id').equals(receta.id!).count()
      await db.receta_detalle.where('receta_id').equals(receta.id!).delete()
      await db.recetas.delete(receta.id!)
      return `Borrada la receta de ${cmd.product} (${n} ingrediente(s)).`
    }
    case 'anular_produccion': {
      let prod: { id?: number; producto_id: number; cantidad: number; fecha_hora: string } | undefined
      if (cmd.product && cmd.product !== 'hoy' && cmd.product !== 'ayer') {
        const pid = await idProducto(cmd.product)
        const todas = await db.producciones.where('producto_id').equals(pid).toArray()
        prod = todas.sort((a, b) => b.id! - a.id!)[0]
        if (!prod) return `No hay producciones de ${cmd.product} para anular.`
      } else {
        const todas = await db.producciones.orderBy('id').reverse().toArray()
        prod = todas[0]
        if (!prod) return 'No hay producciones para anular.'
      }
      const nombre = (await db.productos.get(prod.producto_id))?.nombre ?? 'producto'
      fijarPendiente({ tipo: 'anular_produccion', produccionId: prod.id!, nombre, piezas: prod.cantidad })
      return `¿Anulo la producción de ${prod.cantidad} ${nombre}? Di sí para devolver los insumos.`
    }
  }
  return AYUDA
}

/** Muestra cantidades chicas en gramos (600 g en vez de 0.6 kg). */
function fmtCant(valor: number, unidadBase: string): string {
  const v = redondeo(valor)
  if (unidadBase === 'kg' && v > 0 && v < 1) return `${redondeo(v * 1000)} g`
  return `${v} ${unidadBase}`
}

async function resolverElegir(texto: string): Promise<string> {
  const p = leerPendiente()
  if (p?.tipo !== 'elegir') return 'Sin opciones pendientes.'
  const norm = normalizar(texto)
  const { opciones, base } = p
  // "la primera", "el segundo", "1", "uno"
  const orden = ['primer', 'segund', 'tercer', 'cuart', 'quint']
  let elegido: Entidad | undefined
  const num = Number(norm)
  if (Number.isInteger(num) && num >= 1 && num <= opciones.length) {
    elegido = opciones[num - 1]
  } else {
    const idx = orden.findIndex((o) => norm.includes(o))
    if (idx >= 0 && opciones[idx]) elegido = opciones[idx]
    else {
      const porNombre = opciones.find((o) => normalizar(o.nombre) === norm || normalizar(o.nombre).includes(norm) || norm.includes(normalizar(o.nombre)))
      if (porNombre) elegido = porNombre
    }
  }
  if (!elegido) {
    return `Dime cuál: ${opciones.map((o, i) => `${i + 1}) ${o.nombre}`).join(', ')}.`
  }
  fijarPendiente(null)
  // Completa el comando base con la entidad elegida
  if (base.intent === 'registrar_produccion') {
    return pedirConfirmacion([{ productoId: elegido.id, nombre: elegido.nombre, piezas: base.quantity! }])
  }
  const completo: ParsedCommand = { ...base, confidence: 0.8 }
  if (base.intent === 'consultar_stock') completo.ingredient = elegido.nombre
  else if (base.intent === 'registrar_entrada') completo.ingredient = elegido.nombre
  else if (base.intent === 'agregar_receta_extra') {
    if (!base.product) completo.product = elegido.nombre
    else completo.ingredient = elegido.nombre
  }
  return ejecutarComando(completo)
}

/** Ejecuta comandos ya decididos (IA o reglas): corre todos en orden;
 *  las producciones se confirman juntas al final. */
async function ejecutarComandos(comandos: ParsedCommand[]): Promise<string> {
  const prods = comandos.filter((c) => c.intent === 'registrar_produccion')
  const otros = comandos.filter((c) => c.intent !== 'registrar_produccion')
  const partes: string[] = []
  for (const c of otros) partes.push(await ejecutarComando(c))
  if (prods.length > 0) {
    const items = []
    for (const p of prods) {
      items.push({ productoId: await idProducto(p.product!), nombre: p.product!, piezas: p.quantity! })
    }
    partes.push(await pedirConfirmacion(items))
  }
  if (partes.length === 0) return AYUDA
  return partes.join('\n')
}

/** Traduce el resultado del parser de reglas a ejecución. */
async function ejecutarParseo(res: ResultadoParse): Promise<string> {
  if (res.error === 'aclarar' && res.opciones && res.pendienteBase) {
    fijarPendiente({ tipo: 'elegir', opciones: res.opciones, base: res.pendienteBase })
    return `Hay varias coincidencias: ${res.opciones.map((o, i) => `${i + 1}) ${o.nombre}`).join(', ')}. ¿Cuál?`
  }
  if (res.error) {
    fijarPendiente(null)
    return res.error
  }
  return ejecutarComandos(res.comandos)
}

/** Tope para la IA como respaldo: si tarda, null y responden las reglas. */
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

export async function procesar(texto: string, historial: Turno[] = []): Promise<Respuesta> {
  try {
    // 0) Setup con IA: si está activo, es dueño de la conversación.
    const setup = await procesarSetup(texto)
    if (setup !== null) {
      trazar('setup', { frase: texto, nota: 'flujo de configuración' })
      return { texto: setup }
    }
    const p = leerPendiente()
    // Aclaración pendiente tiene prioridad (salvo "no", que cancela)
    if (p?.tipo === 'elegir' && !/^(no|cancela)/i.test(texto.trim())) {
      trazar('pendiente', { frase: texto, nota: `${p.tipo} → reglas` })
      return { texto: await resolverElegir(texto) }
    }
    // 1) Piloto presentación: Ollama del PC primero (sin pendiente).
    // Si el PC no responde, se sigue con lo de siempre sin que se note.
    if (!p) {
      const rem = await decidirRemoto(texto, historial)
      if (rem?.tipo === 'texto') return { texto: rem.texto }
      if (rem?.tipo === 'comandos') return { texto: await ejecutarComandos(rem.comandos) }
    }
    // 2) Parser de reglas (rápido y preciso). Si entiende o da un error
    // específico, se respeta. La IA solo entra cuando las reglas no
    // entienden nada: el 0.6B es buen respaldo, mal titular.
    const res = await parse(texto)
    const reglasResuelven =
      res.comandos.length > 0 || res.error === 'aclarar' || (res.error !== undefined && !res.error.startsWith('No entendí. Prueba'))
    if (reglasResuelven) {
      trazar('reglas', {
        frase: texto,
        decision: res.comandos,
        nota: res.error ? `error: ${res.error}` : 'el parser de reglas resolvió',
      })
      return { texto: await ejecutarParseo(res) }
    }
    // 3) IA local como respaldo para lo que las reglas no cubren, con tope
    // de 25 s: una espera larga para terminar sin entender es peor UX.
    // (decidirIA devuelve null si hay pendiente o si está desactivada)
    const ia = await conTope(decidirIA(texto, historial), 25_000)
    if (ia?.tipo === 'texto') return { texto: ia.texto }
    if (ia?.tipo === 'comandos') return { texto: await ejecutarComandos(ia.comandos) }
    // 4) Ni piloto, ni reglas ni IA: el mensaje de ayuda de las reglas
    trazar('reglas', { frase: texto, nota: 'nadie entendió; mensaje de ayuda' })
    return { texto: await ejecutarParseo(res) }
  } catch (e) {
    return { texto: e instanceof Error ? e.message : 'Ocurrió un error procesando tu mensaje.' }
  }
}
