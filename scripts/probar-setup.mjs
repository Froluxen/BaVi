/**
 * Recorre el setup con IA de punta a punta por ADB/CDP (sin tocar pantalla).
 * Siembra desde cero: resetea tablas y config, inicia el setup y conversa
 * turno por turno verificando cada respuesta y el estado final de la base
 * (incluidos los mínimos de seguridad calculados).
 * Uso: node scripts/probar-setup.mjs [--ia=reglas|local|pc]
 *   reglas (defecto): determinista, sin llamar a ningún modelo.
 *   pc: usa el Ollama del PC (requiere cable + Ollama). local: modelito.
 */
import { conectar } from './lib/cdp.mjs'

const argIa = (process.argv.find((a) => a.startsWith('--ia=')) ?? '--ia=reglas').slice(5)
const MODO_IA = ['reglas', 'local', 'pc'].includes(argIa) ? argIa : 'reglas'
console.log(`Modo IA del setup: ${MODO_IA}`)

const resultados = []
function ok(nombre, detalle = '') {
  resultados.push({ bien: true, nombre, detalle })
  console.log(`  ok   ${nombre}${detalle ? ` — ${detalle}` : ''}`)
}
function fallo(nombre, detalle) {
  resultados.push({ bien: false, nombre, detalle })
  console.log(`  FALLO ${nombre} — ${detalle}`)
}

const G = 'window.__bakedvis'
let evaluar
let cerrar

async function di(frase, esperado) {
  const r = await evaluar(`${G}.procesar(${JSON.stringify(frase)}).then(x => x.texto)`)
  if (r.toLowerCase().includes(esperado.toLowerCase())) {
    ok(`setup "${frase}"`, r.slice(0, 80))
  } else {
    fallo(`setup "${frase}"`, `esperaba "${esperado}" y dijo: ${r.slice(0, 120)}`)
  }
  return r
}

async function main() {
  const { evaluar: ev, cerrar: cl } = await conectar()
  evaluar = ev
  cerrar = cl

  console.log('\n== 0. Reset + inicio')
  await evaluar(
    `Promise.all(['productos','insumos','recetas','receta_detalle','producciones','movimientos','aliases'].map(t=>${G}.db.table(t).clear()))`,
  )
  await evaluar(
    `${G}.db.config.where('key').anyOf(['nombre_negocio','setup_estado']).delete()`,
  )
  await evaluar(`${G}.iniciarSetup(${JSON.stringify(MODO_IA)})`)
  ok(`setup iniciado (ia=${MODO_IA})`)

  console.log('\n== 1. Negocio')
  await di('Masitas Ana', 'Masitas Ana')
  await di('sí', 'uno por uno')

  console.log('\n== 2. Productos (+ quitar por número)')
  await di('alfajores', 'Anotado')
  await di('pan casero', 'Anotado')
  await di('quita el 2', 'Quité pan casero')
  await di('pan casero', 'Anotado')
  await di('listo', 'Tengo:')
  await di('saca los alfajors', 'Quité alfajores')
  await di('agrega alfajores', 'Tengo:')
  await di('sí', 'piezas rinden')

  console.log('\n== 3. Receta pan casero (va primero: se reordenó al quitar)')
  await di('20', 'por día')
  await di('30', 'llevan')
  await di('un kilo de harina', 'Anotado')
  await di('200 gramos de azúcar', 'Anotado')
  await di('quita el 2', 'Quité')
  await di('200 gramos de azúcar', 'Anotado')
  await di('listo', 'preparan')
  await di('al horno', 'guardamos')
  await di('sí', 'alfajores')

  console.log('\n== 4. Receta alfajores (con "no sé" + dictado múltiple)')
  await di('12', 'por día')
  await di('no sé', 'llevan')
  await di('medio kilo de harina y 100 gramos de manteca', 'Anotado')
  await di('listo', 'preparan')
  await di('al horno', 'guardamos')
  await di('sí', 'inventario inicial')

  console.log('\n== 5. Stock + fin')
  await di('tengo 10 kilos', 'azucar')
  await di('tengo 2 kilos', 'manteca')
  await di('después', 'Listo')

  console.log('\n== 6. Estado final de la base')
  const fin = await evaluar(`(async () => {
    const db = ${G}.db
    const cfg = async (k) => (await db.config.get(k))?.value ?? null
    const prods = await db.productos.toArray()
    const recs = await db.recetas.toArray()
    const dets = await db.receta_detalle.toArray()
    const ins = await db.insumos.toArray()
    const setup = await ${G}.leerSetup()
    return {
      negocio: await cfg('nombre_negocio'),
      onboarding: await cfg('onboarding_completado'),
      setupFase: setup.fase,
      productos: prods.map((p) => [p.nombre, p.metodo, p.prod_diaria_est]),
      recetas: recs.map((r) => r.rinde_piezas),
      detalles: dets.length,
      insumos: ins.map((i) => [i.nombre, i.unidad_base, i.stock_actual, i.stock_minimo]),
    }
  })()`)
  const ver = (nombre, cond, detalle = '') => (cond ? ok(nombre, detalle) : fallo(nombre, detalle || JSON.stringify(fin)))
  ver('negocio guardado', fin.negocio === 'Masitas Ana', fin.negocio)
  ver('onboarding completado', fin.onboarding === '1')
  ver('setup cerrado', fin.setupFase === 'inactivo')
  ver('2 productos horneados', fin.productos.length === 2 && fin.productos.every((p) => p[1] === 'horneado'))
  const diaria = Object.fromEntries(fin.productos.map((p) => [p[0], p[2]]))
  ver('diaria 30 y null', diaria['pan casero'] === 30 && diaria['alfajores'] === null, JSON.stringify(diaria))
  ver('rindes 20 y 12', JSON.stringify([...fin.recetas].sort()) === '[12,20]')
  ver('4 detalles', fin.detalles === 4)
  const stocks = Object.fromEntries(fin.insumos.map((i) => [i[0], i[2]]))
  ver('stocks 10 kg, 2000 g y 0 (en base)', stocks['harina'] === 10 && stocks['azucar'] === 2000 && stocks['manteca'] === 0, JSON.stringify(stocks))
  const mins = Object.fromEntries(fin.insumos.map((i) => [i[0], i[3]]))
  ver('mínimo harina 5 kg (fórmula)', mins['harina'] === 5, JSON.stringify(mins))
  ver('mínimo azúcar 600 g (fórmula)', mins['azucar'] === 600, JSON.stringify(mins))
  ver('mínimo manteca 400 g (fórmula)', mins['manteca'] === 400, JSON.stringify(mins))
}

try {
  await main()
} catch (e) {
  console.error(`\nError: ${e.message || e}`)
} finally {
  try {
    await cerrar?.()
  } catch {
    /* nada */
  }
}

const malos = resultados.filter((r) => !r.bien)
console.log(`\nResultado: ${resultados.length - malos.length}/${resultados.length} pruebas OK`)
if (malos.length > 0) process.exit(1)
