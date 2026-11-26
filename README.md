# BaVi — Bakedvis

PWA / app Capacitor de inventario para un obrador de horneados, con asistente conversacional **Bavi**. Todo el manejo de datos es local (IndexedDB vía Dexie); la IA puede funcionar con reglas, con un modelo en el teléfono o con Ollama en la PC.

## Funcionalidades

- **Bavi**: chat con voz (reconocimiento y síntesis), primera pestaña de la app, con setup conversacional guiado.
- **Inventario**: insumos y productos, stocks, mínimos de seguridad, entradas y ajustes.
- **Recetas**: composición de productos con rinde; consulta y modificación por lenguaje natural.
- **Producciones**: consulta de viabilidad (necesario, disponible, faltantes y capacidad máxima), registro y anulación con devolución de stock.
- **Lista de compras**: generación a partir de faltantes y adición de ítems por comando.
- **Persistencia local**: sin backend ni cuenta; los datos viven en el dispositivo.

## Modos de IA

El modo se controla desde `config.cerebro` / `config.ollama_modo` en Ajustes:

| Modo | Descripción |
|---|---|
| `reglas` | Motor determinista, sin modelo. Útil para pruebas; **desactiva también el piloto remoto**. |
| `local` | Modelo GGUF en el dispositivo mediante `llama-cpp-capacitor`. |
| `pc` (presentación) | Piloto con Ollama en la PC (`http://127.0.0.1:11434`), por `adb reverse tcp:11434 tcp:11434`. |

La demo se presenta con el piloto de PC: modelo `hf.co/openbmb/MiniCPM5-2B-GGUF:Q4_K_M` (o `Qwen3.5-2B-Uncensored-HauhauCS-Aggressive:Q4_K_M`).

## Desarrollo

Requiere Node 20+ y, para Android, JDK/SDK de Android y Gradle disponible en `PATH`.

```bash
npm install          # el postinstall aplica parches JNI a llama-cpp-capacitor
npm run dev          # servidor Vite
npm run verify       # emoji + lint + pruebas + build
npm run apk          # build + cap sync + assembleDebug
```

## Pruebas en dispositivo

Con un teléfono con depuración USB y `window.__bakedvis` expuesto (build de depuración):

```bash
adb reverse tcp:11434 tcp:11434      # Ollama de la PC (se pierde al desconectar)
adb forward --remove-all             # limpia forwards viejos que bloquean CDP
node scripts/probar-dispositivo.mjs  # suite principal
node scripts/probar-setup.mjs --ia=pc
node scripts/probar-ollama.mjs       # piloto con Ollama
```

Antes de cualquier suite que borre datos, guardar un respaldo:

```bash
node scripts/respaldo.mjs guardar
node scripts/respaldo.mjs restaurar <archivo>
```

`scripts/preparar-demo-manual.mjs` crea (o recicla) el fixture de la demo: **Empanada de queso** con sus insumos, receta y stocks iniciales.

## Notas

- `android/app/src/main/res/xml/network_security_config.xml` habilita HTTP solo en `127.0.0.1` para el piloto de PC; Android bloquea el HTTP salente por defecto.
- El prompt remoto lista 17 tools; el modo `reglas` y el piloto son suficientes para la demo. El spec completo de funciones está en `especificaci_n_de_funciones_ia_bavi.md`.
- Este repositorio no contiene datos personales ni credenciales; los respaldos se guardan fuera del proyecto.

Más detalle de decisiones y estado en `PLAN_BAKEDVIS.md` y `BAKEDVIS_Reporte_Revision.md`.
