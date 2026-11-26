import { useLiveQuery } from 'dexie-react-hooks'
import { AlertTriangle, Check, Share2, ShoppingCart } from 'lucide-react'
import { useState } from 'react'
import { calcularCompras, registrarEntrada, type CompraSugerida } from '../lib/core'

const GRUPOS = [
  { id: 'critica', titulo: 'Crítico — se acabó' },
  { id: 'alta', titulo: 'Pronto — menos de la mitad del mínimo' },
  { id: 'media', titulo: 'Bajo — llegó al mínimo' },
] as const

export default function Compras() {
  // Se recalcula solo cuando cambian las tablas que lee calcularCompras
  const lista = useLiveQuery(() => calcularCompras(), [])
  const [abiertoId, setAbiertoId] = useState<number | null>(null)
  const [todoOk, setTodoOk] = useState('')

  async function comprarTodo() {
    const items = lista ?? []
    for (const s of items) {
      await registrarEntrada(s.insumo_id, s.a_comprar, s.unidad_base, 'entrada')
    }
    setTodoOk(`Registradas ${items.length} compras sugeridas`)
  }

  function compartirWhatsApp() {
    const items = lista ?? []
    const lineas = items.map(
      (s) => `- ${s.insumo_nombre}: comprar ${s.a_comprar} ${s.unidad_base} (tienes ${s.stock_actual})`,
    )
    const texto = `Compras Bakedvis:\n${lineas.join('\n') || 'Nada pendiente'}\n`
    window.open(`https://wa.me/?text=${encodeURIComponent(texto)}`, '_blank')
  }

  if (!lista) return <p className="text-sm text-stone-500">Calculando…</p>

  return (
    <div className="space-y-3">
      {lista.length === 0 && (
        <div className="flex flex-col items-center gap-2 rounded-2xl bg-white p-6 text-center shadow">
          <ShoppingCart size={30} className="text-green-600" />
          <p className="font-semibold">Todo abastecido</p>
          <p className="text-sm text-stone-500">Ningún insumo está por debajo de su mínimo.</p>
        </div>
      )}

      {GRUPOS.map((g) => {
        const items = lista.filter((s) => s.prioridad === g.id)
        if (items.length === 0) return null
        return (
          <section key={g.id}>
            <h3 className="mb-1.5 text-sm font-bold text-stone-700">{g.titulo} ({items.length})</h3>
            <div className="space-y-2">
              {items.map((s) => (
                <FilaCompra
                  key={s.insumo_id}
                  s={s}
                  abierto={abiertoId === s.insumo_id}
                  onAbrir={() => setAbiertoId(abiertoId === s.insumo_id ? null : s.insumo_id)}
                />
              ))}
            </div>
          </section>
        )
      })}

      {lista.length > 0 && (
        <div className="grid grid-cols-2 gap-2">
          <button onClick={compartirWhatsApp} className="flex items-center justify-center gap-1.5 rounded-xl bg-white py-2.5 text-sm font-bold text-stone-700 shadow">
            <Share2 size={15} /> WhatsApp
          </button>
          <button onClick={comprarTodo} className="flex items-center justify-center gap-1.5 rounded-xl bg-amber-700 py-2.5 text-sm font-bold text-white">
            <Check size={15} /> Compré todo
          </button>
        </div>
      )}
      {todoOk && <p className="text-xs text-green-800">{todoOk}</p>}
    </div>
  )
}

function FilaCompra({ s, abierto, onAbrir }: { s: CompraSugerida; abierto: boolean; onAbrir: () => void }) {
  const [cant, setCant] = useState(String(s.a_comprar))
  const [info, setInfo] = useState('')

  async function confirmarCompra() {
    try {
      setInfo('')
      const n = Number(cant)
      if (!n || n <= 0) throw new Error('Cantidad mayor a 0')
      // Se registra lo REALMENTE comprado (puede diferir de lo sugerido)
      await registrarEntrada(s.insumo_id, n, s.unidad_base, 'entrada')
    } catch (e) {
      setInfo(e instanceof Error ? e.message : 'Error')
    }
  }

  const borde =
    s.prioridad === 'critica'
      ? 'border-l-4 border-l-red-600'
      : s.prioridad === 'alta'
        ? 'border-l-4 border-l-orange-500'
        : 'border-l-4 border-l-yellow-500'

  return (
    <div className={`rounded-2xl bg-white p-3 shadow ${borde}`}>
      <button onClick={onAbrir} className="w-full text-left">
        <div className="flex items-center justify-between gap-2">
          <span className="font-semibold capitalize">{s.insumo_nombre}</span>
          <span className="text-sm font-bold text-amber-900">
            {s.a_comprar} {s.unidad_base}
          </span>
        </div>
        <div className="mt-0.5 flex items-center gap-1.5 text-xs text-stone-500">
          <span>tienes {s.stock_actual} {s.unidad_base}</span>
          {s.estimado && (
            <span className="flex items-center gap-0.5 rounded-full bg-stone-100 px-1.5 py-0.5 text-[10px] font-semibold text-stone-600">
              <AlertTriangle size={10} /> estimado
            </span>
          )}
        </div>
      </button>
      {abierto && (
        <div className="mt-2 flex gap-2 border-t border-amber-100 pt-2">
          <input
            value={cant}
            onChange={(e) => setCant(e.target.value)}
            type="number"
            min="0"
            className="flex-1 rounded-xl border border-amber-200 px-3 py-2 text-sm"
          />
          <span className="self-center text-xs text-stone-500">{s.unidad_base}</span>
          <button onClick={confirmarCompra} className="flex items-center gap-1 rounded-xl bg-green-700 px-3 py-2 text-sm font-bold text-white">
            <Check size={15} /> Comprado
          </button>
        </div>
      )}
      {info && <p className="mt-1 text-xs text-red-700">{info}</p>}
    </div>
  )
}
