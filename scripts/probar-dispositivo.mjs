/**
 * Pruebas end-to-end en el teléfono por ADB + DevTools Protocol del WebView.
 * No toca la pantalla: llama a las mismas funciones que usa la app.
 *
 * Uso:
 *   node scripts/probar-dispositivo.mjs                (incluye descarga del modelo)
 *   node scripts/probar-dispositivo.mjs --sin-descarga (solo si ya está bajado)
 *   node scripts/probar-dispositivo.mjs --limpiar      (vacía la base antes de sembrar)
 *
 * Requisitos: teléfono con depuración USB, app abierta y en primer plano.
 */
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const ADB = 'C:/Users/ASUS/Android/Sdk/platform-tools/adb.exe'
const PAQUETE = 'com.bakedvis.app'
const PUERTO = 9333
const sinDescarga = process.argv.includes('--sin-descarga')
const limpiar = process.argv.includes('--limpiar')

const resultados = []
function ok(nombre, detalle = '') {
  resultados.push({ bien: true, nombre, detalle })
  console.log(`  ok   ${nombre}${detalle ? ` — ${detalle}` : ''}`)
}
function fallo(nombre, detalle) {
  resultados.push({ bien: false, nombre, detalle })
  console.log(`  FALLO ${nombre} — ${detalle}`)
}
function seccion(t) {
  console.log(`\n== ${t}`)
}

function adb(...args) {
  return execFileSync(ADB, args, { encoding: 'utf8', maxBuffer: 1 << 28 }).replace(/\r/g, '')
}

function serieDispositivo() {
  const lineas = adb('devices').split('\n').slice(1)
  const fisico = lineas.find((l) => l.includes('\tdevice') && !l.includes('emulator'))
  if (fisico) return fisico.split('\t')[0]
  const emu = lineas.find((l) => l.includes('\tdevice') && l.includes('emulator'))
  if (emu) {
    console.error('Solo hay emulador conectado: ahí la IA no corre (librería arm64). Usa el Redmi.')
    process.exit(2)
  }
  console.error('No hay ningún teléfono conectado (adb devices).')
  process.exit(2)
}

const SERIE = serieDispositivo()
console.log(`Dispositivo: ${SERIE}`)

let ws
let id = 0
const pendientes = new Map()

async function conectar() {
  const pid = adb('-s', SERIE, 'shell', 'pidof', PAQUETE).trim().split(/\s+/)[0]
  if (!pid) {
    console.error(`La app ${PAQUETE} no está abierta. Ábrela en el teléfono y vuelve a lanzar.`)
    process.exit(2)
  }
  const unix = adb('-s', SERIE, 'shell', 'cat', '/proc/net/unix')
  const sockets = [...unix.matchAll(/(webview_devtools_remote_\d+)/g)].map((m) => m[1])
  const socket = sockets.includes(`webview_devtools_remote_${pid}`) ? `webview_devtools_remote_${pid}` : sockets[0]
  if (!socket) {
    console.error('No se encontró el socket de depuración del WebView.')
    process.exit(2)
  }
  adb('-s', SERIE, 'forward', `tcp:${PUERTO}`, `localabstract:${socket}`)
  const r = await fetch(`http://127.0.0.1:${PUERTO}/json`)
  const objetivos = await r.json()
  const pagina = objetivos.find((o) => o.type === 'page' && o.webSocketDebuggerUrl)
  if (!pagina) throw new Error('El WebView no expone una página depurable')

  ws = new WebSocket(pagina.webSocketDebuggerUrl)
  await new Promise((res, rej) => {
    ws.onopen = res
    ws.onerror = () => rej(new Error('No se pudo conectar al WebSocket'))
  })
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data)
    if (m.id && pendientes.has(m.id)) {
      pendientes.get(m.id)(m)
      pendientes.delete(m.id)
    }
  }
}

function rpc(method, params = {}) {
  return new Promise((res, rej) => {
    const i = ++id
    pendientes.set(i, (m) => (m.error ? rej(new Error(m.error.message)) : res(m.result)))
    ws.send(JSON.stringify({ id: i, method, params }))
  })
}

async function evaluar(expresion) {
  const r = await rpc('Runtime.evaluate', { expression: expresion, awaitPromise: true, returnByValue: true })
  if (r.exceptionDetails) {
    const d = r.exceptionDetails.exception?.description ?? JSON.stringify(r.exceptionDetails)
    throw new Error(d.split('\n')[0])
  }
  return r.result.value
}

async function esperar(fn, msMax, cadaMs = 3000) {
  const inicio = Date.now()
  for (;;) {
    const v = await fn()
    if (v) return v
    if (Date.now() - inicio > msMax) throw new Error('Se agotó el tiempo de espera')
    await new Promise((r) => setTimeout(r, cadaMs))
  }
}

const G = 'window.__bakedvis'

/** Bundle que debería estar corriendo (según dist/index.html recién compilado). */
function bundleEsperado() {
  try {
    const m = readFileSync('dist/index.html', 'utf8').match(/assets\/index-[\w.-]+\.js/)
    return m ? m[0] : null
  } catch {
    return null
  }
}

/** Bundle que está corriendo de verdad en el teléfono. */
async function bundleActual() {
  try {
    const srcs = await evaluar("[...document.scripts].map(s=>s.src).join(' ')")
    const m = srcs.match(/assets\/index-[\w.-]+\.js/)
    return m ? m[0] : null
  } catch {
    return null
  }
}

/** Deja el bundle nuevo corriendo: actualiza, desregistra el SW viejo y recarga. */
async function recargar() {
  try {
    await evaluar(
      `navigator.serviceWorker.getRegistrations().then(async rs => {
         await Promise.allSettled(rs.map(r => r.update().catch(() => undefined)))
         await new Promise(r => setTimeout(r, 8000))
         const frescas = await navigator.serviceWorker.getRegistrations()
         const pendientes = frescas.filter(r => r.waiting || r.installing)
         if (pendientes.length > 0) return 'instalando'
         await Promise.all(frescas.map(r => r.unregister().catch(() => undefined)))
         return 'desregistrado'
       })`,
    )
  } catch {
    /* nada */
  }
  await new Promise((r) => setTimeout(r, 1500))
  try {
    await evaluar('location.reload()')
  } catch {
    /* el contexto muere al recargar */
  }
}
/** Devuelve el estado del modelo si el gancho de diagnóstico está instalado. */
async function gancho() {
  try {
    const e = await evaluar(`(${G} && ${G}.estadoModelo) ? ${G}.estadoModelo() : null`)
    return e && e.fase ? e : null
  } catch {
    return null
  }
}

async function main() {
  // Pizarra limpia: reinicia la app para partir sin estado colgado
  // (JS, nativo ni sesiones CDP viejas). Si falla, se sigue igual.
  try {
    adb('-s', SERIE, 'shell', 'am', 'force-stop', PAQUETE)
    await new Promise((r) => setTimeout(r, 3000))
    adb('-s', SERIE, 'shell', 'am', 'start', '-n', `${PAQUETE}/.MainActivity`)
    await new Promise((r) => setTimeout(r, 8000))
  } catch {
    /* nada */
  }
  await conectar()

  seccion('1. Estado inicial')
  // Tras instalar un APK nuevo la página puede seguir con el bundle viejo
  // (el service worker decide). Comparamos contra dist/ y recargamos si difiere.
  const esperado = bundleEsperado()
  if (!esperado) {
    fallo('bundle', 'no hay dist/index.html; compila antes de probar (npm run apk)')
  } else {
  let actual = await bundleActual()
  for (let intento = 1; actual !== esperado && intento <= 3; intento++) {
    console.log(`  bundle desactualizado (${actual ?? 'ninguno'} -> ${esperado}): recargando (intento ${intento})…`)
    await recargar()
    actual = await esperar(bundleActual, 60000, 2000).catch(() => null)
  }
  if (actual !== esperado) {
    fallo('bundle', `sigue en ${actual ?? 'ninguno'} tras 3 recargas; aborta`)
    process.exitCode = 1
    throw new Error('bundle desactualizado: lo demás se probaría con código viejo')
  } else {
    ok('bundle actualizado en el teléfono', esperado)
  }
  }
  const estado0 = await esperar(gancho, 20000, 1000)
  ok('gancho de diagnóstico accesible', JSON.stringify(estado0))
  // El setup conversacional secuestra procesar() mientras está activo: una
  // sesión abandonada falsearía toda la suite. Se parte de setup cerrado.
  await evaluar(`${G}.db.config.where('key').equals('setup_estado').delete()`)
  ok('setup cerrado para probar el flujo normal')
  // El modo reglas apaga la IA en silencio (local y piloto): se normaliza.
  await evaluar(`${G}.db.config.where('key').equals('cerebro').delete()`)
  ok('modo IA permitido (no reglas)')

  seccion('2. Modelo local')
  // Estado 'inactivo' hasta que alguien mira el disco: lo comprobamos antes
  // de decidir si hay que descargar.
  await evaluar(`${G}.revisarModelo()`)
  let estado = await evaluar(`${G}.estadoModelo()`)
  if (estado.fase === 'disponible') {
    ok('modelo ya descargado')
  } else if (sinDescarga) {
    fallo('modelo', `no descargado y --sin-descarga (fase ${estado.fase})`)
  } else if (estado.fase === 'no-soportado') {
    fallo('modelo', 'este equipo no soporta el modelo')
  } else {
    console.log('  descargando 397 MB (esto puede tardar varios minutos)…')
    void evaluar(`${G}.descargarModelo()`).catch(() => undefined)
    estado = await esperar(async () => {
      const e = await evaluar(`${G}.estadoModelo()`)
      const pct = e.progreso >= 0 ? `${e.progreso}%` : '…'
      process.stdout.write(`\r  ${e.fase} ${pct}   `)
      if (e.fase === 'disponible') return e
      if (e.fase === 'error') throw new Error(e.mensaje)
      return null
    }, 40 * 60 * 1000)
    console.log('')
    ok('modelo descargado y verificado', `${estado.fase}`)
  }

  seccion('3. Carga del modelo (llama.cpp)')
  // Los modelos anteriores (xLAM, Qwen2.5) deben desaparecer solos.
  await evaluar(`${G}.revisarModelo()`)
  const legado = adb('-s', SERIE, 'shell', 'run-as', PAQUETE, 'ls', 'files/modelos')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
  if (legado.some((l) => l.includes('xlam') || l.includes('qwen2.5'))) {
    fallo('modelo antiguo', `sigue ocupando espacio: ${legado.join(' | ')}`)
  } else {
    ok('modelo antiguo liberado', legado.join(' | ') || 'carpeta vacía')
  }

  await evaluar(`${G}.asegurarCerebro()`)
  const motor = await esperar(async () => {
    const m = await evaluar(`${G}.estadoMotor()`)
    if (m.fase === 'listo') return m
    if (m.fase === 'error' || m.fase === 'no-soportado') throw new Error(`${m.fase}: ${m.mensaje}`)
    process.stdout.write(`\r  ${m.fase} ${m.progreso}%   `)
    return null
  }, 120 * 1000, 2000)
  console.log('')
  ok('motor listo', JSON.stringify(motor))

  seccion('4. Semilla de datos (solo si la base está vacía)')
  if (limpiar) {
    await evaluar(
      `Promise.all(['productos','insumos','recetas','receta_detalle','producciones','movimientos'].map(t=>${G}.db.table(t).clear()))`,
    )
    ok('base vaciada a petición (--limpiar)')
  }
  const conteos = await evaluar(
    `Promise.all(['productos','insumos','recetas','receta_detalle','producciones','movimientos'].map(t=>${G}.db.table(t).count()))`,
  )
  const vacia = conteos.every((c) => c === 0)
  ok('conteos previos', JSON.stringify(conteos))
  if (vacia) {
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
  }

  seccion('5. Decisión de la IA (JSON → tool)')
  const casos = [
    { frase: 'hoy hice 30 alfajores', esperado: 'registrar_produccion' },
    { frase: 'cuánta harina me queda', esperado: 'consultar_stock' },
    { frase: 'ya compré 5 kilos de azúcar', esperado: 'registrar_entrada' },
    { frase: 'qué debo comprar', esperado: 'leer_compras' },
    { frase: 'gracias, hasta luego', esperado: 'responder' },
  ]
for (const c of casos) {
    try {
      const t0 = Date.now()
      const r = await evaluar(
        `${G}.decidirIA(${JSON.stringify(c.frase)}).then(x => x ? JSON.parse(JSON.stringify(x)) : null)`,
      )
      const ms = Date.now() - t0
      const detalle = `${ms} ms`
      if (!r) {
        fallo(`IA decidió "${c.frase}"`, `devolvió null (cayó a reglas) — ${detalle}`)
        continue
      }
// Si el modelo razonó en voz alta, se cuela en la respuesta: es un fallo.
      const texto = r.tipo === 'texto' ? String(r.texto || '') : ''
      if (texto.length > 220) {
        fallo(`IA decidió "${c.frase}"`, `respuesta demasiado larga (razonamiento filtrado) — ${detalle}`)
        continue
      }
      if (r.tipo === 'comandos' && r.comandos[0]?.intent === c.esperado) {
        ok(`IA decidió "${c.frase}"`, `${r.comandos[0].intent} · ${detalle}`)
      } else if (r.tipo === 'texto') {
        fallo(`IA decidió "${c.frase}"`, `respondió texto: ${r.texto.slice(0, 80)} — ${detalle}`)
      } else {
        fallo(`IA decidió "${c.frase}"`, `${JSON.stringify(r).slice(0, 120)} — ${detalle}`)
      }
    } catch (e) {
      fallo(`IA decidió "${c.frase}"`, String(e.message || e))
    }
  }

  seccion('6. Cadena completa: frase → ejecución → respuesta')
  const flujo = [
    { frase: 'hoy hice 30 alfajores', contiene: '¿Confirmas' },
    { frase: 'sí', contiene: 'Descontado' },
    { frase: 'cuánta harina me queda', contiene: 'Harina' },
    { frase: 'ya compré 5 kilos de azúcar', contiene: 'Anotado' },
    { frase: 'qué debo comprar', contiene: 'comprar' },
    { frase: 'qué lleva el alfajor', contiene: 'Harina' },
    { frase: 'quiero hacer 30 alfajores', contiene: 'Capacidad' },
    { frase: 'deja la harina en 5 kilos', contiene: 'Ajustado' },
    { frase: 'qué hice hoy', contiene: 'Alfajor' },
    { frase: 'crea el producto pan', contiene: 'Creado' },
    { frase: 'borra la receta del alfajor', contiene: 'Borrada' },
    { frase: 'borra la última producción', contiene: 'Anulo' },
    { frase: 'sí', contiene: 'Anulada' },
  ]
  for (const f of flujo) {
    try {
      const r = await evaluar(`${G}.procesar(${JSON.stringify(f.frase)}).then(x => x.texto)`)
      if (r.includes(f.contiene)) ok(`procesar("${f.frase}")`, r.slice(0, 90))
      else fallo(`procesar("${f.frase}")`, `esperaba contener "${f.contiene}" y dijo: ${r}`)
    } catch (e) {
      fallo(`procesar("${f.frase}")`, String(e.message || e))
    }
  }

  seccion('7. Limpieza')
  if (vacia) {
    await evaluar(
      `Promise.all(['productos','insumos','recetas','receta_detalle','producciones','movimientos'].map(t=>${G}.db.table(t).clear()))`,
    )
    ok('datos de prueba eliminados (la base vuelve a vacía)')
  } else {
    ok('base tenía datos: se deja intacta', JSON.stringify(conteos))
  }
}

try {
  await main()
} catch (e) {
  console.error(`\nError: ${e.message || e}`)
} finally {
  ws?.close()
  try {
    adb('-s', SERIE, 'forward', '--remove', `tcp:${PUERTO}`)
  } catch {
    /* nada */
  }
}

const malos = resultados.filter((r) => !r.bien)
console.log(`\nResultado: ${resultados.length - malos.length}/${resultados.length} pruebas OK`)
if (malos.length > 0) process.exit(1)
