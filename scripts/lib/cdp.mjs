/**
 * Conexión ADB + DevTools Protocol del WebView de Bakedvis.
 * Usado por scripts/probar-dispositivo.mjs y scripts/cdp.mjs.
 */
import { execFileSync } from 'node:child_process'

export const ADB = 'C:/Users/ASUS/Android/Sdk/platform-tools/adb.exe'
export const PAQUETE = 'com.bakedvis.app'
export const PUERTO = 9333

export function adb(...args) {
  return execFileSync(ADB, args, { encoding: 'utf8', maxBuffer: 1 << 28 }).replace(/\r/g, '')
}

export function serieDispositivo() {
  const lineas = adb('devices').split('\n').slice(1)
  const fisico = lineas.find((l) => l.includes('\tdevice') && !l.includes('emulator'))
  if (fisico) return fisico.split('\t')[0]
  if (lineas.find((l) => l.includes('\tdevice'))) {
    console.error('Solo hay emulador conectado: ahí la IA no corre (librería arm64). Usa el Redmi.')
    process.exit(2)
  }
  console.error('No hay ningún teléfono conectado (adb devices).')
  process.exit(2)
}

/** Abre el canal de depuración del WebView de la app. */
export async function conectar() {
  const serie = serieDispositivo()
  const pid = adb('-s', serie, 'shell', 'pidof', PAQUETE).trim().split(/\s+/)[0]
  if (!pid) throw new Error(`La app ${PAQUETE} no está abierta. Ábrela en el teléfono.`)

  const unix = adb('-s', serie, 'shell', 'cat', '/proc/net/unix')
  const sockets = [...unix.matchAll(/(webview_devtools_remote_\d+)/g)].map((m) => m[1])
  const socket = sockets.includes(`webview_devtools_remote_${pid}`)
    ? `webview_devtools_remote_${pid}`
    : sockets[0]
  if (!socket) throw new Error('No se encontró el socket de depuración del WebView')
  if (!sockets.includes(`webview_devtools_remote_${pid}`)) {
    console.error(`Aviso: se usa el socket genérico ${socket} (pid ${pid} no aparece)`)
  }

  adb('-s', serie, 'forward', `tcp:${PUERTO}`, `localabstract:${socket}`)
  const respuesta = await fetch(`http://127.0.0.1:${PUERTO}/json`)
  const objetivos = await respuesta.json()
  const pagina = objetivos.find((o) => o.type === 'page' && o.webSocketDebuggerUrl)
  if (!pagina) throw new Error('El WebView no expone una página depurable')

  const ws = new WebSocket(pagina.webSocketDebuggerUrl)
  await new Promise((res, rej) => {
    ws.onopen = res
    ws.onerror = () => rej(new Error('No se pudo conectar al WebSocket'))
  })

  let id = 0
  const pendientes = new Map()
  const consola = []
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data)
    if (m.id && pendientes.has(m.id)) {
      pendientes.get(m.id)(m)
      pendientes.delete(m.id)
      return
    }
    if (m.method === 'Runtime.consoleAPICalled') {
      const args = (m.params.args ?? []).map((a) => a.value ?? a.description ?? '').join(' ')
      consola.push(`${m.params.type}: ${args}`)
    } else if (m.method === 'Runtime.exceptionThrown') {
      const d = m.params.exceptionDetails
      consola.push(`excepción: ${d?.exception?.description ?? d?.text}`)
    }
  }
  const rpc = (metodo, params = {}) =>
    new Promise((res, rej) => {
      const i = ++id
      pendientes.set(i, (m) => (m.error ? rej(new Error(m.error.message)) : res(m.result)))
      ws.send(JSON.stringify({ id: i, method: metodo, params }))
    })
  await rpc('Runtime.enable')

  const evaluar = async (expresion) => {
    const r = await rpc('Runtime.evaluate', { expression: expresion, awaitPromise: true, returnByValue: true })
    if (r.exceptionDetails) {
      const d = r.exceptionDetails.exception?.description ?? JSON.stringify(r.exceptionDetails)
      throw new Error(d.split('\n')[0])
    }
    return r.result.value
  }

  const cerrar = () => {
    ws.close()
    try {
      adb('-s', serie, 'forward', '--remove', `tcp:${PUERTO}`)
    } catch {
      /* nada */
    }
  }

  return { serie, pid, evaluar, cerrar, consola }
}
