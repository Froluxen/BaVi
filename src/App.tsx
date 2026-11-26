import { useLiveQuery } from 'dexie-react-hooks'
import { BookOpen, ChefHat, Flame, History, Home, Mic, Package, ReceiptText, Settings } from 'lucide-react'
import { useState } from 'react'
import { ErrorBoundary } from './components/ErrorBoundary'
import Ajustes from './pages/Ajustes'
import Compras from './pages/Compras'
import Historial from './pages/Historial'
import Inicio, { type TabId } from './pages/Inicio'
import Inventario from './pages/Inventario'
import Jarvis from './pages/Jarvis'
import Onboarding from './pages/Onboarding'
import Producir from './pages/Producir'
import Recetas from './pages/Recetas'
import { db } from './lib/db'

const TABS: { id: TabId; label: string; Icon: typeof Home }[] = [
  { id: 'jarvis', label: 'Bavi', Icon: Mic },
  { id: 'inicio', label: 'Inicio', Icon: Home },
  { id: 'inventario', label: 'Inventario', Icon: Package },
  { id: 'producir', label: 'Producir', Icon: Flame },
  { id: 'compras', label: 'Compras', Icon: ReceiptText },
]

export default function App() {
  const [tab, setTab] = useState<TabId>('jarvis')
  const [subProducir, setSubProducir] = useState<'producir' | 'recetas'>('producir')
  const [subInv, setSubInv] = useState<'lista' | 'historial'>('lista')
  const [ajustes, setAjustes] = useState(false)
  const flag = useLiveQuery(() => db.config.get('onboarding_completado'), [])
  // Sin latch: todas las salidas del onboarding dejan flag en '1', así que
  // "Rehacer setup" (flag a '0') vuelve a mostrarlo siempre.
  if (flag?.value !== '1') {
    return <Onboarding onTerminar={(irA) => { if (irA) setTab(irA) }} />
  }

  return (
    <div className="mx-auto flex min-h-svh w-full max-w-md flex-col bg-amber-50 text-stone-900">
      <header className="arriba-segura sticky top-0 z-10 flex items-center justify-between bg-amber-900 px-4 py-3 text-amber-50">
        <div>
          <h1 className="flex items-center gap-2 text-lg font-bold">
            <ChefHat size={22} /> Bakedvis
          </h1>
          <p className="text-xs opacity-80">Datos 100% locales · voz cuando esté disponible</p>
        </div>
        <button onClick={() => setAjustes((v) => !v)} aria-label="Ajustes" className="rounded-full bg-amber-800 p-2.5">
          <Settings size={18} />
        </button>
      </header>

      <main className="flex-1 px-4 py-4 pb-24">
        <ErrorBoundary key={`${tab}-${ajustes}`}>
        {ajustes ? (
          <Ajustes onCerrar={() => setAjustes(false)} />
        ) : (
          <>
        {tab === 'inicio' && <Inicio onIr={setTab} />}
        {tab === 'inventario' && (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2 rounded-2xl bg-white p-1.5 shadow">
              <button onClick={() => setSubInv('lista')} className={`flex items-center justify-center gap-1.5 rounded-xl py-2 text-sm font-bold ${subInv === 'lista' ? 'bg-amber-700 text-white' : 'text-stone-500'}`}>
                <Package size={16} /> Insumos
              </button>
              <button onClick={() => setSubInv('historial')} className={`flex items-center justify-center gap-1.5 rounded-xl py-2 text-sm font-bold ${subInv === 'historial' ? 'bg-amber-700 text-white' : 'text-stone-500'}`}>
                <History size={16} /> Historial
              </button>
            </div>
            {subInv === 'lista' ? <Inventario /> : <Historial />}
          </div>
        )}
        {tab === 'compras' && <Compras />}
        {tab === 'producir' && (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2 rounded-2xl bg-white p-1.5 shadow">
              <button onClick={() => setSubProducir('producir')} className={`flex items-center justify-center gap-1.5 rounded-xl py-2 text-sm font-bold ${subProducir === 'producir' ? 'bg-amber-700 text-white' : 'text-stone-500'}`}>
                <Flame size={16} /> Producir
              </button>
              <button onClick={() => setSubProducir('recetas')} className={`flex items-center justify-center gap-1.5 rounded-xl py-2 text-sm font-bold ${subProducir === 'recetas' ? 'bg-amber-700 text-white' : 'text-stone-500'}`}>
                <BookOpen size={16} /> Recetas
              </button>
            </div>
            {subProducir === 'producir' ? <Producir /> : <Recetas />}
          </div>
        )}
        {tab !== 'inicio' && tab !== 'inventario' && tab !== 'producir' && tab !== 'compras' && tab !== 'jarvis' && (
          <section className="rounded-2xl bg-white p-4 shadow">
            <h2 className="font-semibold capitalize">{tab}</h2>
            <p className="text-sm text-stone-500">Pantalla en construcción (F1).</p>
          </section>
        )}
        {tab === 'jarvis' && <Jarvis />}
          </>
        )}
        </ErrorBoundary>
      </main>

      <nav className="fixed bottom-0 left-1/2 w-full max-w-md -translate-x-1/2 border-t border-amber-200 bg-white px-2 pb-[env(safe-area-inset-bottom)] pt-2">
        <div className="grid grid-cols-5 gap-1">
          {TABS.map(({ id, label, Icon }) => (
            <button
              key={id}
              onClick={() => { setTab(id); setAjustes(false) }}
              className={`flex flex-col items-center gap-0.5 rounded-xl py-2 text-[11px] font-medium ${
                tab === id ? 'bg-amber-100 text-amber-900' : 'text-stone-500'
              }`}
            >
              <Icon size={22} />
              {label}
            </button>
          ))}
        </div>
      </nav>
    </div>
  )
}
