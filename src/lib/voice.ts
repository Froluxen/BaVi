/**
 * Voz progresiva (Rev.2026-10-01 §3 + Capacitor):
 * - En APK Android (nativo): plugins de reconocimiento y TTS del sistema.
 * - En PWA/navegador: Web Speech API cuando esté disponible.
 * Todo tiene fallback táctil; el núcleo nunca depende de la voz.
 */
import { Capacitor } from '@capacitor/core'
import { SpeechRecognition } from '@capacitor-community/speech-recognition'
import { TextToSpeech } from '@capacitor-community/text-to-speech'
import { useSyncExternalStore } from 'react'

export const esNativo = (): boolean => Capacitor.isNativePlatform()

type RecogCtor = new () => {
  lang: string
  interimResults: boolean
  onresult: ((ev: { results: { transcript: string }[][] }) => void) | null
  onerror: ((ev: { error: string }) => void) | null
  onend: (() => void) | null
  start: () => void
  abort: () => void
}

function recogCtor(): RecogCtor | null {
  const w = window as unknown as Record<string, unknown>
  return (w.SpeechRecognition as RecogCtor) ?? (w.webkitSpeechRecognition as RecogCtor) ?? null
}

export function vozDisponible(): boolean {
  if (esNativo()) return true // el plugin pide permiso al usarlo
  return recogCtor() != null
}

export function ttsDisponible(): boolean {
  if (esNativo()) return true
  return 'speechSynthesis' in window
}

/** Pide permiso de micrófono en nativo. En web lo gestiona el navegador. */
export async function pedirPermisoMicrofono(): Promise<boolean> {
  if (!esNativo()) return true
  try {
    const { available } = await SpeechRecognition.available()
    if (!available) return false
    const res = await SpeechRecognition.requestPermissions()
    return res.speechRecognition === 'granted'
  } catch {
    return false
  }
}

async function escucharNativo(lang: string): Promise<string> {
  const ok = await pedirPermisoMicrofono()
  if (!ok) throw new Error('Sin permiso de micrófono; actívalo en ajustes de Android o escribe el texto')
  const { matches } = await SpeechRecognition.start({
    language: lang,
    maxResults: 1,
    prompt: 'Te escucho…',
    partialResults: false,
    popup: false,
  })
  const texto = (matches?.[0] ?? '').trim()
  if (!texto) throw new Error('No se escuchó nada; intenta de nuevo o escribe')
  return texto
}

function escucharWeb(lang: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const Ctor = recogCtor()
    if (!Ctor) {
      reject(new Error('Dictado no disponible en este navegador; escribe el texto'))
      return
    }
    const rec = new Ctor()
    rec.lang = lang
    rec.interimResults = false
    rec.onresult = (ev) => {
      const texto = ev.results[0]?.[0]?.transcript ?? ''
      resolve(texto.trim())
    }
    rec.onerror = (ev) => reject(new Error(`Dictado: ${ev.error}`))
    rec.onend = () => reject(new Error('No se escuchó nada; intenta de nuevo o escribe'))
    try {
      rec.start()
    } catch {
      reject(new Error('No se pudo iniciar el micrófono'))
    }
  })
}

/** Escucha una frase y resuelve con la transcripción. */
export function escucharUnaVez(lang = 'es-ES'): Promise<string> {
  return esNativo() ? escucharNativo(lang) : escucharWeb(lang)
}

/** Lee un texto en voz alta si hay TTS; si no, no hace nada. */
export function hablar(texto: string, lang = 'es-ES'): void {
  if (esNativo()) {
    void elegirVozNativa().then((voice) =>
      TextToSpeech.speak({ text: texto, lang, rate: 1.0, ...(voice === undefined ? {} : { voice }) }).catch(
        () => undefined,
      ),
    )
    return
  }
  if (!ttsDisponible()) return
  window.speechSynthesis.cancel()
  const u = new SpeechSynthesisUtterance(texto)
  u.lang = lang
  u.rate = 1.05
  const voz = elegirVozWeb()
  if (voz) u.voice = voz
  window.speechSynthesis.speak(u)
}

/* --- Half-duplex: mientras Bavi habla, el micrófono se calla (sin eco) --- */

let leyendo = false
const oyentesLeyendo = new Set<() => void>()

function setLeyendo(v: boolean): void {
  if (leyendo === v) return
  leyendo = v
  oyentesLeyendo.forEach((o) => o())
}

/** true mientras Bavi está hablando. Los micrófonos se deshabilitan. */
export function useLeyendo(): boolean {
  return useSyncExternalStore(
    (o) => {
      oyentesLeyendo.add(o)
      return () => oyentesLeyendo.delete(o)
    },
    () => leyendo,
  )
}

/** Habla y avisa mientras dura (nativa por promesa, web por evento, con tope). */
export function hablarAvisando(texto: string, lang = 'es-ES'): void {
  if (!texto.trim()) return
  setLeyendo(true)
  const soltar = () => setLeyendo(false)
  if (esNativo()) {
    void elegirVozNativa()
      .then((voice) =>
        TextToSpeech.speak({ text: texto, lang, rate: 1.0, ...(voice === undefined ? {} : { voice }) }),
      )
      .catch(() => undefined)
      .finally(() => setTimeout(soltar, Math.min(15000, 1500 + texto.length * 90)))
    return
  }
  if (!ttsDisponible()) {
    soltar()
    return
  }
  try {
    window.speechSynthesis.cancel()
    const u = new SpeechSynthesisUtterance(texto)
    u.lang = lang
    u.rate = 1.05
    const voz = elegirVozWeb()
    if (voz) u.voice = voz
    let fin = false
    const unaVez = () => {
      if (!fin) {
        fin = true
        soltar()
      }
    }
    u.onend = unaVez
    u.onerror = unaVez
    window.speechSynthesis.speak(u)
    setTimeout(unaVez, Math.min(20000, 2000 + texto.length * 120))
  } catch {
    soltar()
  }
}

const FEMENINA = /female|femenina|mujer|woman|monica|paulina|lucia|elena|sofia|valentina|camila|isabella|carmen/i

function esVozEspanola(lang: string | undefined): boolean {
  return (lang ?? '').toLowerCase().startsWith('es')
}

let vozNativa: number | undefined | null = null

/** Índice de voz femenina es-ES en el sistema (Bavi), o undefined. Cacheado. */
async function elegirVozNativa(): Promise<number | undefined> {
  if (vozNativa !== null) return vozNativa
  try {
    const { voices } = await TextToSpeech.getSupportedVoices()
    const es = voices.filter((v) => esVozEspanola(v.lang))
    const fem = es.find((v) => FEMENINA.test(v.name ?? '')) ?? es[0]
    vozNativa = fem ? voices.indexOf(fem) : undefined
  } catch {
    vozNativa = undefined
  }
  return vozNativa
}

/** Voz femenina es-ES del navegador, o null. */
function elegirVozWeb(): SpeechSynthesisVoice | null {
  try {
    const voces = window.speechSynthesis.getVoices().filter((v) => esVozEspanola(v.lang))
    return voces.find((v) => FEMENINA.test(v.name)) ?? voces[0] ?? null
  } catch {
    return null
  }
}

/** Corta cualquier locución en curso (al apagar voz o cambiar de pantalla). */
export function callar(): void {
  if (esNativo()) {
    TextToSpeech.stop().catch(() => undefined)
    return
  }
  if (ttsDisponible()) window.speechSynthesis.cancel()
}
