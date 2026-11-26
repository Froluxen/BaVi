# REPORTE DE REVISIÓN — PLAN BAKEDVIS

**Proyecto:** BAKEDVIS — Jarvis PWA local para inventario de horneados  
**Fecha de revisión:** 2026-10-01  
**Estado:** Planificación revisada  
**Conclusión:** Apto para pasar a implementación después de aplicar las correcciones indicadas.

---

## 1. Resumen ejecutivo

El plan BAKEDVIS está suficientemente definido para comenzar el desarrollo del MVP. La arquitectura general es coherente y la separación por fases es adecuada.

La idea central es:

```text
Voz / Texto
     ↓
Parser local
     ↓
Intent + datos
     ↓
Lógica de dominio
     ↓
Dexie / IndexedDB
     ↓
Movimiento de inventario
     ↓
Confirmación / resultado
```

La revisión detectó **2 problemas arquitectónicos importantes** y varios puntos de modelo de datos, unidades, inventario, compras y reconocimiento de voz que conviene resolver antes de comenzar F0.

Los cambios más importantes son:

1. No considerar Web Speech Recognition como garantía de funcionamiento 100% offline.
2. Mover la frecuencia de compra de `productos` a `insumos`.
3. Simplificar y clarificar `receta_detalle`.
4. Establecer que todo cambio de stock genere un movimiento.
5. Implementar compatibilidad entre unidades.
6. Permitir correcciones/reversiones de producciones.
7. Diferenciar claramente datos reales de datos estimados.
8. Separar el núcleo de inventario de la capa de voz Jarvis.

---

# 2. Evaluación general

| Área | Evaluación |
|---|---|
| Concepto del MVP | ✅ Bien definido |
| Stack tecnológico | ✅ Adecuado |
| Modelo de inventario | 🟡 Requiere ajustes |
| Modelo de recetas | 🟡 Requiere ajustes menores |
| Producción | ✅ Correcto con mejoras |
| Lista de compras | ✅ Correcta con mejoras |
| Voz / Jarvis | 🟡 Requiere aclaraciones |
| PWA / offline | ✅ Adecuado |
| Backup | ✅ Adecuado |
| Fases de desarrollo | 🟡 Conviene reorganizarlas ligeramente |
| Escalabilidad del MVP | ✅ Buena |

El proyecto puede continuar, pero se recomienda actualizar la especificación antes de programar.

---

# 3. Problema arquitectónico: 100% local y Web Speech API

El plan indica:

> 100% local: Dexie.js (IndexedDB) + backup JSON. Sin Supabase por ahora.

Y también:

> Web Speech API es-ES (Recognition + Synthesis)

El problema es que **no se debe garantizar que Speech Recognition funcione completamente offline en todos los navegadores**.

Dexie, IndexedDB, el parser local y la lógica de inventario sí pueden ser locales. El reconocimiento de voz depende de la implementación disponible en el navegador.

## Recomendación

Cambiar la definición por:

> **Datos y lógica 100% locales. IndexedDB/Dexie, parser y operaciones de inventario funcionan sin servidor. El reconocimiento de voz utiliza Web Speech API cuando está disponible; el texto siempre funciona como fallback.**

La arquitectura recomendada es:

```text
                 BAKEDVIS
                    │
          ┌─────────┴─────────┐
          │                   │
    Voz disponible          Texto
          │                   │
 Web Speech API            Input
          │                   │
          └─────────┬─────────┘
                    ↓
              Parser local
                    ↓
             Intent + datos
                    ↓
              Lógica dominio
                    ↓
                  Dexie
                    ↓
              Confirmación
                    ↓
                Resultado
```

Si en el futuro se requiere reconocimiento de voz realmente offline, se podrá incorporar un motor STT local. No se recomienda introducirlo en el MVP.

---

# 4. Problema del modelo: frecuencia de compra

Actualmente:

```text
productos(
    id,
    nombre,
    metodo,
    prod_diaria_est,
    dias_compra_frecuencia
)
```

Pero la frecuencia de compra corresponde realmente al **insumo**, no al producto.

Ejemplo:

- Harina → cada 7 días.
- Huevos → cada 3 días.
- Levadura → cada 14 días.
- Gas → cada 30 días.

Un mismo producto puede utilizar varios insumos con frecuencias de compra diferentes.

## Corrección

La tabla debería ser:

```text
insumos(
    id,
    nombre,
    unidad_base,
    stock_actual,
    stock_minimo,
    stock_objetivo,
    dias_compra_frecuencia,
    es_aprox
)
```

Y `dias_compra_frecuencia` debe eliminarse de `productos`.

---

# 5. Mejora del modelo `receta_detalle`

Actualmente:

```text
receta_detalle(
    id,
    receta_id,
    insumo_id,
    cantidad_lote,
    unidad_lote,
    tipo,
    modo
)
```

La lógica puede simplificarse.

## Modelo recomendado

```text
receta_detalle(
    id,
    receta_id,
    insumo_id,
    cantidad,
    unidad,
    tipo,
    modo
)
```

Ejemplo:

```text
Harina:
cantidad = 1000
unidad = g
modo = por_lote
```

Otro ejemplo:

```text
Chocolate:
cantidad = 20
unidad = g
modo = por_unidad
```

El cálculo queda:

```text
por_unidad:
    consumo = cantidad × piezas

por_lote:
    consumo = cantidad × (piezas / rendimiento)
```

Esto simplifica la implementación y hace más claro el significado de cada campo.

---

# 6. Regla fundamental del inventario

Se recomienda establecer una regla arquitectónica:

> **Nunca modificar stock sin generar un movimiento.**

Ejemplo:

```text
Stock inicial:
2 kg harina

Movimiento:
ajuste_inicial +2000 g

Stock:
2000 g
```

Producción:

```text
60 alfajores

Movimiento:
produccion -1200 g

Stock:
800 g
```

Compra:

```text
5 kg harina

Movimiento:
entrada +5000 g

Stock:
5800 g
```

Ajuste manual:

```text
+500 g

Movimiento:
ajuste +500 g
```

Esto permite reconstruir el historial del inventario y responder preguntas como:

> ¿Qué pasó con mi harina?

Ejemplo:

```text
Harina

Inicial       +2.0 kg
Producción    -1.2 kg
Compra        +5.0 kg
Ajuste        +0.5 kg
----------------------
Actual         6.3 kg
```

---

# 7. Producciones parciales

La fórmula definida para `por_lote` es correcta:

```text
consumo =
cantidad_lote × (cantidad_producida / rinde_piezas)
```

Ejemplo:

```text
Receta:
2 kg harina

Rendimiento:
50 alfajores
```

Consumo por unidad:

```text
2000 g / 50
= 40 g
```

Producción:

```text
60 alfajores
```

Consumo:

```text
40 × 60
= 2400 g
= 2.4 kg
```

Esto permite producir cantidades que no corresponden exactamente a una receta completa.

Por ejemplo:

```text
25 unidades
```

consume:

```text
2 kg × (25 / 50)
= 1 kg
```

La estructura `por_lote` es adecuada para este comportamiento.

---

# 8. Consumibles

Los consumibles pueden mantenerse dentro del mismo sistema de recetas.

Ejemplos:

```text
Aceite:
tipo = consumible
modo = por_lote
cantidad = 1
unidad = L
```

```text
Papel:
tipo = consumible
modo = por_unidad
cantidad = 1
unidad = unid
```

```text
Gas:
tipo = consumible
modo = por_lote
cantidad = 0.1
unidad = garrafa
```

No es necesario crear un sistema de cálculo separado para cada consumible.

La distinción:

```text
tipo = ingrediente | consumible
modo = por_unidad | por_lote
```

es suficiente para el MVP.

---

# 9. Compatibilidad de unidades

El sistema debe impedir operaciones entre unidades incompatibles.

## Dimensiones

```text
mass:
    g
    kg

volume:
    ml
    L

count:
    unid

container:
    garrafa
```

Conversión:

```text
1 kg = 1000 g
1 L = 1000 ml
```

Pero:

```text
kg + L       ❌
g + unid     ❌
L + garrafa  ❌
```

Una implementación interna puede utilizar:

```ts
type Dimension =
    | "mass"
    | "volume"
    | "count"
    | "container";
```

Esto evita errores de inventario.

---

# 10. Gas y garrafas

La regla:

```text
1 garrafa = 1 unidad
```

es adecuada si BAKEDVIS solamente controla cantidad de garrafas.

No se debe asumir automáticamente cuánto contenido tiene una garrafa.

Por tanto:

```text
Gas
unidad_base = garrafa
stock = 2
```

Debe permanecer como:

```text
2 garrafas
```

y no convertirse arbitrariamente a litros o kilogramos.

---

# 11. Producción estimada

El plan utiliza:

```text
prod_diaria_est
```

y si el usuario no sabe:

```text
20 unidades/día
```

Esto es útil para permitir que el sistema funcione inmediatamente, pero debe quedar claro que se trata de una estimación.

Ejemplo de interfaz:

```text
Producción estimada
≈ 20 unidades/día
```

En la lista de compras:

```text
⚠ Cálculo basado en producción estimada
```

El sistema no debe presentar ese valor como un dato confirmado.

---

# 12. Datos estimados

Ya existe:

```text
recetas.es_estimada
insumos.es_aprox
```

Se recomienda mantener esta separación.

Las posibles fuentes de aproximación son:

```text
Producción diaria
Rendimiento de receta
Stock inicial
Mínimo sugerido
Objetivo sugerido
```

No se recomienda utilizar un único campo global para representar todos estos casos.

---

# 13. Fórmula de lista de compras

La fórmula propuesta es adecuada:

```text
consumo_diario =
Σ[(cantidad_lote / rinde) × prod_diaria_est]

minimo =
manual si existe
si no:
consumo_diario × 3

objetivo =
consumo_diario × dias_objetivo × 1.2

si stock_actual <= minimo:
    a_comprar = objetivo - stock_actual
```

Prioridades:

```text
critica:
stock <= 0

alta:
stock <= 50% del mínimo

media:
stock <= mínimo
```

La lógica es válida como punto de partida.

---

# 14. Stock negativo

BAKEDVIS permite registrar una producción aunque no exista suficiente stock.

Ejemplo:

```text
Stock:
500 g

Necesario:
1.2 kg
```

El sistema puede permitir:

```text
stock final = -700 g
```

Esto es útil porque evita que el usuario pierda el registro real de producción.

Sin embargo, la interfaz debería explicar el significado.

En lugar de mostrar solamente:

```text
-700 g
```

se recomienda:

```text
Faltante:
700 g
```

Internamente el stock puede continuar siendo:

```text
-700 g
```

La fórmula de compra puede entonces calcular:

```text
objetivo - stock_actual
```

Ejemplo:

```text
objetivo = 5 kg
stock = -0.7 kg

compra =
5 - (-0.7)
= 5.7 kg
```

---

# 15. Fuzzy matching

El plan propone:

```text
fuzzy <= 2
```

Esto puede funcionar para errores pequeños:

```text
harinaa → harina
alfajore → alfajor
```

pero no debería ser la única estrategia.

## Orden recomendado

```text
1. Coincidencia exacta
2. Normalización
3. Alias
4. Fuzzy matching
5. Pregunta al usuario si existen varias coincidencias
```

Ejemplo:

```text
"harina"
```

Si existen:

```text
Harina
Harina de trigo
Harina integral
```

el sistema no debería seleccionar una arbitrariamente.

Debe preguntar:

> ¿Harina de trigo o harina integral?

---

# 16. Estructura del parser

Se recomienda definir una estructura explícita:

```ts
interface ParsedCommand {
    intent: Intent;
    product?: string;
    ingredient?: string;
    quantity?: number;
    unit?: Unit;
    confidence: number;
}
```

Y:

```ts
type Intent =
    | "consultar_stock"
    | "registrar_produccion"
    | "registrar_entrada"
    | "leer_compras"
    | "agregar_receta_extra"
    | "ayuda"
    | "confirmacion";
```

Esto permite separar:

```text
voz
↓
parser
↓
intent
↓
lógica de negocio
```

y evita mezclar reconocimiento de lenguaje con operaciones de inventario.

---

# 17. Alias para voz

Se recomienda incorporar posteriormente una tabla:

```text
aliases(
    id,
    entidad_tipo,
    entidad_id,
    texto
)
```

Ejemplo:

```text
Producto:
Alfajor

Aliases:
alfajores
alfajor de maicena
alfajorcito
```

Otro:

```text
Insumo:
Harina de trigo

Aliases:
harina
harina trigo
harina blanca
```

No es necesario implementar esta funcionalidad en la primera versión de F0.

Puede agregarse durante el desarrollo de Jarvis.

---

# 18. Corrección de producciones

Este es un caso importante.

Supongamos:

```text
Usuario:
Hoy hice 60 alfajores
```

BAKEDVIS descuenta los ingredientes.

Después el usuario dice:

```text
Me equivoqué, fueron 40
```

No se debe simplemente cambiar:

```text
producciones.cantidad = 40
```

porque ya se realizaron movimientos de inventario.

Debe generarse una corrección.

Ejemplo:

```text
Producción original:
60

Corrección:
-20 unidades

Movimiento inverso:
+ consumo correspondiente a 20 unidades
```

Esto conserva el historial.

---

# 19. `referencia_id` en movimientos

Se recomienda ampliar:

```text
movimientos(
    id,
    fecha_hora,
    insumo_id,
    tipo,
    cantidad
)
```

a:

```text
movimientos(
    id,
    fecha_hora,
    insumo_id,
    tipo,
    cantidad,
    referencia_id
)
```

Ejemplo:

```text
movimiento:
tipo = produccion
referencia_id = 123
```

donde:

```text
producciones.id = 123
```

Esto permite relacionar:

```text
Movimiento
    ↓
Producción
    ↓
60 alfajores
    ↓
Fecha/hora
```

También puede utilizarse para entradas y ajustes.

---

# 20. Compras

La lista de compras calcula una cantidad recomendada, pero el usuario puede comprar una cantidad diferente.

Ejemplo:

```text
Necesitas:
4.3 kg harina

Compras:
5 kg
```

La aplicación debe registrar:

```text
Cantidad recomendada:
4.3 kg

Cantidad comprada:
5 kg
```

El movimiento debe ser:

```text
+5 kg
```

No +4.3 kg.

---

# 21. Redondeo de compras

La regla actual puede mantenerse como valor por defecto:

```text
g   → 100 g
kg  → 0.5 kg
L   → 0.5 L
unid → 1
```

Posteriormente puede agregarse:

```text
cantidad_compra_minima
multiplo_compra
```

Ejemplo:

```text
Harina:
múltiplo = 0.5 kg

Huevos:
múltiplo = 1 unidad

Gas:
múltiplo = 1 garrafa
```

No es necesario incluirlo en el MVP inicial.

---

# 22. Dashboard

No se recomienda almacenar estados derivados como:

```text
esta_critico
dias_restantes
prioridad
```

Estos valores pueden calcularse en tiempo real usando:

```text
stock_actual
consumo_diario
stock_minimo
stock_objetivo
```

Esto evita inconsistencias.

---

# 23. Modelo de datos recomendado

La estructura final recomendada para el MVP es:

```text
PRODUCTOS
├── id
├── nombre
├── metodo
└── prod_diaria_est

RECETAS
├── id
├── producto_id
├── rinde_piezas
└── es_estimada

RECETA_DETALLE
├── id
├── receta_id
├── insumo_id
├── cantidad
├── unidad
├── tipo
└── modo

INSUMOS
├── id
├── nombre
├── unidad_base
├── stock_actual
├── stock_minimo
├── stock_objetivo
├── dias_compra_frecuencia
└── es_aprox

PRODUCCIONES
├── id
├── fecha_hora
├── producto_id
└── cantidad

MOVIMIENTOS
├── id
├── fecha_hora
├── insumo_id
├── tipo
├── cantidad
└── referencia_id

CONFIG
├── key
└── value
```

Posteriormente:

```text
ALIASES
├── id
├── entidad_tipo
├── entidad_id
└── texto
```

---

# 24. Arquitectura recomendada

La regla arquitectónica principal debería ser:

> **El núcleo de BAKEDVIS nunca debe depender de Jarvis ni de la voz.**

Arquitectura:

```text
                    ┌──────────────┐
                    │     VOZ      │
                    └──────┬───────┘
                           ↓
                    ┌──────────────┐
                    │    PARSER    │
                    └──────┬───────┘
                           ↓
                    ┌──────────────┐
                    │    INTENT    │
                    └──────┬───────┘
                           ↓
┌──────────────┐    ┌──────────────┐
│      UI      │───→│ DOMAIN CORE  │
└──────────────┘    └──────┬───────┘
                           ↓
                    ┌──────────────┐
                    │    DEXIE     │
                    └──────────────┘
```

Por ejemplo, el botón:

```text
Hornear
```

debe llamar a:

```text
registrarProduccion()
```

Y el comando:

```text
"Hoy hice 60 alfajores"
```

debe terminar llamando a la misma función:

```text
Parser
   ↓
registrarProduccion()
```

Esto evita duplicar lógica.

---

# 25. Orden recomendado de desarrollo

Se recomienda implementar en este orden:

```text
1. Vite + React + TypeScript
        ↓
2. Dexie / IndexedDB
        ↓
3. Modelo de datos
        ↓
4. Conversión y compatibilidad de unidades
        ↓
5. Sistema de movimientos
        ↓
6. CRUD de inventario
        ↓
7. Recetas
        ↓
8. Motor de consumo
        ↓
9. Registro de producción
        ↓
10. Motor de lista de compras
        ↓
11. Parser de comandos
        ↓
12. Integración de voz
        ↓
13. Onboarding voz-first
        ↓
14. Backup / importación
        ↓
15. PWA / offline / instalación
        ↓
16. Modo cocina y pulido
```

Este orden reduce el riesgo de construir primero un onboarding complejo sobre un modelo de datos que todavía puede cambiar.

---

# 26. Reorganización recomendada de fases

## F0.1 — Base técnica

```text
Vite
React
TypeScript
TailwindCSS
PWA
Dexie
Routing
Modelo de datos
```

## F0.2 — Núcleo de inventario

```text
CRUD de insumos
Unidades
Conversión
Stock
Movimientos
```

## F0.3 — Recetas y producción

```text
Productos
Recetas
Rendimiento
Consumo
Producción
Descuento de stock
```

## F0.4 — Onboarding

```text
Voz
Parser
Productos
Recetas
Stock inicial
Mínimos
```

## F1 — Inventario completo

```text
Dashboard
Inventario
Recetas
Producción
Historial
```

## F2 — Jarvis y compras

```text
Lista automática
Parser completo
7 intents
Confirmaciones
TTS
Modo cocina
```

## F3 — PWA y respaldo

```text
Instalación
Iconos
Backup JSON
Importación
Borrado seguro
Pulido
```

---

# 27. Lista de cambios obligatorios

Antes de comenzar la implementación:

### 🔴 Obligatorio

- [ ] No garantizar Web Speech Recognition como offline.
- [ ] Mover `dias_compra_frecuencia` a `insumos`.
- [ ] Cambiar `cantidad_lote` por `cantidad`.
- [ ] Todo cambio de stock debe generar un movimiento.
- [ ] Definir compatibilidad de unidades.
- [ ] Mantener producciones corregibles mediante movimientos inversos.
- [ ] Diferenciar datos estimados de datos confirmados.
- [ ] Separar el núcleo de inventario de Jarvis.

---

# 28. Mejoras recomendadas

### 🟡 Recomendado

- [ ] Sistema de aliases.
- [ ] `referencia_id` en movimientos.
- [ ] Permitir modificar cantidad realmente comprada.
- [ ] No guardar estados derivados.
- [ ] Matching exacto → normalización → alias → fuzzy.
- [ ] Mostrar cuándo un cálculo depende de una estimación.
- [ ] Guardar `fecha_hora` en producciones y movimientos.
- [ ] Permitir corrección de producciones.

---

# 29. Elementos que pueden mantenerse

### 🟢 Mantener

- PWA.
- React + TypeScript.
- Vite.
- TailwindCSS.
- Dexie.
- IndexedDB.
- Sin backend.
- Sin LLM.
- Voz como interfaz principal.
- Texto como fallback.
- Recetas escalables por rendimiento.
- Confirmación para producción.
- Lista de compras automática.
- Backup JSON.
- Modo cocina.
- Onboarding rápido.
- Funcionamiento local del núcleo.
- Unidades g/kg/L/unid/garrafa.

---

# 30. Conclusión final

El plan BAKEDVIS presenta una arquitectura viable para un MVP de inventario orientado a pequeños emprendimientos de horneados.

La idea principal debe mantenerse:

```text
Voz / Texto
     ↓
Parser local
     ↓
Intent
     ↓
Lógica de dominio
     ↓
Dexie
     ↓
Movimientos
     ↓
Inventario actualizado
```

El cambio arquitectónico más importante es separar el **núcleo local de inventario** de la **capa Jarvis/voz**.

De esta forma:

- la aplicación funciona aunque la voz no esté disponible;
- los botones y la voz utilizan la misma lógica;
- el inventario permanece independiente del reconocimiento de lenguaje;
- es posible cambiar Web Speech API por otro motor en el futuro;
- los movimientos permiten reconstruir el historial;
- las recetas y producciones pueden corregirse sin destruir información histórica.

## Estado recomendado

**BAKEDVIS puede pasar de planificación a implementación después de aplicar las correcciones de este reporte.**

La prioridad debe ser construir primero un núcleo sólido de:

```text
Dexie
  +
Unidades
  +
Movimientos
  +
Inventario
  +
Recetas
  +
Producción
```

y posteriormente añadir:

```text
Parser
  +
Voz
  +
Jarvis
```

De esta forma, **Jarvis se convierte en una interfaz inteligente sobre un sistema de inventario ya funcional, en lugar de convertirse en una dependencia del sistema.**
