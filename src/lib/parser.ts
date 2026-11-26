/**
 * Parser local Jarvis → ParsedCommand (Reporte §15-17).
 * Orden: exacta → normalización → alias → substring → fuzzy → aclarar.
 */
import { db } from './db'
import type { Intent, ParsedCommand } from './intent'
import { UNIDAD_SINONIMOS, leerCantidad, levenshtein, normalizar } from './numeros'

export interface Entidad {
  tipo: 'producto' | 'insumo'
  id: number
  nombre: string
}

export interface ResultadoParse {
  comandos: ParsedCommand[]
  error?: string
  opciones?: Entidad[]
  pendienteBase?: ParsedCommand
}

interface Cat {
  id: number
  norm: string
}

async function catalogo(tipo: 'producto' | 'insumo'): Promise<{ items: Cat[]; porId: Map<number, string> }> {
  const tabla = tipo === 'producto' ? db.productos : db.insumos
  const todos = await tabla.toArray()
  const items = todos.map((t) => ({ id: t.id!, norm: normalizar(t.nombre) }))
  const porId = new Map(todos.map((t) => [t.id!, t.nombre]))
  return { items, porId }
}

/** 1 exacta · 2 alias · 3 substring · 4 fuzzy≤2 — o candidatos para aclarar. */
export async function resolverEntidad(
  nombre: string,
  tipo: 'producto' | 'insumo',
): Promise<{ entidad?: Entidad; opciones?: Entidad[]; error?: string }> {
  const norm = normalizar(nombre)
  if (!norm) return { error: `No entendí ${tipo === 'producto' ? 'el producto' : 'el insumo'}` }
  const { items, porId } = await catalogo(tipo)

  const exacta = items.find((i) => i.norm === norm)
  if (exacta) return { entidad: { tipo, id: exacta.id, nombre: porId.get(exacta.id)! } }

  // singular/plural simple: "alfajores" ↔ "alfajor"
  const sing = norm.endsWith('es') ? norm.slice(0, -2) : norm.endsWith('s') ? norm.slice(0, -1) : norm
  const porSing = items.find((i) => {
    const s = i.norm.endsWith('es') ? i.norm.slice(0, -2) : i.norm.endsWith('s') ? i.norm.slice(0, -1) : i.norm
    return s === sing
  })
  if (porSing) return { entidad: { tipo, id: porSing.id, nombre: porId.get(porSing.id)! } }

  const alias = await db.aliases.where({ entidad_tipo: tipo }).toArray()
  const porAlias = alias.find((a) => normalizar(a.texto) === norm)
  if (porAlias) {
    const nombreReal = porId.get(porAlias.entidad_id)
    if (nombreReal) return { entidad: { tipo, id: porAlias.entidad_id, nombre: nombreReal } }
  }

  const parciales = items.filter((i) => i.norm.includes(norm) || norm.includes(i.norm))
  if (parciales.length === 1) {
    // Ojo: un fuzzy cercano manda sobre substring ("empanadas de queso"
    // es "Empanada de queso", no el genérico "empanadas").
    const cerca = items.filter((i) => levenshtein(norm, i.norm) <= 2)
    if (cerca.length === 1) {
      return { entidad: { tipo, id: cerca[0].id, nombre: porId.get(cerca[0].id)! } }
    }
    return { entidad: { tipo, id: parciales[0].id, nombre: porId.get(parciales[0].id)! } }
  }
  if (parciales.length > 1) {
    return {
      opciones: parciales.map((p) => ({ tipo, id: p.id, nombre: porId.get(p.id)! })),
    }
  }

  let mejor: Cat | null = null
  let mejorD = 3
  for (const i of items) {
    const d = levenshtein(norm, i.norm)
    if (d < mejorD) {
      mejorD = d
      mejor = i
    }
  }
  if (mejor) return { entidad: { tipo, id: mejor.id, nombre: porId.get(mejor.id)! } }
  return { error: `No conozco "${nombre}". Agrégalo primero en Inventario o Recetas` }
}

const cmd = (partial: Partial<ParsedCommand> & { intent: Intent }): ParsedCommand => ({
  confidence: 1,
  ...partial,
})

/** "30 alfajores y 20 empanadas" → segmentos si cada parte trae cantidad. */
function segmentosMulti(texto: string): string[] | null {
  if (!texto.includes(' y ')) return null
  const partes = texto.split(' y ')
  if (partes.every((p) => /\d|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|doce|docena|veinte|treinta|cuarenta|cincuenta/.test(p))) {
    return partes
  }
  return null
}

export async function parse(texto: string): Promise<ResultadoParse> {
  const norm = normalizar(texto)

  // 1. confirmación (el ejecutor la consume solo si hay pendiente)
  if (/^(si|sip|confirmo|dale|de una|ok|vale|ya|correcto)$/.test(norm)) {
    return { comandos: [cmd({ intent: 'confirmacion', quantity: 1 })] }
  }
  if (/^(no|cancela|cancelalo|mejor no|no gracias|espera)$/.test(norm)) {
    return { comandos: [cmd({ intent: 'confirmacion', quantity: 0 })] }
  }

  // 2. ayuda
  if (/que puedes hacer|ayuda|como te uso|como funcionas|repite|no entendi/.test(norm)) {
    return { comandos: [cmd({ intent: 'ayuda' })] }
  }

  // 2b. presentación: Bavi responde a su nombre
  if (/como te llamas|cual es tu nombre|quien eres|tu nombre|te llamas|eres bavi|llamas bavi/.test(norm)) {
    return { comandos: [cmd({ intent: 'presentacion' })] }
  }

  // 3. lista de compras
  if (/lista de compras?|que (debo|tengo que|hay que) comprar|que comprar|que me falta comprar/.test(norm)) {
    return { comandos: [cmd({ intent: 'leer_compras' })] }
  }

  // 4. stock: general o de un insumo
  if (/que me falta|que se esta acabando|como estoy de/.test(norm) && !/comprar/.test(norm)) {
    return { comandos: [cmd({ intent: 'consultar_stock' })] }
  }
  let m = norm.match(/^(cuanto|cuanta|cuantos|cuantas)\s+(.+?)\s+(me queda|me quedan|tengo|hay|queda|quedan|resta|restan)$/)
  if (!m) {
    m = norm.match(/^(tengo|hay)\s+(.+?)\s+de\s+(.+)$/)
    if (m) m = [m[0], 'cuanto', m[3], 'tengo']
  }
  if (m) {
    const r = await resolverEntidad(m[2], 'insumo')
    if (r.entidad) return { comandos: [cmd({ intent: 'consultar_stock', ingredient: r.entidad.nombre, confidence: 0.9 })] }
    if (r.opciones) {
      return { comandos: [], error: 'aclarar', opciones: r.opciones, pendienteBase: cmd({ intent: 'consultar_stock' }) }
    }
    return { comandos: [], error: r.error }
  }

  // 5. agregar a receta: "a [producto] agrégale [cant unidad de] [insumo]"
  if (/agregale|anadele|sumale|ponle|agrega a/.test(norm)) {
    const mRec = norm.match(/^(?:a|para)\s+(?:la receta de\s+|el\s+|la\s+)?(.+?)\s+(agregale|anadele|sumale|ponle|agrega)\s+(.+)$/)
    if (mRec) {
      const rProd = await resolverEntidad(mRec[1], 'producto')
      if (!rProd.entidad) {
        return { comandos: [], error: rProd.error ?? 'aclarar', opciones: rProd.opciones, pendienteBase: cmd({ intent: 'agregar_receta_extra' }) }
      }
      const resto = mRec[3].split(' ').filter(Boolean)
      const cant = leerCantidad(resto)
      if (!cant) return { comandos: [], error: `No entendí la cantidad en "${mRec[3]}"` }
      let unit: string | undefined
      let rr = cant.resto
      if (rr[0] && UNIDAD_SINONIMOS[rr[0]]) {
        unit = UNIDAD_SINONIMOS[rr[0]]
        rr = rr.slice(1)
      }
      if (rr[0] === 'de') rr = rr.slice(1)
      const rIns = await resolverEntidad(rr.join(' '), 'insumo')
      if (!rIns.entidad) {
        return { comandos: [], error: rIns.error ?? 'aclarar', opciones: rIns.opciones, pendienteBase: cmd({ intent: 'agregar_receta_extra', product: rProd.entidad.nombre, quantity: cant.valor, unit }) }
      }
      return {
        comandos: [cmd({ intent: 'agregar_receta_extra', product: rProd.entidad.nombre, ingredient: rIns.entidad.nombre, quantity: cant.valor, unit, confidence: 0.85 })],
      }
    }
  }

  // 6. producción (con o sin "y" múltiple)
  const mProd = norm.match(/^(hoy\s+)?(hice|hicimos|prepare|preparamos|produje|registra|anota|anotame|suma a produccion)\s+(.+)$/)
  if (mProd) {
    const cuerpo = mProd[3]
    const segs = segmentosMulti(cuerpo) ?? [cuerpo]
    const comandos: ParsedCommand[] = []
    for (const seg of segs) {
      const toks = seg.split(' ').filter(Boolean)
      const cant = leerCantidad(toks)
      if (!cant) return { comandos: [], error: `No entendí la cantidad en "${seg}"` }
      let nombre = cant.resto.join(' ')
      // quita coletillas temporales
      nombre = nombre.replace(/\s+(hoy|ayer|en la manana|en la tarde)$/, '')
      const r = await resolverEntidad(nombre, 'producto')
      if (r.entidad) {
        comandos.push(cmd({ intent: 'registrar_produccion', product: r.entidad.nombre, quantity: cant.valor, confidence: 0.9 }))
      } else if (r.opciones) {
        return { comandos: [], error: 'aclarar', opciones: r.opciones, pendienteBase: cmd({ intent: 'registrar_produccion', quantity: cant.valor }) }
      } else {
        // ¿quiso decir entrada? si hay unidad, reintenta como entrada
        return { comandos: [], error: r.error }
      }
    }
    return { comandos }
  }

  // 6b. agregar a lista manual ("pon queso a la lista"): ANTES de entradas
  // porque "agrega/anota" son verbos de entrada y si no, nunca llega aquí.
  const mLista = norm.match(/^(anota|agrega|pon)\s+(.+?)\s+a\s+la\s+lista(?:\s+de\s+compras)?$/)
  if (mLista) {
    const r = await resolverEntidad(mLista[2], 'insumo')
    if (!r.entidad) {
      if (r.opciones) return { comandos: [], error: 'aclarar', opciones: r.opciones, pendienteBase: cmd({ intent: 'agregar_a_compras' }) }
      return { comandos: [], error: r.error }
    }
    return { comandos: [cmd({ intent: 'agregar_a_compras', ingredient: r.entidad.nombre, confidence: 0.9 })] }
  }

  // 7. entradas: compré / agrega / suma + cantidad + [unidad] + [de] + insumo
  const mEnt = norm.match(/^(ya\s+)?(compre|compramos|agrega|agregame|suma|sumale|anota|anotame|resta|quitale)\s+(.+)$/)
  if (mEnt) {
    const verbo = mEnt[2]
    const toks = mEnt[3].split(' ').filter(Boolean)
    const cant = leerCantidad(toks)
    if (!cant) return { comandos: [], error: `No entendí la cantidad en "${mEnt[3]}"` }
    let signo = 1
    if (verbo === 'resta' || verbo === 'quitale') signo = -1
    let rr = cant.resto
    let unit: string | undefined
    if (rr[0] && UNIDAD_SINONIMOS[rr[0]]) {
      unit = UNIDAD_SINONIMOS[rr[0]]
      rr = rr.slice(1)
    }
    if (rr[0] === 'de') rr = rr.slice(1)
    const r = await resolverEntidad(rr.join(' '), 'insumo')
    if (r.entidad) {
      return {
        comandos: [cmd({
          intent: 'registrar_entrada',
          ingredient: r.entidad.nombre,
          quantity: signo * cant.valor,
          unit,
          confidence: unit ? 0.9 : 0.7,
        })],
      }
    }
    if (r.opciones) {
      return { comandos: [], error: 'aclarar', opciones: r.opciones, pendienteBase: cmd({ intent: 'registrar_entrada', quantity: signo * cant.valor, unit }) }
    }
    return { comandos: [], error: r.error }
  }

  // 8. receta: "qué lleva / cómo se hace / receta de X"
  const mRec2 = norm.match(/^(qué lleva|que lleva|cómo se hace|como se hace|receta de(?:l)?|cuáles son los ingredientes de|cuales son los ingredientes de|ingredientes de)\s+(.+)$/)
  if (mRec2) {
    const r = await resolverEntidad(mRec2[2], 'producto')
    if (r.entidad) return { comandos: [cmd({ intent: 'consultar_receta', product: r.entidad.nombre, confidence: 0.9 })] }
    if (r.opciones) {
      return { comandos: [], error: 'aclarar', opciones: r.opciones, pendienteBase: cmd({ intent: 'consultar_receta' }) }
    }
    return { comandos: [], error: r.error }
  }

  // 9. viabilidad: "quiero hacer 60 X / ¿puedo hacer 30? / ¿me alcanza para...?"
  const mVia = norm.match(/^(quiero hacer|puedo hacer|me alcanza para|me alcanzan para|alcanza para|calcula para)\s+(.+)$/)
  if (mVia) {
    const toks = mVia[2].split(' ').filter(Boolean)
    const cant = leerCantidad(toks)
    if (!cant) return { comandos: [], error: '¿Cuántas piezas? Di por ejemplo "quiero hacer 60 alfajores".' }
    const r = await resolverEntidad(cant.resto.join(' '), 'producto')
    if (r.entidad) {
      return { comandos: [cmd({ intent: 'consultar_produccion', product: r.entidad.nombre, quantity: cant.valor, confidence: 0.9 })] }
    }
    if (r.opciones) {
      return { comandos: [], error: 'aclarar', opciones: r.opciones, pendienteBase: cmd({ intent: 'consultar_produccion', quantity: cant.valor }) }
    }
    return { comandos: [], error: r.error }
  }

  // 10. ajuste: "deja la harina en 5 kilos"
  const mAju = norm.match(/^(deja|pon|fija|ajusta|corrige|ponle)\s+(.+?)\s+en\s+(.+)$/)
  if (mAju) {
    const r = await resolverEntidad(mAju[2], 'insumo')
    if (!r.entidad) {
      if (r.opciones) {
        return { comandos: [], error: 'aclarar', opciones: r.opciones, pendienteBase: cmd({ intent: 'ajustar_inventario' }) }
      }
      return { comandos: [], error: r.error }
    }
    const toks = mAju[3].split(' ').filter(Boolean)
    const cant = leerCantidad(toks)
    if (!cant) return { comandos: [], error: `No entendí la cantidad en "${mAju[3]}"` }
    let unit: string | undefined
    let rr = cant.resto
    if (rr[0] && UNIDAD_SINONIMOS[rr[0]]) {
      unit = UNIDAD_SINONIMOS[rr[0]]
      rr = rr.slice(1)
    }
    return { comandos: [cmd({ intent: 'ajustar_inventario', ingredient: r.entidad.nombre, quantity: cant.valor, unit, confidence: unit ? 0.9 : 0.7 })] }
  }

  // 11. historial: "qué hice hoy / qué produje ayer"
  const mHist = norm.match(/^(qué hice|que hice|qué produje|que produje|producción de hoy|produccion de hoy)( hoy| ayer)?$/)
  if (mHist) {
    const cuando = /ayer/.test(mHist[2] ?? '') ? 'ayer' : 'hoy'
    return { comandos: [cmd({ intent: 'consultar_producciones', product: cuando, confidence: 0.85 })] }
  }

  // 12. crear receta / insumo / producto (en ese orden: lo específico primero)
  const mCrearR = norm.match(/^(crea la receta de|nueva receta de|crea receta)\s+(.+?)(?:\s+para\s+(.+))?$/)
  if (mCrearR) {
    const r = await resolverEntidad(mCrearR[2], 'producto')
    if (!r.entidad) {
      if (r.opciones) return { comandos: [], error: 'aclarar', opciones: r.opciones, pendienteBase: cmd({ intent: 'crear_receta' }) }
      return { comandos: [], error: r.error }
    }
    if (!mCrearR[3]) {
      return { comandos: [], error: `¿Para cuántas piezas rinde? Di por ejemplo "crea la receta de ${r.entidad.nombre} para 20".` }
    }
    const cant = leerCantidad(mCrearR[3].split(' ').filter(Boolean))
    if (!cant) return { comandos: [], error: `No entendí el rendimiento en "${mCrearR[3]}"` }
    return { comandos: [cmd({ intent: 'crear_receta', product: r.entidad.nombre, quantity: cant.valor, confidence: 0.9 })] }
  }
  const mCrearI = norm.match(/^(crea el insumo|crea insumo|nuevo insumo|registra el insumo)\s+(.+)$/)
  if (mCrearI) {
    const partes = mCrearI[2].split(/\s+en\s+/)
    const r = await resolverEntidad(partes[0], 'insumo')
    if (r.entidad) return { comandos: [], error: `El insumo "${r.entidad.nombre}" ya existe.` }
    let unit: string | undefined
    if (partes[1]) {
      const u = UNIDAD_SINONIMOS[partes[1].trim().split(' ')[0]]
      if (!u) return { comandos: [], error: `Unidad no válida: "${partes[1]}". Usa g, kg, ml, L, unid o garrafa.` }
      unit = u
    }
    if (r.opciones) {
      return { comandos: [], error: 'aclarar', opciones: r.opciones, pendienteBase: cmd({ intent: 'crear_insumo', unit }) }
    }
    if (!unit) return { comandos: [], error: '¿En qué unidad? Di por ejemplo "crea harina en kilos".' }
    return { comandos: [cmd({ intent: 'crear_insumo', ingredient: partes[0].trim(), unit, confidence: 0.85 })] }
  }
  const mCrearP = norm.match(/^(crea el producto|crea producto|nuevo producto|registra el producto)\s+(.+)$/)
  if (mCrearP) {
    const r = await resolverEntidad(mCrearP[2], 'producto')
    if (r.entidad) return { comandos: [], error: `El producto "${r.entidad.nombre}" ya existe.` }
    if (r.opciones) {
      return { comandos: [], error: 'aclarar', opciones: r.opciones, pendienteBase: cmd({ intent: 'crear_producto' }) }
    }
    return { comandos: [cmd({ intent: 'crear_producto', product: mCrearP[2].trim(), confidence: 0.85 })] }
  }

  // 13. borrar receta: "borra la receta del alfajor" (antes de modificar,
  // porque "borra" también abre esa rama y la receta no es un insumo)
  const mBorrarR = norm.match(/^(borra|elimina)\s+(la\s+receta\s+de(?:l)?|receta\s+de(?:l)?|receta)\s+(.+)$/)
  if (mBorrarR) {
    const r = await resolverEntidad(mBorrarR[3], 'producto')
    if (!r.entidad) {
      if (r.opciones) return { comandos: [], error: 'aclarar', opciones: r.opciones, pendienteBase: cmd({ intent: 'borrar_receta' }) }
      return { comandos: [], error: r.error }
    }
    return { comandos: [cmd({ intent: 'borrar_receta', product: r.entidad.nombre, confidence: 0.9 })] }
  }

  // 14. anular producción: "borra la última producción" o "anula la de pan"
  const mAnular = norm.match(/^(borra|anula|elimina|cancela)\s+(la\s+)?(última|ultima)\s+producci[oó]n$/)
  if (mAnular) {
    return { comandos: [cmd({ intent: 'anular_produccion', confidence: 0.9 })] }
  }
  const mAnularP = norm.match(/^(borra|anula|elimina)\s+la\s+producci[oó]n\s+de\s+(.+)$/)
  if (mAnularP) {
    const r = await resolverEntidad(mAnularP[2], 'producto')
    if (!r.entidad) {
      if (r.opciones) return { comandos: [], error: 'aclarar', opciones: r.opciones, pendienteBase: cmd({ intent: 'anular_produccion' }) }
      return { comandos: [], error: r.error }
    }
    return { comandos: [cmd({ intent: 'anular_produccion', product: r.entidad.nombre, confidence: 0.9 })] }
  }

  // 15. modificar receta: quitar ("quita azúcar del alfajor") o cambiar ("cambia harina a 2 kilos en alfajor")
  const mQuitar = norm.match(/^(quita|saca|elimina|borra)\s+(.+?)\s+(?:del|de la|de)\s+(.+)$/)
  if (mQuitar) {
    const rProd = await resolverEntidad(mQuitar[3], 'producto')
    if (!rProd.entidad) {
      if (rProd.opciones) return { comandos: [], error: 'aclarar', opciones: rProd.opciones, pendienteBase: cmd({ intent: 'modificar_receta' }) }
      return { comandos: [], error: rProd.error }
    }
    const rIns = await resolverEntidad(mQuitar[2], 'insumo')
    if (!rIns.entidad) {
      if (rIns.opciones) {
        return { comandos: [], error: 'aclarar', opciones: rIns.opciones, pendienteBase: cmd({ intent: 'modificar_receta', product: rProd.entidad.nombre }) }
      }
      return { comandos: [], error: rIns.error }
    }
    return { comandos: [cmd({ intent: 'modificar_receta', product: rProd.entidad.nombre, ingredient: rIns.entidad.nombre, confidence: 0.9 })] }
  }
  const mCambiar = norm.match(/^(cambia|pon|actualiza)\s+(.+?)\s+a\s+(.+?)\s+en\s+(.+)$/)
  if (mCambiar) {
    const rProd = await resolverEntidad(mCambiar[4], 'producto')
    if (!rProd.entidad) {
      if (rProd.opciones) return { comandos: [], error: 'aclarar', opciones: rProd.opciones, pendienteBase: cmd({ intent: 'modificar_receta' }) }
      return { comandos: [], error: rProd.error }
    }
    const rIns = await resolverEntidad(mCambiar[2], 'insumo')
    if (!rIns.entidad) {
      if (rIns.opciones) {
        return { comandos: [], error: 'aclarar', opciones: rIns.opciones, pendienteBase: cmd({ intent: 'modificar_receta', product: rProd.entidad.nombre }) }
      }
      return { comandos: [], error: rIns.error }
    }
    const toks = mCambiar[3].split(' ').filter(Boolean)
    const cant = leerCantidad(toks)
    if (!cant) return { comandos: [], error: `No entendí la cantidad en "${mCambiar[3]}"` }
    let unit: string | undefined
    let rr = cant.resto
    if (rr[0] && UNIDAD_SINONIMOS[rr[0]]) {
      unit = UNIDAD_SINONIMOS[rr[0]]
      rr = rr.slice(1)
    }
    return {
      comandos: [cmd({ intent: 'modificar_receta', product: rProd.entidad.nombre, ingredient: rIns.entidad.nombre, quantity: cant.valor, unit, confidence: 0.9 })],
    }
  }

  // 16. saludos (solo cortesía, nada más): la IA los repite en eco,
  // así que se resuelven aquí con la ayuda. Va al final para no robar
  // patrones ("hola, cuánta harina me queda" sigue yendo a stock).
  const saludo = '(hola|buenas|buenos dias|buenas tardes|buenas noches|adios|hasta luego|nos vemos|gracias|de nada)'
  if (new RegExp(`^${saludo}(\\s+${saludo})*$`).test(norm)) {
    return { comandos: [cmd({ intent: 'ayuda' })] }
  }

  return {
    comandos: [],
    error: 'No entendí. Prueba "qué me falta", "hoy hice 30 alfajores" o "ya compré 2 kilos de harina"',
  }
}
