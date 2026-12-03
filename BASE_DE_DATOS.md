# Base de datos — La Brasa Restobar (PostgreSQL / Supabase, 3FN)

**27 tablas** en Tercera Forma Normal, **6 vistas** que calculan los importes, y seguridad para Supabase (RLS activo y sin acceso público por la API).

| Archivo | Para qué |
|---|---|
| `server/schema.sql` | Crea catálogos, tablas, índices, vistas y seguridad. Se puede ejecutar varias veces. |
| `server/datos_iniciales.sql` | Mesas, categorías, carta y etiquetas (generado desde `src/data.js` con `node scripts/generar-datos-iniciales.mjs`). |

**Instalación:** el servidor ejecuta ambos al arrancar con `DATABASE_URL`. También puedes pegarlos en Supabase → **SQL Editor** → **Run** (primero `schema.sql`, luego `datos_iniciales.sql`).

---

## 1. Diagrama entidad-relación

```mermaid
erDiagram
    TIPOS_DOCUMENTO   ||--o{ CLIENTES           : identifica
    TIPOS_COMPROBANTE ||--o{ SERIES             : numera
    TIPOS_COMPROBANTE |o--o{ SOLICITUDES        : "pide"
    SERIES            ||--o{ COMPROBANTES       : correlativo
    CLIENTES          |o--o{ COMPROBANTES       : "se emite a"
    CLIENTES          |o--o{ SOLICITUDES        : "datos de"
    COMPROBANTES      ||--|{ PAGOS              : "se paga con"
    METODOS_PAGO      ||--o{ PAGOS              : medio
    COMPROBANTES      |o--o{ COMANDAS           : "cobra"
    COMPROBANTES      ||--o| RESENAS            : califica
    MESAS             |o--o{ COMANDAS           : "se pide en"
    PEDIDOS_WEB       |o--o| COMANDAS           : "se cocina como"
    DISTRITOS_REPARTO |o--o{ PEDIDOS_WEB        : "se entrega en"
    MESAS             ||--o{ SOLICITUDES        : avisa
    ESTADOS_MESA      ||--o{ MESAS              : "estado actual"
    ESTADOS_COMANDA   ||--o{ COMANDAS           : estado
    COMANDAS          ||--|{ COMANDA_ITEMS      : contiene
    PRODUCTOS         ||--o{ COMANDA_ITEMS      : "se vende en"
    CATEGORIAS        ||--o{ PRODUCTOS          : agrupa
    PRODUCTOS         ||--o| PRODUCTO_FOTOS     : tiene
    PRODUCTOS         ||--o{ PRODUCTO_ETIQUETAS : "etiquetada"
    ETIQUETAS         ||--o{ PRODUCTO_ETIQUETAS : "se usa en"
    ROLES             ||--o{ USUARIOS           : "da acceso a"
    CLIENTES_WEB      |o--o{ PEDIDOS_WEB        : "hace"
    DISTRITOS_REPARTO |o--o{ CLIENTES_WEB       : "vive en"
    CLIENTES          |o--o{ CLIENTES_WEB       : "factura con"
    TIPOS_COMPROBANTE |o--o{ CLIENTES_WEB       : "prefiere"

    TIPOS_DOCUMENTO {
        char codigo PK "1 DNI, 6 RUC"
        varchar nombre
        smallint longitud
    }
    TIPOS_COMPROBANTE {
        char codigo PK "01 Factura, 03 Boleta"
        varchar nombre
    }
    METODOS_PAGO {
        smallint id PK
        varchar nombre UK
        boolean en_linea
    }
    ESTADOS_COMANDA {
        varchar codigo PK
        varchar descripcion
        smallint orden UK
    }
    MESAS {
        smallint id PK
        boolean activa
        varchar estado FK
        timestamptz estado_desde
    }
    CATEGORIAS {
        int id PK
        varchar nombre UK
        smallint orden
    }
    PRODUCTOS {
        varchar id PK
        int categoria_id FK
        varchar nombre
        varchar descripcion
        numeric precio "precio actual con IGV"
        boolean disponible
        boolean activo "baja logica"
        varchar dibujo
        char color_1
        char color_2
        char color_3
    }
    PRODUCTO_FOTOS {
        varchar producto_id PK, FK
        bytea imagen
        varchar tipo_mime
        bigint version
    }
    ETIQUETAS {
        int id PK
        varchar nombre UK
    }
    PRODUCTO_ETIQUETAS {
        varchar producto_id PK, FK
        int etiqueta_id PK, FK
    }
    CLIENTES {
        int id PK
        char tipo_documento FK
        varchar numero_documento "UNIQUE con tipo"
        varchar nombre
        varchar direccion
    }
    SERIES {
        char serie PK
        char tipo_comprobante FK
        int ultimo_numero
    }
    COMPROBANTES {
        varchar id PK
        char serie FK
        int numero "UNIQUE con serie"
        timestamptz fecha_emision
        int cliente_id FK "NULL = clientes varios"
        numeric tasa_igv
        varchar origen
    }
    PAGOS {
        int id PK
        varchar comprobante_id FK
        smallint metodo_pago_id FK
        numeric monto
        numeric monto_recibido
        varchar numero_operacion
    }
    DISTRITOS_REPARTO {
        smallint id PK
        varchar nombre UK
        boolean activo
    }
    ESTADOS_MESA {
        varchar codigo PK "libre, ocupada, cancelada, reservada"
        varchar descripcion
        smallint orden UK
    }
    ROLES {
        varchar codigo PK "admin, caja, cocina, mozo, delivery"
        varchar nombre UK
    }
    USUARIOS {
        int id PK
        varchar usuario UK
        varchar nombre
        varchar rol FK
        varchar clave_hash "scrypt + sal"
        boolean activo
        timestamptz creado
    }
    CLIENTES_WEB {
        int id PK
        char telefono UK
        varchar nombre
        varchar pin_hash "scrypt + sal"
        smallint distrito_id FK
        varchar direccion
        varchar referencia
        char tipo_comprobante FK
        int cliente_id FK
        timestamptz creado
    }
    PEDIDOS_WEB {
        varchar id PK
        char codigo UK "para el seguimiento"
        int cliente_web_id FK "NULL si no guardó sus datos"
        varchar tipo_entrega "delivery o recojo"
        varchar nombre_contacto
        char telefono
        smallint distrito_id FK
        varchar direccion
        varchar referencia
        timestamptz creado
    }
    COMANDAS {
        varchar id PK
        smallint mesa_id FK "o NULL si es web"
        varchar pedido_web_id FK "o NULL si es mesa"
        varchar estado FK
        varchar origen
        varchar nota
        timestamptz creado
        varchar comprobante_id FK "NULL = cuenta abierta"
    }
    COMANDA_ITEMS {
        varchar comanda_id PK, FK
        varchar producto_id PK, FK
        smallint cantidad
        numeric precio_unitario "precio cobrado"
    }
    SOLICITUDES {
        varchar id PK
        smallint mesa_id FK
        varchar tipo "mozo o cuenta"
        char tipo_comprobante FK
        int cliente_id FK
        timestamptz creado
    }
    RESENAS {
        varchar id PK
        varchar comprobante_id FK "UNIQUE"
        smallint estrellas
        varchar comentario
        timestamptz fecha
    }
```
*(GitHub y VS Code muestran este diagrama; también puedes pegarlo en https://mermaid.live)*

**Cómo se lee el flujo:** una **mesa** genera **comandas** con sus **ítems**; mientras `comprobante_id` es NULL están **pendientes de pago** y cocina no las ve. Al cobrar, se crea un **comprobante** (con su **serie**, el **cliente** si dio DNI o RUC, y su **pago**), las comandas pendientes de esa mesa apuntan a él y **recién pasan a cocina** (nuevo → preparando → listo → entregado). El detalle y los totales del comprobante se **calculan** a partir de esas comandas.

**Pedidos por internet:** un `pedidos_web` guarda los datos de entrega (dependen del pedido, no del cliente que factura) y se cocina como una `comanda` sin mesa. El pedido se paga al hacerlo, así que nace con su `comprobante_id` y entra directo a cocina. Estados: nuevo → preparando → listo → **en_camino** (solo delivery) → entregado.

**Control de Administración:** la `bitacora` guarda cada acción con su usuario (el nombre y el área salen de `usuarios`, no se copian). En `cierres_caja` solo se guarda lo que se **contó**; lo **esperado** se calcula sumando los pagos en efectivo de ese día, así que nunca se contradice con las ventas (3FN).

**Control de stock:** `productos.controla_stock` indica si el producto lleva inventario. El stock actual **no se guarda**: se calcula sumando `movimientos_stock` (vista `v_stock`), así nunca se contradice con su historial (3FN). Una venta siempre apunta a su comprobante (CHECK).

**Estado de las mesas:** cuando llega un pedido la mesa pasa a `ocupada`; al cobrar toda la cuenta, a `cancelada` (en Perú, *cancelar* = pagar). Cuando el comensal se retira, el mozo la marca `libre`. La app no deja liberar una mesa con algo por cobrar o con pedidos aún en cocina. El estado depende solo de la mesa, por eso es una columna de `mesas` con su catálogo `estados_mesa` (3FN).

**Acceso por área:** cada `usuario` del personal tiene un `rol` (catálogo `roles`); la app decide qué pantallas y acciones le permite. Las claves se guardan como `clave_hash` (scrypt con sal), nunca en texto.

**Clientes que guardan sus datos:** `clientes_web` guarda la dirección habitual, el PIN cifrado y, si pidió comprobante con DNI o RUC, el `cliente_id` (no repite nombre ni documento, que ya están en `clientes`). Cada `pedidos_web` apunta a su `cliente_web_id`, y así se arma el historial "Pedir de nuevo". Los datos de entrega del pedido se siguen guardando en `pedidos_web` porque son los de **ese** pedido: si el cliente cambia de dirección, sus pedidos anteriores no cambian.

**Regla de negocio "primero se paga":** la restricción `comanda_pagada_para_cocina` (`CHECK (estado = 'nuevo' OR comprobante_id IS NOT NULL)`) impide, en la propia base de datos, que una comanda avance en cocina sin estar pagada.

---

## 2. Diccionario de datos

| Tabla | Clave primaria | Descripción | Claves foráneas |
|---|---|---|---|
| `tipos_documento` | `codigo` | Catálogo 06 SUNAT: DNI (1), RUC (6) | — |
| `tipos_comprobante` | `codigo` | Catálogo 01 SUNAT: Factura (01), Boleta (03) | — |
| `metodos_pago` | `id` | Efectivo, Tarjeta, Yape, Plin | — |
| `estados_comanda` | `codigo` | nuevo → preparando → listo → entregado | — |
| `bitacora` | `id` | Quién hizo qué y cuándo (acción y detalle) | `usuario_id` (NULL si fue un cliente o el sistema) |
| `cierres_caja` | `id` | Arqueo: día, quién cerró, efectivo contado, nota (lo esperado se calcula en `v_cierres_caja`) | `usuario_id` |
| `movimientos_stock` | `id` | Entradas y salidas de inventario (ingreso, venta, merma, ajuste). El stock = suma de movimientos | `producto_id`, `comprobante_id` |
| `estados_mesa` | `codigo` | Libre, Ocupada, Cuenta cancelada (pagó, por liberar), Reservada | — |
| `mesas` | `id` | Número de mesa, su **estado actual** y desde cuándo | `estado` |
| `categorias` | `id` | Hamburguesas, Salchipapas, … | — |
| `productos` | `id` | Carta: nombre, precio actual, disponible, activo | `categoria_id` |
| `producto_fotos` | `producto_id` | Foto real (1 a 1) | `producto_id` |
| `etiquetas` | `id` | Palabras clave del bot | — |
| `producto_etiquetas` | (`producto_id`, `etiqueta_id`) | Relación muchos a muchos | ambas |
| `clientes` | `id` (único: tipo + número de documento) | Nombre o razón social, dirección | `tipo_documento` |
| `series` | `serie` | B001 / F001 y su último número | `tipo_comprobante` |
| `comprobantes` | `id` (único: serie + número) | Fecha, tasa de IGV, origen (caja/qr) | `serie`, `cliente_id` |
| `pagos` | `id` | Monto, monto recibido, n.° de operación | `comprobante_id`, `metodo_pago_id` |
| `distritos_reparto` | `id` | Distritos con delivery | — |
| `roles` | `codigo` | Áreas: Administración, Caja, Cocina, Mozo, Delivery | — |
| `usuarios` | `id` (único: `usuario`) | Personal: nombre, clave cifrada, activo | `rol` |
| `clientes_web` | `id` (único: `telefono`) | Cliente que guardó sus datos: PIN cifrado, dirección habitual, comprobante preferido | `distrito_id`, `tipo_comprobante`, `cliente_id` |
| `pedidos_web` | `id` (único: `codigo`) | Pedido por internet: delivery o recojo, contacto y dirección | `distrito_id`, `cliente_web_id` |
| `comandas` | `id` | Pedido de una **mesa** o de un **pedido web** (exactamente uno: `CHECK num_nonnulls(...) = 1`); `comprobante_id` NULL = pendiente de pago | `mesa_id`, `pedido_web_id`, `estado`, `comprobante_id` |
| `comanda_items` | (`comanda_id`, `producto_id`) | Cantidad y precio cobrado | ambas |
| `solicitudes` | `id` (único: mesa + tipo) | "Llama al mozo" / "pide la cuenta" | `mesa_id`, `tipo_comprobante`, `cliente_id` |
| `resenas` | `id` (único: comprobante) | Estrellas y comentario | `comprobante_id` |

Además, cada tabla tiene restricciones `CHECK`: precios mayores a 0, estrellas de 1 a 5, cantidad de 1 a 50, monto recibido mayor o igual al monto, y tipo MIME de la foto.

---

## 3. Normalización paso a paso

### Diseño anterior (no normalizado)
```
productos(id, categoria, nombre, precio, arte{JSON}, tags[JSON], foto, ...)
comprobantes(id, tipo, serie, numero, mesa, cliente_tipo_doc, cliente_doc, cliente_nombre,
             cliente_direccion, gravada, igv, total, letras, pago_metodo, pago_recibido, pago_vuelto, ...)
comprobante_items(id, comprobante_id, producto_id, nombre, precio, cantidad)
comanda_items(id, comanda_id, producto_id, nombre, precio, cantidad)
solicitudes(id, mesa, tipo, datos{JSON})
resenas(id, mesa, estrellas, comentario, comprobante_id, fecha)
correlativos(serie, ultimo)
```

### 1FN — valores atómicos, sin grupos repetidos
| Problema | Solución |
|---|---|
| `productos.tags` guardaba una lista JSON (varios valores en una celda) | Tablas `etiquetas` y `producto_etiquetas` (muchos a muchos) |
| `productos.arte` era un objeto JSON | Columnas atómicas `dibujo`, `color_1`, `color_2`, `color_3` |
| `solicitudes.datos` era un JSON con tipo, documento, nombre y dirección | `tipo_comprobante` (FK) y `cliente_id` (FK a `clientes`) |

### 2FN — sin dependencias parciales de una clave compuesta
| Problema | Solución |
|---|---|
| En `comanda_items`, `nombre` dependía solo de `producto_id` (parte de la clave), no del ítem completo | Se quitó `nombre`; se obtiene con un JOIN a `productos` |
| `comprobante_items` repetía los productos que ya estaban en las comandas | Se eliminó la tabla: el detalle se calcula en la vista `v_comprobante_detalle` |

### 3FN — sin dependencias transitivas (un atributo no clave que depende de otro atributo no clave)
| Dependencia transitiva | Solución |
|---|---|
| `comprobante → cliente_doc → cliente_nombre, cliente_direccion` | Tabla `clientes`; el comprobante guarda solo `cliente_id` |
| `comprobante → serie → tipo` (B001 siempre es boleta) | `series(serie, tipo_comprobante)`; el comprobante solo guarda `serie` |
| `comprobante → pago_metodo, pago_recibido…` (el pago es otra entidad) | Tabla `pagos` + catálogo `metodos_pago` |
| `gravada`, `igv`, `total`, `letras` dependían del detalle, no de la clave | No se guardan: los calculan las vistas (o la app) |
| `pago_vuelto = recibido − total` | No se guarda: `monto_recibido − monto` |
| `resenas.mesa` dependía del comprobante | Se quitó; la mesa sale del comprobante → comandas |
| `comprobantes.mesa` dependía de las comandas cobradas | Se quitó; `comandas.comprobante_id` relaciona ambas |
| `comanda.estado = 'pagado'` dependía de si tenía comprobante | "Pagado" significa `comprobante_id IS NOT NULL` (y "pendiente de pago", que es NULL); no se guarda como estado |
| `productos.categoria` (texto repetido en cada producto) | Tabla `categorias` + `categoria_id` |
| `usuarios.rol_nombre` ("Caja" repetido en cada cajero) | Catálogo `roles`; el usuario guarda solo el código |
| `clientes_web.dni, razon_social` repetirían lo que ya está en `clientes` | `clientes_web.cliente_id` apunta a `clientes` |
| Valores de estado y tipo de documento escritos a mano en cada fila | Catálogos `estados_comanda`, `tipos_documento`, `tipos_comprobante` |

---

## 4. Decisiones de diseño (para defenderlas en la exposición)

1. **`comanda_items.precio_unitario` no es redundante.** Es el precio cobrado en ese momento, un hecho de la venta. `productos.precio` es el precio actual y puede cambiar. Comprobado: si la hamburguesa sube de S/ 14 a S/ 15 después de pedirla, el comprobante sigue cobrando S/ 14.
2. **`comprobantes.tasa_igv` se guarda** porque es la tasa vigente al emitir, y la ley puede cambiarla después.
3. **`pagos.monto` se guarda** aunque hoy coincide con el total, porque un comprobante podría pagarse con dos medios (parte en efectivo y parte con Yape).
4. **Baja lógica de productos (`activo = FALSE`)**. Un producto ya vendido no se borra, para que el historial siga mostrando su nombre.
5. **Foto en una tabla aparte (1 a 1)**, para no leer imágenes pesadas cada vez que se consulta la carta.
6. **Limitación conocida:** el nombre del cliente y el del producto se obtienen por JOIN. Si se editan después, una reimpresión mostrará el dato nuevo. En producción, la copia legal e inmutable es el XML enviado a SUNAT; por eso no se duplican en la base de datos.

---

## 5. Vistas

| Vista | Devuelve |
|---|---|
| `v_comprobante_detalle` | Productos de cada comprobante: descripción, precio unitario, cantidad e importe |
| `v_comprobantes` | Comprobante completo: número `B001-00000001`, tipo, mesa, cliente, op. gravada, IGV y total |
| `v_cierre_caja` | Ventas por día (hora de Perú) y método de pago |
| `v_carta` | Carta activa con categoría, foto (sí/no) y etiquetas |
| `v_cocina` | Pantalla de cocina: comandas pagadas y no entregadas, minutos desde el pago y productos |
| `v_pedidos_web` | Pedidos por internet con contacto, distrito, estado y total |

Consultas de ejemplo (Supabase → SQL Editor):
```sql
-- Comprobantes del día con sus totales
SELECT numero_completo, tipo_nombre, cliente, op_gravada, igv, total
FROM v_comprobantes WHERE fecha_emision::date = current_date ORDER BY numero_completo;

-- Cierre de caja de hoy
SELECT metodo_pago, operaciones, total FROM v_cierre_caja WHERE dia = current_date;

-- Productos más vendidos
SELECT descripcion, SUM(cantidad) AS unidades, SUM(importe) AS vendido
FROM v_comprobante_detalle GROUP BY descripcion ORDER BY unidades DESC LIMIT 10;

-- Calificación promedio
SELECT ROUND(AVG(estrellas), 1) AS promedio, COUNT(*) AS resenas FROM resenas;
```

---

## 6. Seguridad (Supabase)
- **RLS activo** en las 27 tablas, sin políticas: la API pública de Supabase no puede leer ni escribir nada.
- Se revocan los permisos de `anon` y `authenticated` en tablas y vistas; las vistas usan `security_invoker`.
- La app se conecta como dueña de las tablas (cadena *Session pooler*), así que no la afecta RLS.
- Claves del personal y PIN de clientes: solo el hash scrypt con sal (`scrypt$sal$hash`); ni la base ni el código guardan la clave en texto.
