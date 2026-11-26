# Documentación de Funciones de IA - Proyecto BaVi

Este documento detalla las funciones que el Asistente Inteligente BaVi puede invocar para interactuar con el sistema subyacente (TypeScript/Dexie). La IA interpreta el lenguaje natural del usuario, BaVi realiza los cálculos internos y las bases de datos se actualizan según corresponda.

---

## 1. Funciones de Consulta (Solo Lectura)
Estas funciones permiten a la IA leer el estado del sistema sin modificar ningún dato.

*   `consultarInventario()`
*   `consultarInsumo(nombre)`
*   `consultarProducto(nombre)`
*   `consultarReceta(producto)`
*   `consultarProduccionEstimada(producto)`

**Ejemplo de Interacción:**
> **Usuario:** "¿Cuánto queso tengo?"
> **IA (invoca):** `consultarInsumo("queso")`

**Respuesta del Motor BaVi:**
```json
{
  "insumo": "Queso",
  "stock": 1.8,
  "unidad": "kg"
}
```

---

## 2. Función Principal (El Motor de Decisiones)
Esta es la función central para la demostración práctica del sistema. Conecta el producto con el inventario real.

*   `calcularProduccion(producto, cantidad)`

**Flujo lógico interno:**
`PRODUCTO` ➔ `RECETA` ➔ `REQUERIMIENTOS` ➔ `INVENTARIO` ➔ `VIABILIDAD`

**Ejemplo Práctico:**
> **Usuario:** "Quiero hacer 60 empanadas de arroz."
> **IA (invoca):** `calcularProduccion("Empanadas de arroz", 60)`

**Respuesta del Motor BaVi:**
```text
Producción solicitada: 60

[Arroz]
- Necesario: 3 kg
- Disponible: 3 kg
- Estado: suficiente

[Queso]
- Necesario: 2.4 kg
- Disponible: 1.8 kg
- Estado: insuficiente

[Faltante]
- 600 g de queso

[Capacidad máxima]
- 45 empanadas
```

---

## 3. Funciones para Modificar Inventario
Estas funciones alteran los datos reales almacenados en el sistema.

*   `registrarEntrada(insumo, cantidad, unidad)`
*   `registrarProduccion(producto, cantidad)`
*   `ajustarInventario(insumo, cantidad, motivo)`

**Ejemplo de Interacción:**
> **Usuario:** "Compré 2 kg de queso."
> **IA (invoca):** `registrarEntrada("Queso", 2, "kg")`
> *El inventario se actualiza automáticamente (1.8 kg + 2.0 kg = 3.8 kg).*

---

## 4. Funciones de Configuración de Recetas
Permiten que BaVi se configure íntegramente mediante lenguaje natural conversacional.

*   `crearProducto(nombre)`
*   `crearInsumo(nombre, unidad)`
*   `crearReceta(producto, rendimiento)`
*   `agregarIngredienteReceta(producto, insumo, cantidad, unidad)`
*   `consultarReceta(producto)`
*   `modificarIngredienteReceta(...)`

**Ejemplo de Interacción (Paso a Paso):**
1.  **Usuario:** "Crea la receta de empanadas de arroz."
2.  **BaVi:** "¿Cuántas unidades produce la receta?"
3.  **Usuario:** "60."
4.  **BaVi:** "¿Cuánto arroz necesita para esas 60?"
5.  **Usuario:** "3 kilos." *(La IA invoca las funciones correspondientes en background).*

---

## 5. Funciones de Lista de Compras (Control Predictivo)
Funciones clave para gestionar los faltantes y planificar abastecimiento.

*   `generarListaCompras()`
*   `consultarListaCompras()`
*   `agregarAListaCompras(insumo, cantidad)`
*   `marcarCompraRealizada(insumo)`

**Ejemplo de Interacción:**
> **Usuario:** "¿Qué nos falta para producir?"
> **IA (invoca):** `generarListaCompras()`
> **IA (Responde):** "Te faltan 600 gramos de queso para alcanzar las 60 empanadas."

---

## 6. Funciones de Control de Producción (Flujo Seguro)
Para evitar que la IA modifique inventarios por error o asuma cosas, el flujo de producción debe ser de **doble confirmación**.

*   `consultarProducciones()`
*   `registrarProduccion()` *(Uso interno)*
*   `calcularProduccion()`
*   `confirmarProduccion()`

**Flujo Seguro Recomendado:**
1.  **Usuario:** "Quiero hacer 60 empanadas"
2.  **IA:** Invoca `calcularProduccion()`
3.  **IA:** "Solo puedes hacer 45. ¿Quieres registrar 45?"
4.  **Usuario:** "Sí"
5.  **IA:** Invoca `confirmarProduccion()` (Actualiza inventario).

---

## 7. Lista Completa de Funciones para el MVP

### 📖 Consultas
*   `consultarInventario()`
*   `consultarInsumo()`
*   `consultarProducto()`
*   `consultarReceta()`
*   `consultarProducciones()`
*   `consultarListaCompras()`

### 🧮 Cálculos
*   `calcularProduccion()`
*   `calcularRequerimientos()`
*   `calcularCapacidadMaxima()`
*   `calcularFaltantes()`

### ✏️ Inventario
*   `registrarEntrada()`
*   `ajustarInventario()`

### 🏭 Producción
*   `prepararProduccion()`
*   `confirmarProduccion()`
*   `registrarProduccion()`

### 📋 Recetas
*   `crearProducto()`
*   `crearInsumo()`
*   `crearReceta()`
*   `agregarIngredienteReceta()`
*   `modificarReceta()`

### 🛒 Compras
*   `generarListaCompras()`
*   `agregarAListaCompras()`
*   `marcarCompraRealizada()`

---

## 8. Selección para la Primera Demo (Top 8 Funciones)
Para la exposición inicial, estas 8 funciones son suficientes para demostrar todo el concepto (Lenguaje Natural → Motor de Decisiones → Caso Práctico → Actualización Automática).

1.  `consultarInventario()`
2.  `consultarReceta()`
3.  `calcularProduccion()`
4.  `calcularCapacidadMaxima()`
5.  `calcularFaltantes()`
6.  `registrarEntrada()`
7.  `confirmarProduccion()`
8.  `generarListaCompras()`

### Flujo de la Demo:
👤 **Usuario:** "BaVi, quiero hacer 60 empanadas de arroz"
🤖 **IA:** (Invoca `calcularProduccion()`)
🧠 **Motor BaVi:** Cruza Receta + Inventario
📊 **Resultado en Pantalla:** 60 solicitadas / 45 posibles / 600 g de queso faltante
👤 **Usuario:** "¿Qué necesito comprar?"
🤖 **IA:** (Invoca `generarListaCompras()`)
🛒 **Resultado en Pantalla:** Queso: 600 g