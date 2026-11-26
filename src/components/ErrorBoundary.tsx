import { AlertTriangle, RefreshCw } from 'lucide-react'
import { Component, type ReactNode } from 'react'

interface Props {
  children: ReactNode
}

interface State {
  error: Error | null
}

/**
 * Evita la pantalla en blanco: cualquier error de render (incluidos los de
 * una live query que lance al leer datos viejos) cae aquí y ofrece
 * reintentar sin perder los datos de Dexie.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null }

  static getDerivedStateFromError(error: Error): State {
    return { error }
  }

  componentDidCatch(error: Error, info: unknown): void {
    console.error('[bakedvis] error de interfaz:', error, info)
  }

  render(): ReactNode {
    const { error } = this.state
    if (!error) return this.props.children
    return (
      <div className="mx-auto flex min-h-svh w-full max-w-md flex-col items-center justify-center gap-3 bg-amber-50 px-6 text-center">
        <div className="rounded-full bg-red-100 p-4 text-red-700">
          <AlertTriangle size={28} />
        </div>
        <h1 className="text-lg font-bold text-stone-800">Algo falló al dibujar la pantalla</h1>
        <p className="max-w-xs text-sm text-stone-600">
          Tus datos están guardados; solo se perdió la vista. Si vuelve a pasar, reinicia la app.
        </p>
        <p className="max-w-xs break-words rounded-xl bg-white px-3 py-2 text-xs text-stone-500 shadow">
          {error.message}
        </p>
        <button
          onClick={() => this.setState({ error: null })}
          className="mt-1 flex items-center gap-2 rounded-xl bg-amber-700 px-5 py-3 text-sm font-bold text-white shadow"
        >
          <RefreshCw size={16} /> Reintentar
        </button>
      </div>
    )
  }
}
