# Reporte del Proyecto — BaVi (Bakedvis)

**Fecha:** 15 de diciembre de 2026  
**Repositorio:** https://github.com/Froluxen/BaVi (público, rama `main`)  
**Último commit de referencia:** `008fd97`  
**Tipo:** PWA instalable + aplicación Android híbrida (Capacitor)  
**Estado:** MVP funcional; demo operativa con reglas, IA local en el teléfono y piloto con Ollama en la PC.

---

## 1. Resumen ejecutivo

**Bakedvis** es una aplicación de inventario para un **obrador de horneados y masitas**, con un asistente conversacional llamado **Bavi**. Su objetivo es que una persona que produce y vende pueda controlar insumos, recetas, producción y compras usando lenguaje natural (voz o texto), sin planillas y sin conexión a un servidor.

Tres decisiones definen al proyecto:

1. **Datos 100 % locales.** Toda la información vive en el dispositivo (IndexedDB vía Dexie). No hay backend, cuentas ni login.
2. **La lógica de inventario manda.** El núcleo de dominio es determinista y transaccional; la IA solo propone acciones y nunca descuenta stock sin confirmación.
3. **IA por capas.** Bavi puede funcionar con reglas, con un modelo GGUF en el teléfono o con un modelo más potente en la PC (Ollama). Si un cerebro falla o no está disponible, se degrada al siguiente sin romper la app.

El alcance es exclusivamente **control de inventario**: no incluye costos, precios, moneda ni ganancias.

---

## 2. Qué hace la aplicación

### 2.1 Bavi (asistente)

- Chat con entrada de texto y voz (reconocimiento de voz + lectura en voz alta).
- Responde consultas de stock, recetas, compras, producción y ajustes.
- Ejecuta acciones sobre el inventario, con confirmación obligatoria en las operaciones destructivas.
- Modo cocina (manos libres): escucha continua con pausa del micrófono mientras Bavi habla.
- Muestra un indicador del cerebro activo: Ollama PC, IA local, reglas o carga.

### 2.2 Inventario

- Alta y edición de insumos y productos.
- Stock actual, mínimo de seguridad, stock objetivo y frecuencia de compra.
- Entradas de mercadería y ajustes de stock.
- Historial de movimientos por insumo.
- Estados derivados en tiempo real: normal, alerta o crítico; días restantes estimados.
- Soporte de stock negativo: internamente se permite y la interfaz lo muestra como faltante.

### 2.3 Recetas

- Cada producto tiene una receta con rinde en piezas.
- Los detalles pueden ser ingredientes o consumibles (gas, papel, aceite).
- Descuento por pieza (`por_unidad`) o por lote (`por_lote`), con cantidades parciales.
- Consulta y modificación de recetas por lenguaje natural.

### 2.4 Producción

- Cálculo de viabilidad para producir N piezas: necesario, disponible y faltante por insumo.
- Capacidad máxima posible con el stock actual.
- Registro de producción con descuento automático de insumos.
- Anulación y corrección con movimientos inversos, conservando trazabilidad.
- Historial de producciones del día.

### 2.5 Lista de compras

- Generación automática a partir de los faltantes y los stocks mínimos.
- Priorización por criticidad y agrupación en categorías.
- Redondeo de cantidades según la unidad.
- Adición manual de ítems y marcado de compras realizadas, que genera el movimiento de entrada correspondiente.

### 2.6 Onboarding y Ajustes

- Configuración inicial guiada: negocio, productos, recetas, rendimiento, insumos y stock inicial.
- Onboarding de asistente para interpretar respuestas ambiguas con IA; validación estricta de lo extraído.
- Ajustes: nombre del negocio, voz, modo de IA, descarga del modelo local, piloto Ollama, respaldo/restauración/borrado de datos.
- Respaldo completo en JSON e importación transaccional.

---

## 3. Arquitectura general

### 3.1 Capas

```text
┌─────────────────────────────────────────────────────┐
│  UI — React 19 + Tailwind CSS                       │
│  Bavi · Inicio · Inventario · Producir · Compras    │
│  Recetas · Historial · Onboarding · Ajustes         │
└──────────────────────────┬──────────────────────────┘
                           │ texto / voz
┌──────────────────────────▼──────────────────────────┐
│  Orquestador — src/lib/jarvis.ts (procesar)         │
│  setup → pendiente → Ollama PC → reglas → IA local  │
└───────┬──────────────────┬──────────────────┬───────┘
        │                  │                  │
┌───────▼────────┐ ┌───────▼────────┐ ┌───────▼────────┐
│ Ollama en PC   │ │ Parser reglas  │ │ IA local       │
│ MiniCPM (JSON) │ │ regex + fuzzy  │ │ Qwen3 0.6B     │
└───────┬────────┘ └───────┬────────┘ └───────┬────────┘
        │   Decision / ParsedCommand          │
        └──────────────────┼──────────────────┘
                           │
┌──────────────────────────▼──────────────────────────┐
│  Dominio                                           │
│  core.ts · stock-seguridad.ts · units.ts            │
│  Regla: ningún cambio de stock sin movimiento      │
└──────────────────────────┬──────────────────────────┘
                           │ transacciones Dexie
┌──────────────────────────▼──────────────────────────┐
│  Persistencia local — IndexedDB (Dexie)             │
│  8 tablas · migración v1 → v2                       │
└─────────────────────────────────────────────────────┘
```

### 3.2 Flujo de una frase

1. La UI envía el texto a `procesar(texto, historial)`.
2. Se atiende un setup activo o una aclaración pendiente.
3. Si el piloto Ollama está encendido y el PC responde, el modelo remoto elige una herramienta.
4. Si no hubo respuesta, el parser de reglas intenta resolver la frase localmente.
5. Si las reglas no entienden y hay modelo local disponible, se consulta al modelo del teléfono.
6. La decisión se adapta a `ParsedCommand` (resolviendo nombres reales del catálogo y normalizando unidades).
7. `core.ts` ejecuta la acción dentro de transacciones y registra los movimientos.
8. La UI muestra la respuesta y, si corresponde, la lee en voz alta.

### 3.3 Regla de oro del dominio

Todo cambio de `stock_actual` genera un registro en `movimientos`. Las correcciones y anulaciones se hacen con movimientos inversos (`correccion`), no editando el stock en forma directa ni borrando historial.

---

## 4. Tecnologías

| Área | Tecnología | Uso en el proyecto |
|---|---|---|
| Frontend | React 19 + TypeScript 6 | Interfaz y lógica tipada |
| Build | Vite 8 | Desarrollo, build y empaquetado |
| Estilos | Tailwind CSS 4 | Diseño mobile-first |
| PWA | `vite-plugin-pwa` + Workbox | Service worker, precache y manifest instalable |
| Estado reactivo | `dexie-react-hooks` | Consultas en vivo contra IndexedDB |
| Persistencia | Dexie 4 / IndexedDB | Base local `bakedvis`, 8 tablas |
| Android | Capacitor 8 | Empaquetado de la PWA como app nativa |
| App ID | `com.bakedvis.app` | Android `minSdk 24`, `compile/targetSdk 36` |
| IA local | `llama-cpp-capacitor 0.1.5` | Inferencia GGUF dentro del APK |
| Modelo local | Qwen3 0.6B Q4_K_M | ~396 MB, descarga única, uso offline |
| IA remota | Ollama `v0.40.18` | Piloto de demo en la PC |
| Modelo remoto | MiniCPM5-2B Q4_K_M | `hf.co/openbmb/MiniCPM5-2B-GGUF:Q4_K_M` |
| Voz nativa | `@capacitor-community/speech-recognition`, `text-to-speech` | Dictado y lectura en Android |
| Voz web | Web Speech API | `SpeechRecognition` / `speechSynthesis` en navegador |
| Iconos | `lucide-react` | Política de 0 emojis en la interfaz |
| Calidad | `oxlint`, `tsx` | Lint y pruebas locales |
| Automatización | Node + CDP (`scripts/cdp.mjs`) | Pruebas y respaldos contra el WebView del teléfono |

### 4.1 Requisitos de desarrollo

- Node 20 o superior.
- JDK 21 (para compilar Android).
- Android SDK y Gradle wrapper incluido en el proyecto.
- Teléfono con depuración USB para las suites en dispositivo.

---

## 5. Estructura del repositorio

```text
BAKEDVIS/
├── README.md                     Documentación breve y comandos
├── PLAN_BAKEDVIS.md              Plan, fases y decisiones de diseño
├── BAKEDVIS_Reporte_Revision.md  Revisión arquitectónica del plan
├── especificaci_n_de_funciones_ia_bavi.md  Spec de funciones de IA
├── REPORTE_PROYECTO.md           Este reporte
├── package.json                  Scripts y dependencias
├── vite.config.ts                PWA, SSL local y build
├── capacitor.config.ts           Configuración de Capacitor
├── index.html                    Entrada de la PWA
├── public/                       Iconos y activos estáticos
│
├── src/
│   ├── main.tsx                  Montaje de React y hook de depuración
│   ├── App.tsx                   Navegación principal y layout
│   ├── index.css / App.css       Estilos
│   ├── components/
│   │   └── ErrorBoundary.tsx     Captura de errores de UI
│   ├── pages/
│   │   ├── Jarvis.tsx            Chat, voz y estado del cerebro
│   │   ├── Inicio.tsx            Dashboard
│   │   ├── Inventario.tsx        Insumos, stock y detalle
│   │   ├── Historial.tsx         Movimientos
│   │   ├── Producir.tsx          Viabilidad, registro y corrección
│   │   ├── Recetas.tsx           Productos y composición
│   │   ├── Compras.tsx           Lista sugerida
│   │   ├── Onboarding.tsx        Configuración inicial
│   │   └── Ajustes.tsx           IA, voz, respaldo y datos
│   └── lib/
│       ├── db.ts                 Esquema Dexie y migraciones
│       ├── core.ts               Operaciones de dominio
│       ├── stock-seguridad.ts    Matemática de stock y capacidad
│       ├── units.ts              Unidades y conversiones
│       ├── intent.ts             Contrato ParsedCommand
│       ├── parser.ts             Parser determinista
│       ├── numeros.ts            Normalización y cantidades
│       ├── jarvis.ts             Orquestador de cerebros y ejecución
│       ├── pendiente.ts          Estado de confirmaciones/aclaraciones
│       ├── setup.ts              Motor conversacional de onboarding
│       ├── extraccion.ts         Validación de extracciones de IA
│       ├── voice.ts              STT/TTS nativo y web
│       ├── debug.ts              Hook window.__bakedvis
│       ├── pruebas-*.ts          Pruebas de stock, setup e IA
│       └── ia/
│           ├── index.ts          Orquestador de IA local
│           ├── cerebro.ts        Carga y ejecución de llama.cpp
│           ├── modelo.ts         Descarga y verificación del GGUF
│           ├── prompt.ts         Reglas y catálogos del prompt
│           ├── adaptador.ts      Decodificación y adaptación de tools
│           ├── remoto.ts         Cliente Ollama y piloto PC
│           ├── traza.ts          Traza de depuración por consola
│           ├── skills-setup.ts   Prompts de apoyo para setup
│           ├── xlam.ts           Legado xLAM (no usado en flujo actual)
│           └── pruebas.ts        Pruebas de la capa IA
│
├── scripts/
│   ├── cdp.mjs / lib/cdp.mjs     Evaluación JS por CDP en el WebView
│   ├── check-emoji.mjs           Verificación de 0 emojis
│   ├── patch-llama-cpp.mjs       Parches JNI aplicados en postinstall
│   ├── preparar-demo-manual.mjs  Fixture reciclable de demo
│   ├── probar-dispositivo.mjs    Suite principal en el teléfono
│   ├── probar-setup.mjs          Suite de onboarding
│   ├── probar-ollama.mjs         Suite del piloto con Ollama
│   ├── probar-ia.ts              Runner de pruebas locales (npm test)
│   ├── respaldo.mjs              Respaldo/restauración de la base
│   └── sonda.mjs                 Sonda de prompts crudos en el teléfono
│
└── android/                      Proyecto nativo generado por Capacitor
    ├── app/src/main/AndroidManifest.xml
    ├── app/src/main/java/com/bakedvis/app/MainActivity.java
    ├── app/src/main/res/xml/network_security_config.xml
    └── gradlew / gradlew.bat
```

---

## 6. Modelo de datos

Base IndexedDB: **`bakedvis`**, versión 2. Las tablas principales son:

| Tabla | Campos relevantes | Función |
|---|---|---|
| `productos` | `id`, `nombre`, `metodo`, `prod_diaria_est` | Catálogo de productos y método de elaboración |
| `recetas` | `id`, `producto_id`, `rinde_piezas`, `es_estimada` | Receta cabecera de cada producto |
| `receta_detalle` | `receta_id`, `insumo_id`, `cantidad`, `unidad`, `tipo`, `modo` | Ingredientes/consumibles y forma de descuento |
| `insumos` | `nombre`, `unidad_base`, `stock_actual`, `stock_minimo`, `stock_objetivo`, `dias_compra_frecuencia`, `es_aprox` | Catálogo y estado de insumos |
| `producciones` | `fecha_hora`, `producto_id`, `cantidad` | Producciones registradas |
| `movimientos` | `fecha_hora`, `insumo_id`, `tipo`, `cantidad`, `referencia_id` | Historial auditable de cambios de stock |
| `config` | `key`, `value` | Preferencias y banderas de la app |
| `aliases` | `entidad_tipo`, `entidad_id`, `texto` | Sinónimos para resolución de entidades |

### 6.1 Unidades

- Dimensiones: masa (`g`, `kg`), volumen (`ml`, `L`), conteo (`unid`) y envase (`garrafa`).
- Conversiones: `1 kg = 1000 g`, `1 L = 1000 ml`; la garrafa no se convierte.
- Operaciones entre dimensiones distintas se rechazan con `UnitError`.
- La normalización interna usa `g`, `ml`, `unid`.

### 6.2 Reglas de negocio

- Consumo por pieza: `cantidad × piezas`.
- Consumo por lote: `cantidad × (piezas / rinde_piezas)`.
- Compra sugerida: `objetivo − stock_actual`, con redondeo por unidad.
- Stock mínimo y objetivo pueden calcularse a partir del consumo diario (mínimo de seguridad, cobertura y colchón).
- Las estimaciones se marcan con `≈` o como basadas en estimados.
- La corrección de una producción genera movimientos `correccion` con `referencia_id`.

---

## 7. Módulos de lógica

| Módulo | Responsabilidad |
|---|---|
| `core.ts` | Entradas, ajustes, consumo, viabilidad, registro/anulación de producción y compras sugeridas |
| `stock-seguridad.ts` | Demanda máxima, mínimo de seguridad, objetivo y capacidad máxima con épsilon anti-redondeo |
| `units.ts` | Dimensiones, normalización y conversión de unidades |
| `parser.ts` | Matching exacto → normalización → alias → substring → fuzzy (Levenshtein ≤ 2) |
| `numeros.ts` | Normalización de texto y lectura de cantidades |
| `jarvis.ts` | Orden de cerebros, ejecución de comandos y confirmaciones |
| `pendiente.ts` | Estado en memoria de confirmaciones y aclaraciones |
| `setup.ts` + `extraccion.ts` | Onboarding guiado y validación estricta de respuestas interpretadas por IA |
| `voice.ts` | STT/TTS nativo vs. Web Speech API |
| `debug.ts` | Expone `window.__bakedvis` para pruebas automatizadas |

---

## 8. Cerebro de IA de Bavi

### 8.1 Modos

| Modo | Activación | Comportamiento |
|---|---|---|
| Reglas | `config.cerebro = 'reglas'` | Solo parser determinista; también desactiva el piloto remoto |
| IA local | Por defecto, si hay modelo descargado | Qwen3 0.6B GGUF dentro del APK; solo respaldo cuando las reglas no entienden |
| Piloto PC | `config.ollama_modo = 'presentacion'` | Consulta a Ollama en `http://127.0.0.1:11434` antes que las reglas |

### 8.2 Orden de decisión

```text
procesar(texto)
  ├─ setup activo → flujo de onboarding
  ├─ aclaración pendiente → resolverElección
  ├─ piloto Ollama encendido y alcanzable → decidirRemoto
  ├─ parser de reglas entiende → ejecutarParseo
  ├─ IA local (con modelo y sin modo reglas) → decidirIA
  └─ mensaje de ayuda de reglas
```

El piloto remoto y la IA local comparten el mismo contrato: el modelo propone una tool y sus argumentos; el sistema resuelve los nombres contra el catálogo real (producto/insumo), normaliza unidades y valida antes de ejecutar.

### 8.3 Tools disponibles (17)

`consultar_stock`, `registrar_produccion`, `registrar_entrada`, `leer_compras`, `agregar_receta_extra`, `responder`, `consultar_receta`, `consultar_produccion`, `ajustar_inventario`, `consultar_producciones`, `crear_producto`, `crear_insumo`, `crear_receta`, `modificar_receta`, `agregar_a_compras`, `borrar_receta`, `anular_produccion`.

El modelo puede devolver hasta **4 comandos** por mensaje mediante `{"comandos": [...]}`. La salida esperada es JSON con `tool`, `producto`, `insumo`, `cantidad`, `unidad` y `respuesta`.

### 8.4 Prompt y catálogo

- `prompt.ts` arma el prompt en cada turno con reglas de dominio y los catálogos vivos de productos e insumos.
- En modo corto se envían hasta 40 nombres de cada catálogo para no desbordar el contexto y evitar que el modelo copie unidades o stocks en el campo cantidad.
- El decodificador tolera JSON con comillas simples, texto alrededor y `cantidad` como string; ignora las decisiones que no pasan la validación.
- Hay reglas explícitas para distinguir producción pasada (`registrar_produccion`) de futura (`consultar_produccion`) y lista de compras (`leer_compras`) de agregar un ítem (`agregar_a_compras`).

### 8.5 IA local en el teléfono

- Modelo: **Qwen3 0.6B Q4_K_M**, archivo `modelos/qwen3-0.6b-q4_k_m.gguf`, 396.705.472 bytes.
- Descarga única desde Hugging Face al almacenamiento interno de la app, con progreso, verificación de tamaño y borrado de modelos legados.
- Motor: `llama-cpp-capacitor` con contexto de 1536 tokens, 2–6 hilos y timeout de 90 s.
- `scripts/patch-llama-cpp.mjs` aplica parches JNI en `postinstall`: sanitización UTF-8, tokens EOS de Qwen3 y ruta jinja con thinking desactivado.
- El calentamiento se hace al cargar para que la primera consulta real responda rápido.
- En web o emuladores x86 el motor se reporta como no soportado y la app sigue con reglas.

### 8.6 Piloto con Ollama en la PC

- URL por defecto: `http://127.0.0.1:11434`.
- Modelo por defecto: `hf.co/openbmb/MiniCPM5-2B-GGUF:Q4_K_M` (alternativa documentada: `Qwen3.5-2B-Uncensored-HauhauCS-Aggressive:Q4_K_M`).
- El teléfono llega a la PC mediante `adb reverse tcp:11434 tcp:11434` por cable USB.
- `network_security_config.xml` habilita tráfico HTTP únicamente hacia `127.0.0.1`.
- El piloto se enciende en Ajustes; la interfaz sondea la URL configurada cada 5 segundos y muestra `Ollama PC (piloto)` o `Ollama PC sin cable · reglas`.
- El túnel es efímero: se pierde al desconectar el cable o reiniciar ADB. Hay que restaurarlo antes de la demo.

### 8.7 Trazabilidad y depuración

- `traza.ts` imprime en consola cada turno con el prefijo `[Bavi/IA]`: cerebro que respondió, tiempo, frase, prompt, salida cruda, razonamiento y decisión adaptada.
- En el teléfono se ve con `adb logcat -s Capacitor/Console | Select-String "Bavi/IA"`.
- `window.__bakedvis` expone funciones de diagnóstico: `procesar`, `parse`, `decidirIA`, `decidirRemoto`, `hayOllama`, `pensar` (modelo local con razonamiento), `pensarPC` (Ollama con `think: true`), `db`, entre otras.
- En el flujo normal se usa `think: false`: con el razonamiento activado, MiniCPM gasta el presupuesto de tokens pensando y no termina el JSON.

---

## 9. Voz y onboarding

- **Android nativo:** plugins de reconocimiento y TTS del sistema; el permiso de micrófono se pide al usarlo.
- **Web/PWA:** `window.SpeechRecognition` / `webkitSpeechRecognition` y `speechSynthesis` cuando el navegador los expone. Si no están, la interfaz sigue siendo totalmente operable con texto y botones.
- El modo cocina mantiene la escucha continua y silencia el micrófono mientras Bavi habla (half-duplex) para evitar eco.
- El onboarding puede ser manual o asistido por IA; las respuestas dudosas se interpretan con prompts extractivos y se validan antes de guardar. Si no hay modelo, el setup funciona igual con reglas.
- El diccionario de skills (`skills-setup.ts`) cubre cantidad, unidad, nombre, lista, sí/no, método y negocio.

---

## 10. Pruebas, scripts y operación

### 10.1 Scripts npm

| Comando | Qué hace |
|---|---|
| `npm install` | Instala dependencias y aplica parches JNI a `llama-cpp-capacitor` |
| `npm run dev` | Servidor Vite con HTTPS local (`https://localhost:5173`) |
| `npm run verify` | `check:emoji` + `lint` + `test` + `build` |
| `npm run test` | Pruebas unitarias de stock, setup, IA y decodificación |
| `npm run lint` | `oxlint` |
| `npm run apk` | Build web + `cap sync android` + `gradlew assembleDebug` |

### 10.2 Suites en dispositivo

| Script | Cobertura |
|---|---|
| `node scripts/probar-dispositivo.mjs` | Suite principal sobre el WebView; siembra y limpia datos de prueba |
| `node scripts/probar-setup.mjs --ia=reglas\|local\|pc` | Flujo de onboarding con cada cerebro |
| `node scripts/probar-ollama.mjs` | Piloto Ollama: túnel, versión, decisiones y limpieza |
| `node scripts/respaldo.mjs guardar` | Guarda la base completa en JSON |
| `node scripts/respaldo.mjs restaurar <archivo>` | Restaura una base desde JSON |
| `node scripts/preparar-demo-manual.mjs` | Crea o recicla el fixture de demo (`Empanada de queso`) |
| `node scripts/cdp.mjs "<expresión>"` | Evalúa JavaScript en la app del teléfono |
| `node scripts/sonda.mjs` | Prueba prompts crudos en el teléfono |

Antes de cualquier suite que modifique o borre datos se debe guardar un respaldo; los respaldos se mantienen fuera del repositorio.

### 10.3 Calidad

- Política de **0 emojis** en `src/` mediante `check-emoji.mjs`.
- Lint con `oxlint`.
- Pruebas deterministas de la lógica de stock, setup y decodificación de IA.
- `npm run verify` debe quedar verde antes de publicar.

---

## 11. Compilación y ejecución

```powershell
# Dependencias
npm install

# Desarrollo web (HTTPS autofirmado)
npm run dev

# Verificación completa
npm run verify

# APK de depuración
$env:JAVA_HOME = 'C:\Program Files\Microsoft\jdk-21.0.13.102-hotspot'
npm run apk

# Instalar en el teléfono conectado
adb install -r android\app\build\outputs\apk\debug\app-debug.apk
```

El APK se genera en `android/app/build/outputs/apk/debug/app-debug.apk`. El `appId` es `com.bakedvis.app`; el manifest declara permisos de `INTERNET` y `RECORD_AUDIO`.

Para la demo con IA de PC:

```powershell
# Ollama debe estar corriendo en la PC
adb reverse tcp:11434 tcp:11434
```

Luego, en la app: **Ajustes → Piloto Ollama → encender → Probar**.

---

## 12. Seguridad, privacidad y datos

- **Sin servidor ni cuentas:** los datos de inventario no salen del dispositivo salvo que el usuario exporte un respaldo.
- **Sin credenciales en el repositorio:** no hay claves ni datos personales versionados.
- **Respaldo controlado:** exportación directa e importación con confirmación explícita en JSON; los respaldos de pruebas quedan fuera del proyecto.
- **Tráfico restringido:** el único HTTP en claro permitido por Android es el loopback `127.0.0.1` usado por el piloto de Ollama.
- **Operaciones destructivas:** el modelo puede proponerlas, pero el sistema exige confirmación explícita y las reglas de dominio validan todo antes de ejecutar.
- **Hook de depuración:** `window.__bakedvis` se instala desde `main.tsx` y está pensado para pruebas y automatización; no es una API pública de producción.

---

## 13. Limitaciones y consideraciones actuales

1. **El túnel ADB es temporal.** Si se desconecta el cable o se reinicia el daemon, el piloto deja de alcanzar la PC. La interfaz ahora lo indica explícitamente y cae a reglas.
2. **La IA local del teléfono es un respaldo.** Cuando las reglas entienden la frase, el modelo local no se ejecuta; el modo piloto PC sí se consulta primero.
3. **El modelo local no viene incluido.** Requiere una descarga de ~0.40 GB desde Ajustes y solo funciona en Android con soporte ARM para `llama.cpp`; en web/emulador queda como no soportado.
4. **El reconocimiento de voz web no es offline.** Depende del navegador y puede requerir red; el texto y los botones son siempre el fallback.
5. **Razonamiento desactivado en producción.** El flujo normal pide `think: false` para que el modelo alcance a devolver el JSON; el razonamiento se ve solo con los comandos de diagnóstico.
6. **Alcance acotado.** No hay gestión de costos, precios, ventas, usuarios ni múltiples negocios.
7. **Build de depuración.** El APK generado es `debug`; para distribución se necesitaría configurar firma y build de release.

---

## 14. Conclusión

Bakedvis consolida en una app local una cadena completa que va del lenguaje natural al movimiento de inventario: interpretación de la frase, resolución de entidades, cálculo de viabilidad, confirmación y registro auditable. La arquitectura separa claramente interfaz, orquestación de cerebros, dominio y persistencia, lo que permite usar reglas, un modelo local o un modelo en la PC sin duplicar la lógica de negocio.

El diseño prioriza dos garantías: **los datos quedan en el dispositivo** y **ningún cambio de stock ocurre sin un movimiento que lo respalde**. La IA mejora la experiencia, pero no es un requisito para que la aplicación funcione.
