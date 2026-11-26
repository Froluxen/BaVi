# PLAN BAKEDVIS — Jarvis PWA local para inventario de horneados

> Estado: planeación aprobada 2026-09-29, revisada 2026-10-01. Datos y lógica 100% locales (Dexie/parser/dominio sin servidor). Voz usa Web Speech API cuando está disponible; texto siempre funciona como fallback.

## 1. Visión y constraints
- App mobile instalable (PWA) para emprendimientos de horneados y masitas.
- Un solo negocio, un usuario, sin login.
- Solo control de inventario. Nada de costos, moneda, precios, ganancias.
- Todo por voz por defecto (Web Speech API cuando esté disponible), texto como fallback garantizado.
- Datos y lógica 100% locales: Dexie.js (IndexedDB) + backup JSON. Sin Supabase por ahora. El reconocimiento de voz depende del navegador y NO se garantiza offline.
- Funciones MVP: onboarding setup minuto 1, inventario, recetas con rendimiento, descontar por producción diaria, lista de compras automática, Jarvis voz.

## 2. Stack
- Vite + React + TypeScript + TailwindCSS + vite-plugin-pwa (Workbox).
- Dexie.js para IndexedDB. `dexie-react-hooks` para live queries.
- Iconos: `lucide-react` outline (tree-shakeable, ~1 KB por icono). **Política 0 emojis**: prohibido emoji en UI, strings, TTS y notificaciones; estados con color + icono + texto. Verificación: `npm run check:emoji`.
- Web Speech API es-ES (Recognition + Synthesis, cuando esté disponible en el navegador), sin LLM de pago. Parser local por regex + matching exacta→normalización→alias→fuzzy.
- Deploy opcional Vercel/Netlify. Núcleo funciona 100% offline; STT puede requerir red según navegador.

## 3. Modelo de datos (Dexie v2 — Rev.2026-10-01)
```
productos(id, nombre, metodo[horneado|frito|mixto|otro], prod_diaria_est:number|null)
recetas(id, producto_id, rinde_piezas:number, es_estimada:boolean)
receta_detalle(id, receta_id, insumo_id, cantidad:number, unidad, tipo[ingrediente|consumible], modo[por_unidad|por_lote])
insumos(id, nombre, unidad_base[g|kg|ml|L|unid|garrafa], stock_actual, stock_minimo, stock_objetivo, dias_compra_frecuencia=7, es_aprox:boolean)
producciones(id, fecha_hora, producto_id, cantidad)
movimientos(id, fecha_hora, insumo_id, tipo[entrada|salida|produccion|ajuste_inicial|ajuste|correccion], cantidad, referencia_id:number|null)
config(key, value) // nombre_negocio, voz_on, onboarding_completado, ultimo_backup
aliases(id, entidad_tipo[producto|insumo], entidad_id, texto) // F2, no F0
```
- REGLA INVIOLABLE: ningún cambio de stock sin movimiento (ver `src/lib/core.ts`).
- Unidades con dimensión (`src/lib/units.ts`): mass(g,kg) | volume(ml,L) | count(unid) | container(garrafa). 1kg=1000g, 1L=1000ml. Operaciones entre dimensiones distintas → error. Garrafa jamás se convierte.
- `consumo por_unidad = cantidad × piezas` · `por_lote = cantidad × (piezas / rinde)` (parciales permitidos).
- Stock negativo interno permitido; UI muestra `Faltante: X`. Compras: `objetivo − stock_actual`.
- Corrección de producción = movimiento inverso `correccion`, nunca edición in-place (conserva historial vía `referencia_id`).
- Estados derivados (crítico/días/prioridad) se calculan en tiempo real, no se almacenan. Estimados siempre con badge `≈` / `⚠ basado en estimado`.
- Normalización interna a base: g, ml, unid. 1kg=1000g, 1L=1000ml, 1 garrafa=1unid.
- `cantidad_por_unidad = cantidad_lote / rinde_piezas`.
- Consumible aprox (gas, papel): descuenta igual pero no bloquea si falta.

## 4. Onboarding v2 — setup minuto 1 (voz-first)
P0 Bienvenida: saludo TTS, nombre negocio, permiso mic. Botón grande Sí empecemos.
P1 Productos + producción diaria: "¿Qué horneas? Dime uno por uno". Por cada uno: "¿Cuántos haces al día aprox? Di no sé si no sabes". Chips [alfajores, empanadas, queques, pan casero, galletas, donas] + añadir por voz. Guarda prod_diaria_est o null.
P2 Receta por producto (loop):
  a) Ingredientes en lote real: "¿Qué lleva tu receta de X? Dímela como la haces". Parser cantidad+unidad+insumo. Insumos se infieren, no se preguntan aparte.
  b) Rendimiento: "¿Esa receta para cuántas piezas rinde?". Si no sabe -> sugerir 20-30 según tipo, marca es_estimada=true.
  c) Extras preparación: "¿Necesitas algo extra que no va en la masa? Ej aceite, gas, papel". Pregunta método horneado/frito para sugerir: frito->aceite(L), horneado->gas garrafa + papel manteca. Guarda tipo=consumible, modo=por_lote.
P3 Stock + mínimo con sugerencia:
  Por cada insumo inferido: "¿Cuánto tienes ahora de X? ¿Y mínimo?". Botón ✨ Sugiéreme.
  Fórmula sugerencia: consumo_diario = Σ (cant_por_unidad * prod_diaria de cada producto que lo usa). Si prod null usa 20u/día estimado.
  minimo_sugerido = consumo_diario * 3 días. objetivo = consumo_diario * 7 días * 1.2. Si dijo frecuencia compra (ej cada sábado) objetivo = consumo * frecuencia * 1.2.
  Confirmación voz: "Anoto harina: tienes 2kg, mínimo 1.8kg ¿correcto? Di sí". Crea movimiento ajuste_inicial.
P4 Cierre: "Listo, tienes X insumos y Y recetas. Lista inicial: ... Di ¿qué me falta?". Toggles voz ON, alertas ON. Botón Instalar + Ir al inventario.
- Comandos globales: sí/no, siguiente, atrás, repetir, borrar último.
- Si no entiende 2x -> fallback táctil, nunca bloquea. Todo re-editable en Ajustes.
- Extras incluidos: método por producto, frecuencia compra, badge usado en N productos, aproximados no bloquean, pantalla Revisar antes de empezar.

## 5. Descuento por producción diaria
Input voz/texto: "Hoy hice 60 alfajores" o "30 alfajores y 20 empanadas".
1. Resolver producto (fuzzy <=2).
2. Calcular por detalle: por_unidad => cant_por_unidad * cantidad. por_lote => cantidad_lote * (cantidad / rinde_piezas).
3. Preview + confirmación voz obligatoria: "Para 60 descuento 1.2kg harina... ¿Confirmas? Di sí" + botones Sí/No.
4. Ejecuta: stock_actual -= descontar, inserta producciones + movimientos produccion, recalcula lista compras.
5. Sin stock: avisa "solo tienes 500g y necesitas 1.2kg. ¿Registro igual en negativo o ajustamos?" Permite negativo, marca crítica.
Pantalla Producir: cards producto + stepper [10|30|50|100], preview vivo en rojo lo faltante, botón gigante Hornear y descontar, historial hoy.

## 6. Lista de compras automática
Fórmula por insumo:
```
consumo_diario = Σ [(cantidad_lote / rinde) * prod_diaria_est]
minimo = manual si existe, si no consumo*3
objetivo = consumo * dias_objetivo (7 por defecto o frecuencia_compra, +20% colchón)
si stock_actual <= minimo: a_comprar = objetivo - stock_actual, redondeo (g->100g, kg->0.5, L->0.5, unid->1)
prioridad: critica si <=0, alta si <=50% minimo, media si <=minimo
```
- Pantalla Compras agrupada Crítico/Pronto/Consumibles, fila con tienes/necesitas + check Comprado (crea movimiento entrada y suma stock).
- Jarvis: "¿Qué me falta?" lee críticos (max 5). "¿Cuánto compro de harina?" responde exacto.
- Compartir por WhatsApp texto plano. Botón Ya compré todo.

## 7. Jarvis voz — 7 intents locales
Pipeline: Recognition es-ES -> normalizar (minúsculas, sin tildes, texto->número, sinónimos) -> regex+fuzzy -> tool Dexie -> TTS + tarjeta.
1. consultar_stock: "¿cuánta harina me queda? / ¿qué me falta?" Responde cantidad + días que dura.
2. registrar_produccion: con confirmación obligatoria.
3. registrar_entrada: "ya compré 2 kilos harina" suma directo.
4. leer_compras.
5. agregar_receta_extra: "a alfajor agrégale 100g chocolate".
6. ayuda / repetir / atrás.
7. confirmación sí/no.
Modo cocina manos libres: continuous=true + auto-restart, beep, TTS 1.1, mute visible.

## 8. Pantallas PWA (bottom nav)
Inicio/Dashboard: críticos, producción hoy, lista corta.
Inventario: buscador voz, filtro Todos/Críticos/Consumibles, card con barra días (verde/amarillo/rojo), +/- rápido, detalle con últimos movimientos.
Recetas: ingredientes vs se gasta al preparar, editar rendimiento.
Producir: ver §5.
Jarvis: chat full + mic grande + sugerencias ["¿Qué me falta?", "Registra producción", "Ya compré harina"].
Compras: ver §6.
Ajustes: negocio, voz, tabla mínimos, recetas incompletas, datos.

## 9. Backup + PWA + Ajustes
- Exportar bakedvis-YYYY-MM-DD.json (todo Dexie + validación `app=bakedvis`), Importar con reemplazo en transacción + doble confirmación, Borrar todo doble confirmación (reabre onboarding), Rehacer setup conservando datos. Todo en `src/pages/Ajustes.tsx` (engrane del header).
- Aviso si >14 días sin backup (pendiente F3+).
- Manifest standalone, theme cálido, iconos 192/512 maskable + apple-touch-icon 180, Workbox precache app shell, offline siempre OK para el núcleo.
- beforeinstallprompt + instrucciones iOS (pendiente F3+).

## 10. Fases
F0: scaffold Vite PWA + Tailwind + Dexie + onboarding voz.
F1: inventario CRUD voz + recetas + producir-descontar.
F2: lista compras auto + Jarvis 7 intents.
F3: instalable, iconos, backup JSON, modo cocina, pulido.

## 11. IA local on-device (F2-LLM, estado 2026-10-06)
- Modelo: Qwen3 0.6B Q4_K_M de Unsloth (396.705.472 bytes, `modelos/qwen3-0.6b-q4_k_m.gguf`), temp 0.6, n_predict 100, n_ctx 1536, 6 hilos, warmup al cargar, timeout 90 s. Legados (xLAM 833 MB, Qwen2.5) se borran solos.
- Parches JNI persistentes en `scripts/patch-llama-cpp.mjs`: string_to_jstring sanea UTF-8 (evita SIGABRT), EOS 151643/151645, chat por ruta jinja con thinking desactivado. Sin `response_format` (el .so no lo implementa).
- Arquitectura final: **reglas primero, IA como respaldo** (`procesar` en `jarvis.ts`). Las reglas responden al instante; la IA solo entra si las reglas no entienden, con tope de 25 s. Saludos resueltos en reglas (la IA los repetía en eco).
- Prompt corto + catálogos de nombres pelados (con stock el modelo copiaba "10 kg (mínimo 5)" en cantidad) + ejemplo literal por tool ("ya compré 5 kilos de azúcar" ahora acierta).
- Decodificador tolerante (`adaptador.ts`): comillas simples, cantidad como texto o con unidad pegada ("10 kg"→10), unidades en inglés, anclaje en "tool".
- Suite en Redmi: **15/18 OK, 0 crashes**. Cadena de producto 5/5. IA cruda 2/5 con varianza (sesgo a consultar_stock; timeout en producción).
- Descartado xLAM-1b-fc-r Q4_K_M: bucles degenerados (```/()/puntuación) hasta con su ejemplo oficial en inglés, prompt de 1500+ tokens que desbordaba el contexto, preámbulo que ordena rechazar lo no-informático, ~2.5 tok/s. FunctionGemma ni se probó (Google exige fine-tuning + inglés).
- Si se quiere IA titular más adelante: Qwen3-1.7B Q4_K_M (~1 GB, mismo pipeline) es el siguiente intento lógico. Herramienta `scripts/sonda.mjs` para probar prompts crudos en el teléfono.

## 15. Motor de decisiones del spec (estado 2026-10-06, sin probar en dispositivo)
- `core.viabilidadProduccion` + matemática pura en `stock-seguridad.ts` (analizarLinea, capacidadMaxima con épsilon anti-redondeo): necesario/disponible/faltante por insumo + capacidad máxima.
- 3 intents nuevos en toda la cadena (reglas + IA + ejecutor): `consultar_receta`, `consultar_produccion`, `ajustar_inventario` (movimiento `ajuste`, cumpliendo tu regla inviolable).
- Quedan para 2da tanda: crearProducto/Insumo/Receta y modificarReceta por chat, `consultarProducciones` ("qué hice hoy"), `agregarAListaCompras` manual.
- PENDIENTE con teléfono: instalar APK, suite principal con 3 casos nuevos, setup y ollama.

## 16. Verificación en dispositivo 2026-10-06 (todo probado)
- Principal **18/23**: cadena de producto **8/8** (incluye receta, viabilidad con faltantes y ajuste); IA local cruda 0/5 esta corrida (el enum con 9 tools confunde más al 0.6B).
- Setup **40/40**, Ollama **11/12** (<1 s, solo falla una paráfrasis variable).
- Demo en vivo con datos reales: "quiero hacer 60 empanadas" → viabilidad por insumo con faltantes.
- Datos del usuario respaldados y restaurados íntegros (3 productos, 8 insumos, 2 recetas).

## 17. 2da tanda verificada 2026-10-06 (solo PC IA + reglas puntuales)
- Ollama **11/12** con 17 tools (sin regresión); viabilidad y anulación verificadas por reglas: stock 5→10 restaurado y fila borrada.
- Datos restaurados íntegros, piloto apagado.

## 12. Piloto "IA potente" (TEMPORAL, solo presentación, no definitivo)
- Idea: el teléfono usa las reglas igual, pero la IA pasa por Ollama del PC (MiniCPM5-2B Q4_K_M, 1.6 GB, ya descargado) en vez del modelito local. 12/12 en suite, <1 s por decisión (el PC tiene GPU).
- Conexión: `adb reverse tcp:11434 tcp:11434` (cable USB) + `android/.../network_security_config.xml` (solo loopback). Nada de firewall ni permisos nuevos.
- Código: `src/lib/ia/remoto.ts` (decidirRemoto por `/api/chat`), toggle + URL + modelo + botón Probar en Ajustes (`ollama_modo/url/modelo` en config), badge "Ollama PC", orden Ollama→reglas→local. Mismo prompt y decodificadores: apagado, todo queda como antes.
- El día de la demo: cable USB, `ollama serve` corriendo, Ajustes → Piloto → encender → Probar (debe decir versión+ms), presentar. Al terminar: apagar el toggle.
- Reversión total: borrar `remoto.ts`, el bloque piloto en `jarvis.ts`, la sección en Ajustes, el badge, `network_security_config.xml` y su línea en el Manifest, más `scripts/probar-ollama.mjs` y `scripts/sonda.mjs` si se quiere.

## 13. Setup con IA (modo Jarvis, estado 2026-10-06)
- Bienvenida con **Comenzar con Jarvis** (+ botones **IA local / IA del PC / Solo reglas**, nunca preguntas en el chat) o setup manual. Reabrir setup desde Ajustes funciona.
- Flujo por voz/texto: negocio + confirmación → productos + confirmación → por producto (rinde, diaria con "no sé", insumos cantidad+unidad, método) → stock real por insumo distinto → resumen y cierre. Atrás/salir/ayuda siempre; estado persistente en base.
- La IA elegida **interpreta respuestas ambiguas** (cantidades raras, método poco claro, dictado múltiple desordenado) con prompts extractivos mínimos; todo se valida estricto (`extraccion.ts`, testeado) y si no calza se repregunta como antes. Dictado múltiple limpio lo resuelven reglas todo-o-nada (determinista en todos los modos). Sin modelo o sin PC, el setup anda igual con reglas.
- Stock de seguridad automático: Mínimo = Máx×2 − Prom×1 (finde 1.5×, tiempos 1/2 días fijos).
- Suite `scripts/probar-setup.mjs` con flag `--ia=reglas|local|pc`: **40/40 en reglas y en PC** en el Redmi (la IA local es variable).

## 14. Bavi + skills + UI final (estado 2026-10-06, sin probar en dispositivo)
- La IA se llama **Bavi** (prompt, UI, saludo, historial, regla "¿cómo te llamas?"). Identificadores de código intactos.
- Skills en español (`src/lib/ia/skills-setup.ts`): cantidad/unidad/nombre/lista/sí-no/método/negocio; la IA interpreta primero, las reglas validan; sin IA todo sigue a reglas.
- Setup siempre en pantallas (motor conversacional queda dormido pero testeado); dictado con IA en Productos/Recetas/Stock con prefill a confirmar; preferencia de cerebro en bienvenida (`ia_setup`).
- Bavi primera pestaña y pantalla inicial; botón Hablar grande; voz femenina es-ES (nativa por índice, web por nombre, con fallback).
- Setup 100% voz: sin inputs ni selects (chips en su lugar), auto-guardado en dictados (Recetas/Stock/Productos), Sugerir aplica mínimo, steppers +/- en cantidades, autoread de confirmaciones, half-duplex anti-eco (mic mute mientras habla).
- Chat multi-tarea (hasta 4 tools por mensaje, solo IA): decoder lista + `decidirAcciones` + `ejecutarComandos` en orden (producciones confirman juntas); reglas intactas de 1 tarea.
- Safe-area global (`arriba/abajo-segura`), botones Siguiente/Atrás grandes.
- PENDIENTE con teléfono: instalar APK, suites (dispositivo, setup 40/40, ollama) y revisión visual.
- Setup híbrido chat+UI: **panel en Jarvis** con progreso, lista viva numerada con ✕ y chips por fase (los botones mandan el texto equivalente). Las 5 pantallas manuales intactas.
- Comandos flexibles: número/ordinal/nombre suelto/fuzzy (≤2) para quitar en borrador y receta, con la misma lógica que `resolverElegir`; IA clasifica agregar/quitar/confirmar si nada calza. En borrador se quita directo con aviso.
