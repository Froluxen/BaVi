import { Cpu, Mic, Send, Volume2, VolumeX } from 'lucide-react'
import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useRef, useState } from 'react'
import { procesar } from '../lib/jarvis'
import { db } from '../lib/db'
import { asegurarCerebro, useEstadoMotor } from '../lib/ia/cerebro'
import { hayOllama, leerOllama } from '../lib/ia/remoto'
import { revisarModelo, useEstadoModelo } from '../lib/ia/modelo'
import { callar, escucharUnaVez, hablar, vozDisponible } from '../lib/voice'

interface Msg {
  rol: 'yo' | 'bavi'
  texto: string
}

const CHIPS = ['Qué me falta', 'Hoy hice 30 alfajores', 'Ya compré 2 kilos de harina', 'Qué debo comprar']

export default function Jarvis() {
  const [msgs, setMsgs] = useState<Msg[]>([
    { rol: 'bavi', texto: 'Hola, soy Bavi. Pregúntame "qué me falta" o dime "hoy hice 30 alfajores".' },
  ])
  const [entrada, setEntrada] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const [escuchando, setEscuchando] = useState(false)
  const [manosLibres, setManosLibres] = useState(false)
  const [vozAlta, setVozAlta] = useState(true)
  const finRef = useRef<HTMLDivElement>(null)
  const manosRef = useRef(false)
  const motor = useEstadoMotor()
  const modelo = useEstadoModelo()
  const modoCerebro = useLiveQuery(async () => (await db.config.get('cerebro'))?.value ?? 'ia', [])
  const pilotoOllama = useLiveQuery(async () => (await db.config.get('ollama_modo'))?.value === 'presentacion', [])
  // El túnel ADB es efímero: el pill debe mostrar si el PC responde DE VERDAD,
  // no solo si el piloto está encendido en la configuración.
  const [ollamaListo, setOllamaListo] = useState<boolean | null>(null)

  useEffect(() => {
    db.config.get('voz_on').then((c) => {
      if (c?.value === '0') setVozAlta(false)
    })
  }, [])

  useEffect(() => {
    if (!pilotoOllama) {
      setOllamaListo(null)
      return
    }
    let vivo = true
    const sondear = async () => {
      const cfg = await leerOllama()
      const ok = await hayOllama(cfg.url)
      if (vivo) setOllamaListo(ok)
    }
    void sondear()
    const timer = setInterval(() => void sondear(), 5000)
    return () => {
      vivo = false
      clearInterval(timer)
    }
  }, [pilotoOllama])

  // Precarga del modelo local (si existe) al abrir la pantalla: la primera
  // frase de la sesión no tiene que esperar la carga.
  useEffect(() => {
    let vivo = true
    void (async () => {
      await revisarModelo()
      const cfg = await db.config.get('cerebro')
      if (vivo && cfg?.value !== 'reglas') void asegurarCerebro()
    })()
    return () => {
      vivo = false
    }
  }, [])

  /** Pill con el cerebro activo: Ollama del PC, IA local, reglas o carga. */
  function estadoCerebro(): { texto: string; tono: string } {
    if (pilotoOllama) {
      if (ollamaListo === false) return { texto: 'Ollama PC sin cable · reglas', tono: 'bg-amber-100 text-amber-800' }
      if (ollamaListo === null) return { texto: 'Ollama PC (comprobando…)', tono: 'bg-sky-100 text-sky-800' }
      return { texto: 'Ollama PC (piloto)', tono: 'bg-sky-100 text-sky-800' }
    }
    if (modoCerebro === 'reglas') return { texto: 'Modo reglas', tono: 'bg-stone-200 text-stone-700' }
    if (motor.fase === 'cargando') return { texto: `Cargando IA local ${motor.progreso}%`, tono: 'bg-blue-100 text-blue-800' }
    if (motor.fase === 'listo') return { texto: 'IA local activa', tono: 'bg-emerald-100 text-emerald-800' }
    if (motor.fase === 'sin-modelo' || modelo.fase === 'sin-modelo') {
      return { texto: 'Reglas · modelo sin descargar', tono: 'bg-stone-200 text-stone-700' }
    }
    if (motor.fase === 'no-soportado' || modelo.fase === 'no-soportado') {
      return { texto: 'Reglas · sin IA en este equipo', tono: 'bg-stone-200 text-stone-700' }
    }
    if (motor.fase === 'error') return { texto: 'Reglas · IA con error', tono: 'bg-amber-100 text-amber-800' }
    if (modelo.fase === 'descargando') {
      return { texto: `Descargando modelo ${modelo.progreso < 0 ? '' : `${modelo.progreso}%`}`, tono: 'bg-blue-100 text-blue-800' }
    }
    return { texto: 'Preparando…', tono: 'bg-stone-200 text-stone-700' }
  }

  useEffect(() => {
    finRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [msgs])

  async function toggleVoz() {
    const v = !vozAlta
    setVozAlta(v)
    await db.config.put({ key: 'voz_on', value: v ? '1' : '0' })
    if (!v) callar()
  }

  async function enviar(texto: string) {
    const t = texto.trim()
    if (!t || ocupado) return
    const historial = msgs.slice(-6)
    setEntrada('')
    setMsgs((m) => [...m, { rol: 'yo', texto: t }])
    setOcupado(true)
    const { texto: r } = await procesar(t, historial)
    setMsgs((m) => [...m, { rol: 'bavi', texto: r }])
    if (vozAlta) hablar(r)
    setOcupado(false)
  }

  async function unaEscucha(): Promise<string | null> {
    try {
      setEscuchando(true)
      return await escucharUnaVez()
    } catch {
      return null
    } finally {
      setEscuchando(false)
    }
  }

  async function hablarTap() {
    const t = await unaEscucha()
    if (t) await enviar(t)
  }

  async function cicloManosLibres() {
    manosRef.current = true
    setManosLibres(true)
    while (manosRef.current) {
      const t = await unaEscucha()
      if (!manosRef.current) break
      if (t) await enviar(t)
      // pequeña pausa entre escuchas
      await new Promise((r) => setTimeout(r, 400))
    }
  }

  function detenerManosLibres() {
    manosRef.current = false
    setManosLibres(false)
  }

  useEffect(() => () => { manosRef.current = false }, [])

  return (
    <div className="flex min-h-[60svh] flex-col space-y-3">
      <div className="flex items-center justify-between">
        <div className="flex gap-1.5 overflow-x-auto pb-1">
          {CHIPS.map((c) => (
            <button key={c} onClick={() => enviar(c)} disabled={ocupado}
              className="shrink-0 rounded-full bg-white px-4 py-2 text-xs font-bold text-amber-900 shadow disabled:opacity-50">
              {c}
            </button>
          ))}
        </div>
        <button onClick={toggleVoz} aria-label="Voz alta" className="ml-2 shrink-0 rounded-full bg-white p-2.5 shadow">
          {vozAlta ? <Volume2 size={17} /> : <VolumeX size={17} />}
        </button>
      </div>

      <div className="flex items-center gap-1.5">
        <span className={`flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-bold ${estadoCerebro().tono}`}>
          <Cpu size={12} /> {estadoCerebro().texto}
        </span>
        {modelo.fase === 'descargando' && modelo.progreso >= 0 && (
          <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-stone-200">
            <span className="block h-full bg-blue-600 transition-all" style={{ width: `${modelo.progreso}%` }} />
          </span>
        )}
      </div>

      <div className="flex-1 space-y-2">
        {msgs.map((m, i) => (
          <div key={i} className={`max-w-[85%] rounded-3xl px-4 py-3 text-sm shadow ${
            m.rol === 'yo' ? 'ml-auto bg-amber-700 text-white' : 'bg-white text-stone-800'
          }`}>
            {m.texto}
          </div>
        ))}
        {ocupado && <p className="text-xs text-stone-400">Bavi pensando…</p>}
        <div ref={finRef} />
      </div>

      <div className="flex gap-2">
        <input value={entrada} onChange={(e) => setEntrada(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') enviar(entrada) }}
          placeholder="Escribe o habla…" className="flex-1 rounded-xl border border-amber-200 bg-white px-3 py-2.5 text-sm" />
        <button onClick={() => enviar(entrada)} disabled={ocupado} aria-label="Enviar"
          className="rounded-xl bg-stone-800 px-3.5 text-white disabled:opacity-50">
          <Send size={17} />
        </button>
      </div>

      {vozDisponible() && !manosLibres && (
        <button onClick={hablarTap} disabled={ocupado}
          className={`flex w-full items-center justify-center gap-2 rounded-2xl py-5 text-xl font-bold text-white shadow ${
            escuchando ? 'animate-pulse bg-red-700' : 'bg-amber-700'
          }`}>
          <Mic size={30} /> {escuchando ? 'Escuchando…' : 'Hablar'}
        </button>
      )}
      {vozDisponible() && (
        manosLibres ? (
          <button onClick={detenerManosLibres} className="w-full rounded-2xl bg-red-700 py-3 text-sm font-bold text-white shadow">
            Detener modo cocina (manos libres)
          </button>
        ) : (
          <button onClick={cicloManosLibres} disabled={ocupado}
            className="w-full rounded-2xl bg-white py-2.5 text-xs font-bold text-stone-600 shadow">
            Modo cocina: escucha continua
          </button>
        )
      )}
    </div>
  )
}
