import { useLiveQuery } from 'dexie-react-hooks'
import { Brain, Cpu, Download, Settings2, Trash2, Upload, Volume2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { db } from '../lib/db'
import { liberarCerebro } from '../lib/ia/cerebro'
import { borrarModelo, descargarModelo, leerEstadoModelo, MODELO, revisarModelo, useEstadoModelo } from '../lib/ia/modelo'
import { leerOllama, probarOllama } from '../lib/ia/remoto'
import { hablar, ttsDisponible, callar } from '../lib/voice'

const TABLAS = ['productos', 'recetas', 'receta_detalle', 'insumos', 'producciones', 'movimientos', 'aliases', 'config'] as const

export default function Ajustes({ onCerrar }: { onCerrar: () => void }) {
  const nombre = useLiveQuery(async () => (await db.config.get('nombre_negocio'))?.value ?? '', [])
  const voz = useLiveQuery(async () => (await db.config.get('voz_on'))?.value ?? '1', [])
  const conteos = useLiveQuery(async () => {
    const out: Record<string, number> = {}
    for (const t of TABLAS) out[t] = await db.table(t).count()
    return out
  }, [])
  const [valNombre, setValNombre] = useState<string | null>(null)
  const [info, setInfo] = useState('')
  const [armado, setArmado] = useState<'importar' | 'borrar' | null>(null)
  const [armadoIa, setArmadoIa] = useState(false)
  const ia = useEstadoModelo()
  const cerebroCfg = useLiveQuery(async () => (await db.config.get('cerebro'))?.value ?? 'ia', [])
  const ollama = useLiveQuery(async () => leerOllama(), [])
  const [valUrl, setValUrl] = useState<string | null>(null)
  const [valModelo, setValModelo] = useState<string | null>(null)

  useEffect(() => {
    void revisarModelo()
  }, [])

  async function toggleCerebro() {
    const v = cerebroCfg === 'reglas' ? 'ia' : 'reglas'
    await db.config.put({ key: 'cerebro', value: v })
    if (v === 'reglas') await liberarCerebro()
    setInfo(v === 'reglas' ? 'Bavi quedó en modo reglas.' : 'Bavi usará la IA local cuando haya modelo.')
  }

  async function toggleOllama() {
    const v = ollama?.activo ? 'apagado' : 'presentacion'
    await db.config.put({ key: 'ollama_modo', value: v })
    setInfo(
      v === 'apagado'
        ? 'Piloto apagado: Bavi vuelve a lo de siempre.'
        : 'Piloto encendido: Bavi preguntará primero al PC (con el cable USB puesto).',
    )
  }

  async function probarConexion() {
    setInfo('Probando conexión con el PC…')
    const r = await probarOllama((await leerOllama()).url)
    setInfo(r.bien ? `PC conectado: ${r.detalle}.` : `Sin conexión: ${r.detalle}. Revisa el cable y que Ollama esté corriendo.`)
  }

  async function descargarIA() {
    setInfo('')
    await descargarModelo()
    setInfo(
      leerEstadoModelo().fase === 'disponible'
        ? 'Modelo descargado. Bavi ya puede usar la IA local.'
        : leerEstadoModelo().mensaje || 'La descarga no terminó; reintenta.',
    )
  }

  async function borrarIA() {
    await liberarCerebro()
    await borrarModelo()
    setArmadoIa(false)
    setInfo('Modelo borrado. Bavi sigue con las reglas.')
  }

  function textoEstadoIA(): string {
    switch (ia.fase) {
      case 'disponible': return 'Modelo listo: la IA local está disponible.'
      case 'sin-modelo': return 'Sin modelo descargado: Bavi usa las reglas de siempre.'
      case 'descargando': return ia.progreso >= 0 ? `Descargando… ${ia.progreso}%` : 'Descargando…'
      case 'verificando': return 'Verificando el archivo descargado…'
      case 'no-soportado': return 'Este equipo no puede correr la IA: Bavi usa las reglas.'
      case 'error': return ia.mensaje || 'Falló la descarga. Puedes reintentar.'
      default: return 'Comprobando el modelo…'
    }
  }

  async function guardarNombre(v: string) {
    setValNombre(v)
    await db.config.put({ key: 'nombre_negocio', value: v })
  }

  async function toggleVoz() {
    const v = voz === '0' ? '1' : '0'
    await db.config.put({ key: 'voz_on', value: v })
    if (v === '0') callar()
  }

  async function exportar() {
    try {
      const data: Record<string, unknown[]> = {}
      for (const t of TABLAS) data[t] = await db.table(t).toArray()
      const blob = new Blob([JSON.stringify({ app: 'bakedvis', version: 2, fecha: new Date().toISOString(), data })], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `bakedvis-${new Date().toISOString().slice(0, 10)}.json`
      a.click()
      URL.revokeObjectURL(url)
      await db.config.put({ key: 'ultimo_backup', value: new Date().toISOString() })
      setInfo('Copia exportada. Guárdala fuera del teléfono.')
    } catch (e) {
      setInfo(e instanceof Error ? e.message : 'Error al exportar')
    }
  }

  async function importarArchivo(f: File) {
    try {
      const texto = await f.text()
      const json = JSON.parse(texto) as { app?: string; data?: Record<string, unknown[]> }
      if (json.app !== 'bakedvis' || !json.data) throw new Error('Archivo inválido: no es una copia Bakedvis')
      await db.transaction('rw', TABLAS.map((t) => db.table(t)), async () => {
        for (const t of TABLAS) {
          await db.table(t).clear()
          const filas = json.data![t]
          if (Array.isArray(filas) && filas.length > 0) await db.table(t).bulkAdd(filas)
        }
      })
      setArmado(null)
      setInfo('Copia importada correctamente.')
    } catch (e) {
      setInfo(e instanceof Error ? e.message : 'Error al importar')
    }
  }

  async function borrarTodo() {
    await db.transaction('rw', TABLAS.map((t) => db.table(t)), async () => {
      for (const t of TABLAS) await db.table(t).clear()
    })
    setArmado(null)
    setInfo('Todo borrado. Se abrirá el setup inicial.')
  }

  async function rehacerSetup() {
    await db.config.put({ key: 'onboarding_completado', value: '0' })
    setInfo('Setup reactivado. Reinicia la vista para recorrerlo (tus datos se conservan).')
  }

  const input = 'w-full rounded-xl border border-amber-200 bg-white px-3 py-2 text-sm'

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <Settings2 size={20} />
        <h2 className="text-lg font-bold">Ajustes</h2>
        <button onClick={onCerrar} className="ml-auto rounded-xl bg-white px-3 py-1.5 text-xs font-bold shadow">Volver</button>
      </div>

      <section className="rounded-2xl bg-white p-3 shadow">
        <h3 className="text-sm font-bold">Negocio</h3>
        <input value={valNombre ?? nombre ?? ''} onChange={(e) => guardarNombre(e.target.value)}
          placeholder="Nombre del emprendimiento" className={`${input} mt-1.5`} />
      </section>

      <section className="rounded-2xl bg-white p-3 shadow">
        <h3 className="text-sm font-bold">Voz</h3>
        <div className="mt-1.5 flex items-center gap-2">
          <button onClick={toggleVoz} className={`flex-1 rounded-xl py-2 text-sm font-bold ${voz !== '0' ? 'bg-amber-700 text-white' : 'bg-stone-200 text-stone-600'}`}>
            Respuestas habladas: {voz !== '0' ? 'activadas' : 'apagadas'}
          </button>
          {ttsDisponible() && (
            <button onClick={() => hablar('Hola, soy Bavi, tu ayudante de inventario')} aria-label="Probar voz" className="rounded-xl bg-white p-2.5 shadow">
              <Volume2 size={17} />
            </button>
          )}
        </div>
      </section>

      <section className="space-y-2 rounded-2xl bg-white p-3 shadow">
        <h3 className="flex items-center gap-1.5 text-sm font-bold">
          <Brain size={15} /> IA local (Bavi)
        </h3>
        <p className="text-xs text-stone-500">
          {MODELO.nombre} · {MODELO.cuantizacion} · {(MODELO.bytes / 1e9).toFixed(2)} GB · se instala solo en este teléfono.
        </p>
        <p className="rounded-xl bg-amber-50 px-2.5 py-2 text-xs font-semibold text-stone-700">{textoEstadoIA()}</p>
        {(ia.fase === 'descargando' || ia.fase === 'verificando') && (
          <div className="h-2 w-full overflow-hidden rounded-full bg-stone-200">
            <div
              className="h-full bg-amber-600 transition-all"
              style={{ width: ia.progreso >= 0 ? `${ia.progreso}%` : '35%' }}
            />
          </div>
        )}
        {(ia.fase === 'sin-modelo' || ia.fase === 'error') && (
          <button onClick={descargarIA}
            className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-amber-700 py-2.5 text-sm font-bold text-white shadow disabled:opacity-60">
            <Download size={15} /> {ia.fase === 'error' ? 'Reintentar descarga' : `Descargar modelo (${(MODELO.bytes / 1e9).toFixed(2)} GB)`}
          </button>
        )}
        {ia.fase === 'disponible' && (
          <>
            <button onClick={toggleCerebro}
              className={`flex w-full items-center justify-center gap-1.5 rounded-xl py-2.5 text-sm font-bold ${
                cerebroCfg === 'reglas' ? 'bg-stone-200 text-stone-700' : 'bg-emerald-700 text-white shadow'
              }`}>
              <Cpu size={15} /> Cerebro: {cerebroCfg === 'reglas' ? 'modo reglas' : 'IA local'}
            </button>
            {armadoIa ? (
              <div className="rounded-xl bg-red-50 p-2.5 text-xs">
                <p className="font-bold text-red-800">Se borrará el modelo ({(MODELO.bytes / 1e9).toFixed(2)} GB). Bavi volverá a las reglas.</p>
                <div className="mt-1.5 grid grid-cols-2 gap-2">
                  <button onClick={borrarIA} className="rounded-lg bg-red-700 py-2 font-bold text-white">Sí, borrar</button>
                  <button onClick={() => setArmadoIa(false)} className="rounded-lg bg-white py-2 font-bold shadow">Cancelar</button>
                </div>
              </div>
            ) : (
              <button onClick={() => setArmadoIa(true)}
                className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-white py-2.5 text-sm font-bold text-red-700 shadow">
                <Trash2 size={15} /> Borrar modelo de IA
              </button>
            )}
          </>
        )}
        <p className="text-[11px] text-stone-400">
          Tras la primera descarga funciona sin internet. La IA propone; nunca descuenta nada sin tu confirmación.
        </p>
      </section>

      <section className="space-y-2 rounded-2xl bg-white p-3 shadow">
        <h3 className="flex items-center gap-1.5 text-sm font-bold">
          <Brain size={15} /> Piloto presentación (temporal)
        </h3>
        <p className="text-xs text-stone-500">
          Usa el Ollama del PC por el cable USB. Solo para la demo; se quita después.
        </p>
        <button onClick={toggleOllama}
          className={`flex w-full items-center justify-center gap-1.5 rounded-xl py-2.5 text-sm font-bold ${
            ollama?.activo ? 'bg-sky-700 text-white shadow' : 'bg-stone-200 text-stone-700'
          }`}>
          <Cpu size={15} /> Piloto Ollama: {ollama?.activo ? 'encendido' : 'apagado'}
        </button>
        {ollama?.activo && (
          <>
            <label className="block text-[11px] font-bold text-stone-500">URL del PC
              <input value={valUrl ?? ollama.url} onChange={(e) => { setValUrl(e.target.value); void db.config.put({ key: 'ollama_url', value: e.target.value }) }}
                className="mt-0.5 w-full rounded-lg bg-stone-100 px-2 py-1.5 font-normal text-stone-800" />
            </label>
            <label className="block text-[11px] font-bold text-stone-500">Modelo
              <input value={valModelo ?? ollama.modelo} onChange={(e) => { setValModelo(e.target.value); void db.config.put({ key: 'ollama_modelo', value: e.target.value }) }}
                className="mt-0.5 w-full rounded-lg bg-stone-100 px-2 py-1.5 font-normal text-stone-800" />
            </label>
            <button onClick={probarConexion}
              className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-white py-2 text-sm font-bold text-sky-800 shadow">
              Probar conexión
            </button>
          </>
        )}
      </section>

      <section className="space-y-2 rounded-2xl bg-white p-3 shadow">
        <h3 className="text-sm font-bold">Datos y respaldo</h3>
        <p className="text-xs text-stone-500">
          {(conteos?.insumos ?? 0)} insumos · {(conteos?.productos ?? 0)} productos · {(conteos?.movimientos ?? 0)} movimientos
        </p>
        <button onClick={exportar} className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-stone-800 py-2.5 text-sm font-bold text-white">
          <Download size={15} /> Exportar copia
        </button>
        <button onClick={() => setArmado(armado === 'importar' ? null : 'importar')}
          className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-white py-2.5 text-sm font-bold text-stone-700 shadow">
          <Upload size={15} /> Importar copia
        </button>
        {armado === 'importar' && (
          <ImportarConfirm onElegir={importarArchivo} onCancelar={() => setArmado(null)} />
        )}
        <button onClick={() => setArmado(armado === 'borrar' ? null : 'borrar')}
          className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-white py-2.5 text-sm font-bold text-red-700 shadow">
          <Trash2 size={15} /> Borrar todo
        </button>
        {armado === 'borrar' && (
          <div className="rounded-xl bg-red-50 p-2.5 text-xs">
            <p className="font-bold text-red-800">Se borrará todo sin retorno. ¿Segura/o?</p>
            <div className="mt-1.5 grid grid-cols-2 gap-2">
              <button onClick={borrarTodo} className="rounded-lg bg-red-700 py-2 font-bold text-white">Sí, borrar</button>
              <button onClick={() => setArmado(null)} className="rounded-lg bg-white py-2 font-bold shadow">Cancelar</button>
            </div>
          </div>
        )}
        <button onClick={rehacerSetup} className="w-full rounded-xl bg-amber-100 py-2.5 text-sm font-bold text-amber-900">
          Rehacer setup inicial (conserva datos)
        </button>
        {info && <p className="text-xs text-stone-600">{info}</p>}
      </section>
    </div>
  )
}

function ImportarConfirm({ onElegir, onCancelar }: { onElegir: (f: File) => void; onCancelar: () => void }) {
  return (
    <div className="rounded-xl bg-amber-50 p-2.5 text-xs">
      <p className="font-bold">La importación REEMPLAZA todo lo actual. Exporta primero si tienes dudas.</p>
      <label className="mt-1.5 block cursor-pointer rounded-lg bg-amber-700 py-2 text-center font-bold text-white">
        Elegir archivo JSON
        <input type="file" accept="application/json" className="hidden" onChange={(e) => {
          const f = e.target.files?.[0]
          if (f) onElegir(f)
        }} />
      </label>
      <button onClick={onCancelar} className="mt-1.5 w-full rounded-lg bg-white py-2 font-bold shadow">Cancelar</button>
    </div>
  )
}
