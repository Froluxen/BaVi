/**
 * Modelo local de la IA (F2-LLM.1).
 * Descarga única (~378 MB) al almacenamiento interno de la app,
 * con progreso, verificación de tamaño y reintento. Después: 100% offline.
 * Vuelta a Qwen3 0.6B con el pipeline corregido (jinja no-think): xLAM-1b
 * no funcionó en este hardware (bucles degenerados hasta en inglés).
 * Los archivos anteriores se borran solos.
 */
import { Capacitor } from '@capacitor/core'
import { Directory, Filesystem } from '@capacitor/filesystem'
import { useSyncExternalStore } from 'react'

export const MODELO = {
  nombre: 'Qwen3 0.6B',
  archivo: 'modelos/qwen3-0.6b-q4_k_m.gguf',
  url: 'https://huggingface.co/unsloth/Qwen3-0.6B-GGUF/resolve/main/Qwen3-0.6B-Q4_K_M.gguf',
  bytes: 396705472, // verificado con la API de Hugging Face (unsloth/Qwen3-0.6B-GGUF)
  cuantizacion: 'Q4_K_M',
} as const

/** Modelos anteriores: se eliminan al detectarlos para liberar espacio. */
const MODELOS_LEGADOS = [
  'modelos/xlam-1b-fc-r-q4_k_m.gguf',
  'modelos/qwen2.5-1.5b-instruct-q4_k_m.gguf',
]

export type FaseModelo =
  | 'inactivo' // aún no se mira
  | 'sin-modelo'
  | 'descargando'
  | 'verificando'
  | 'disponible'
  | 'no-soportado' // web o emulador sin librería arm64
  | 'error'

export interface EstadoModelo {
  fase: FaseModelo
  /** 0..100, o -1 si el servidor no informa el total */
  progreso: number
  mensaje: string
}

const INICIAL: EstadoModelo = { fase: 'inactivo', progreso: 0, mensaje: '' }

let estado: EstadoModelo = INICIAL
const oyentes = new Set<() => void>()

function set(p: Partial<EstadoModelo>): void {
  estado = { ...estado, ...p }
  oyentes.forEach((o) => o())
}

function suscribir(o: () => void): () => void {
  oyentes.add(o)
  return () => oyentes.delete(o)
}

export function leerEstadoModelo(): EstadoModelo {
  return estado
}

/** Hook React: se suscribe al estado de descarga del modelo. */
export function useEstadoModelo(): EstadoModelo {
  return useSyncExternalStore(suscribir, leerEstadoModelo)
}

export function esSoportado(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android'
}

async function statTamano(): Promise<number | null> {
  try {
    const s = await Filesystem.stat({ directory: Directory.Data, path: MODELO.archivo })
    return s.type === 'file' ? s.size : null
  } catch {
    return null
  }
}

export async function hayModelo(): Promise<boolean> {
  if (!esSoportado()) return false
  return (await statTamano()) === MODELO.bytes
}

/** Ruta absoluta sin esquema, que es lo que llama llama.cpp. */
export async function rutaModelo(): Promise<string> {
  const { uri } = await Filesystem.getUri({ directory: Directory.Data, path: MODELO.archivo })
  return uri.replace(/^file:\/\//, '')
}

async function borrarParcial(): Promise<void> {
  try {
    await Filesystem.deleteFile({ directory: Directory.Data, path: MODELO.archivo })
  } catch {
    /* no existía */
  }
}

/** Libera el espacio de los modelos antiguos si quedaron en disco. Idempotente. */
async function borrarModeloLegado(): Promise<void> {
  for (const ruta of MODELOS_LEGADOS) {
    try {
      await Filesystem.deleteFile({ directory: Directory.Data, path: ruta })
    } catch {
      /* no existía */
    }
  }
}

/** La descarga no crea carpetas intermedias: hay que abrirlas a mano. */
async function asegurarCarpeta(): Promise<void> {
  const carpeta = MODELO.archivo.split('/').slice(0, -1).join('/')
  if (!carpeta) return
  try {
    await Filesystem.mkdir({ path: carpeta, directory: Directory.Data, recursive: true })
  } catch {
    /* ya existía */
  }
}

/** Comprueba la situación actual una sola vez (al arrancar o al abrir Jarvis). */
export async function revisarModelo(): Promise<boolean> {
  if (estado.fase === 'descargando' || estado.fase === 'verificando') return hayModelo()
  if (!esSoportado()) {
    set({ fase: 'no-soportado', progreso: 0, mensaje: '' })
    return false
  }
  void borrarModeloLegado() // migración Qwen2.5 → Qwen3: sin prisa, en segundo plano
  const listo = await hayModelo()
  set(listo ? { fase: 'disponible', progreso: 100, mensaje: '' } : { fase: 'sin-modelo', progreso: 0, mensaje: '' })
  return listo
}

/**
 * Descarga el modelo con progreso. Si se interrumpe, el parcial se borra
 * y se puede reintentar desde cero (no hay reanudación).
 */
export async function descargarModelo(): Promise<void> {
  if (estado.fase === 'descargando' || estado.fase === 'verificando') return
  if (!esSoportado()) {
    set({ fase: 'no-soportado', mensaje: '' })
    return
  }
  // Nunca borrar y volver a bajar un modelo que ya está completo.
  if (await hayModelo()) {
    set({ fase: 'disponible', progreso: 100, mensaje: '' })
    return
  }
  set({ fase: 'descargando', progreso: 0, mensaje: '' })
  let handle: { remove(): Promise<void> } | null = null
  try {
    await borrarModeloLegado()
    await borrarParcial()
    await asegurarCarpeta()
    handle = await Filesystem.addListener('progress', (ev) => {
      const pct = ev.contentLength > 0 ? Math.min(100, Math.round((ev.bytes / ev.contentLength) * 100)) : -1
      set({ progreso: pct })
    })
    await Filesystem.downloadFile({
      url: MODELO.url,
      path: MODELO.archivo,
      directory: Directory.Data,
      progress: true,
      recursive: true,
    })
    set({ fase: 'verificando', progreso: 100 })
    const tamano = await statTamano()
    if (tamano !== MODELO.bytes) {
      await borrarParcial()
      throw new Error(
        tamano === null
          ? 'La descarga no dejó el archivo; revisa la conexión e inténtalo de nuevo.'
          : `Archivo incompleto (${Math.round((tamano ?? 0) / 1e6)} MB de ${Math.round(MODELO.bytes / 1e6)} MB). Se borró; reintenta.`,
      )
    }
    set({ fase: 'disponible', progreso: 100, mensaje: '' })
  } catch (e) {
    await borrarParcial()
    set({ fase: 'error', progreso: 0, mensaje: e instanceof Error ? e.message : 'Error al descargar el modelo' })
  } finally {
    await handle?.remove().catch(() => undefined)
  }
}

/** Libera el espacio del modelo (la IA vuelve a las reglas hasta bajarlo otra vez). */
export async function borrarModelo(): Promise<void> {
  if (estado.fase === 'descargando') return
  await borrarParcial()
  set({ fase: 'sin-modelo', progreso: 0, mensaje: '' })
}
