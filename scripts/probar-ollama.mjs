/**
 * Prueba el piloto "IA potente" (Ollama del PC por USB) en el teléfono.
 * 1) activa el reverse USB, 2) verifica Ollama desde el teléfono,
 * 3) enciende el piloto, calienta el modelo y corre 7 frases,
 * 4) apaga el piloto y limpia. La base de prueba se siembra y se borra.
 *
 * Requisitos: cable USB, Ollama corriendo en el PC, app abierta.
 * Uso: node scripts/probar-ollama.mjs
 */
import { execFileSync } from 'node:child_process'
import { conectar } from './lib/cdp.mjs'

const ADB = 'C:/Users/ASUS/Android/Sdk/platform-tools/adb.exe'
const SERIE = '82abbbb8'

const resultados = []
function ok(nombre, detalle = '') {
  resultados.push({ bien: true, nombre, detalle })
  console.log(`  ok   ${nombre}${detalle ? ` — ${detalle}` : ''}`)
}
function fallo(nombre, detalle) {
  resultados.push({ bien: false, nombre, detalle })
  console.log(`  FALLO ${nombre} — ${detalle}`)
}

function adb(...args) {
  return execFileSync(ADB, args, { encoding: 'utf8', maxBuffer: 1 << 26 }).replace(/\r/g, '')
}

const G = 'window.__bakedvis'
let evaluar
let cerrar

async function main() {
  // 1) reverse USB hacia el Ollama del PC
  adb('-s', SERIE, 'reverse', 'tcp:11434', 'tcp:11434')
  const lista = adb('-s', SERIE, 'reverse', '--list')
  if (!lista.includes('tcp:11434')) throw new Error('no se pudo activar adb reverse')
  ok('adb reverse tcp:11434 activo')

  // 2) Ollama visible desde el teléfono
  const { evaluar: ev, cerrar: cl } = await conectar()
  evaluar = ev
  cerrar = cl
  const ver = await evaluar(
    `fetch('http://127.0.0.1:11434/api/version').then(r => r.json()).then(j => j.version).catch(e => 'ERROR:' + e.message)`,
  )
  if (String(ver).startsWith('ERROR')) throw new Error(`el teléfono no ve Ollama: ${ver}`)
  ok('Ollama alcanzable desde el teléfono', `v${ver}`)

  // 3) piloto encendido + IA local permitida (modo reglas la apaga en silencio)
  await evaluar(`${G}.db.config.put({ key: 'ollama_modo', value: 'presentacion' })`)
  await evaluar(`${G}.db.config.where('key').equals('cerebro').delete()`)
  await evaluar(`${G}.db.config.put({ key: 'ollama_modelo', value: 'hf.co/openbmb/MiniCPM5-2B-GGUF:Q4_K_M' })`)
  const cfg = await evaluar(`${G}.leerOllama()`)
  if (!cfg?.activo) throw new Error('el piloto no quedó activo')
  ok('piloto encendido', cfg.modelo)
  const conteos = await evaluar(
    `Promise.all(['productos','insumos','recetas','receta_detalle','producciones','movimientos'].map(t=>${G}.db.table(t).count()))`,
  )
  if (!conteos.every((c) => c === 0)) throw new Error(`la base no está vacía: ${JSON.stringify(conteos)}`)
  await evaluar(`(async () => {
    const db = ${G}.db
    const harina = await db.insumos.add({ nombre:'Harina', unidad_base:'kg', stock_actual:10, stock_minimo:5, stock_objetivo:25, dias_compra_frecuencia:7, es_aprox:false })
    const azucar = await db.insumos.add({ nombre:'Azúcar', unidad_base:'kg', stock_actual:1.5, stock_minimo:1, stock_objetivo:5, dias_compra_frecuencia:7, es_aprox:false })
    await db.insumos.add({ nombre:'Aceite', unidad_base:'L', stock_actual:0.4, stock_minimo:1, stock_objetivo:3, dias_compra_frecuencia:14, es_aprox:true })
    const prod = await db.productos.add({ nombre:'Alfajor', metodo:'horneado', prod_diaria_est:20 })
    const rec = await db.recetas.add({ producto_id:prod, rinde_piezas:20, es_estimada:false })
    await db.receta_detalle.add({ receta_id:rec, insumo_id:harina, cantidad:1000, unidad:'g', tipo:'ingrediente', modo:'por_unidad' })
    await db.receta_detalle.add({ receta_id:rec, insumo_id:azucar, cantidad:200, unidad:'g', tipo:'ingrediente', modo:'por_unidad' })
    return 'sembrado'
  })()`)
  ok('datos de prueba creados')

  // 4) calentamiento (la primera carga el modelo de 1.6 GB en el PC)
  console.log('  calentando el modelo en el PC…')
  const t0 = Date.now()
  await evaluar(`${G}.decidirRemoto('hola').then(x => x ? 'ok' : 'null')`)
  ok('modelo caliente en el PC', `${Math.round((Date.now() - t0) / 1000)} s la primera`)

  // 5) casos: 5 estándar + 2 que las reglas no entienden (van a Ollama sí o sí)
  const casos = [
    { frase: 'hoy hice 30 alfajores', esperado: 'registrar_produccion' },
    { frase: 'cuánta harina me queda', esperado: 'consultar_stock' },
    { frase: 'ya compré 5 kilos de azúcar', esperado: 'registrar_entrada' },
    { frase: 'qué debo comprar', esperado: 'leer_compras' },
    { frase: 'gracias, hasta luego', esperado: 'responder' },
    { frase: 'dime qué hace falta traer del mercado', esperado: 'leer_compras', soloIA: true },
    { frase: 'anota que horneé una docena de alfajores', esperado: 'registrar_produccion', soloIA: true },
  ]
  for (const c of casos) {
    try {
      const t1 = Date.now()
      const r = await evaluar(
        `${G}.decidirRemoto(${JSON.stringify(c.frase)}).then(x => x ? JSON.parse(JSON.stringify(x)) : null)`,
      )
      const ms = Date.now() - t1
      if (!r) {
        fallo(`Ollama decidió "${c.frase}"`, `null en ${ms} ms`)
      } else if (r.tipo === 'comandos' && r.comandos[0]?.intent === c.esperado) {
        const cant = r.comandos[0]?.quantity !== undefined ? ` cant=${r.comandos[0].quantity}` : ''
        ok(`Ollama decidió "${c.frase}"`, `${r.comandos[0].intent}${cant} · ${ms} ms`)
      } else if (r.tipo === 'texto' && c.esperado === 'responder') {
        ok(`Ollama decidió "${c.frase}"`, `texto en ${ms} ms`)
      } else {
        fallo(`Ollama decidió "${c.frase}"`, `${JSON.stringify(r).slice(0, 130)} · ${ms} ms`)
      }
    } catch (e) {
      fallo(`Ollama decidió "${c.frase}"`, String(e.message || e))
    }
  }
}

try {
  await main()
} catch (e) {
  console.error(`\nError: ${e.message || e}`)
} finally {
  try {
    if (evaluar) {
      await evaluar(`${G}.db.config.put({ key: 'ollama_modo', value: 'apagado' })`)
      await evaluar(
        `Promise.all(['productos','insumos','recetas','receta_detalle','producciones','movimientos'].map(t=>${G}.db.table(t).clear()))`,
      )
      console.log('  piloto apagado y base limpia')
    }
  } catch {
    /* nada */
  }
  try {
    await cerrar?.()
  } catch {
    /* nada */
  }
}

const malos = resultados.filter((r) => !r.bien)
console.log(`\nResultado: ${resultados.length - malos.length}/${resultados.length} pruebas OK`)
if (malos.length > 0) process.exit(1)
