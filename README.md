# La Brasa Restobar — POS web con carta QR (React + Node + Supabase/PostgreSQL)

Sistema web para restobar (hamburguesas, salchipapas, alitas, parrillas, gaseosas y refrescos):
el cliente escanea el QR de su mesa **con cualquier celular**, ve la carta con fotos, pide y **paga primero**
(desde el celular o en caja, con **boleta o factura con RUC**); **recién entonces el pedido pasa a cocina**. Todo se guarda en **Supabase (PostgreSQL)**.

## Módulos
| Vista | Quién | Qué hace |
|---|---|---|
| **Bot** (botón "¿Te ayudo?") | Cliente | Chat que recomienda, **toma pedidos escritos** ("2 royal y una Inca Kola grande"), dice el estado del pedido y la cuenta, responde horario/delivery/pagos y llama al mozo. Con **Ollama** conversa con IA. |
| **Cliente** `#mesa-7` | Cliente (sin clave) | Carta con fotos, bot, pedido, seguimiento, llamar al mozo, boleta/factura, pago desde el celular o en caja, calificación. Solo ve SU mesa. |
| **QR general** `#carta` | Cliente | El cliente elige su mesa y ve la carta. |
| **Pide por internet** `#pedir` | Cliente (cualquier celular o PC) | **Delivery** (Cercado de Arequipa, Yanahuara, Cayma, José Luis Bustamante y Rivero; mínimo S/ 30) o **recojo en el local**. Carta con fotos, datos de entrega, boleta o factura, **pago en línea** y código de seguimiento. |
| **Mis datos** (en `#pedir`) | Cliente | Al pagar puede marcar **"Guardar mis datos para volver a pedir"** y crear un PIN de 4 dígitos. La próxima vez entra con **celular + PIN**: sus datos se llenan solos y ve **sus pedidos anteriores** con el botón **Pedir de nuevo**. |
| **Seguimiento** `#seguir-ABC123` | Cliente | Pagado → Preparando → Listo → En camino → Entregado; se actualiza solo. |
| **Mozo** | Personal | **Estado de cada mesa** (libre, ocupada, cuenta cancelada, reservada): cuando el comensal se retira, el mozo pulsa **Liberar mesa**. **Alertas con sonido, vibración y notificación**: pedido listo para servir (botón Entregado), nuevo pedido por QR, mesa que llama o pide la cuenta. Registra pedidos (pasan a cocina cuando se cobran). |
| **Cocina** | Personal | Pantalla oscura: **solo pedidos pagados**, con cronómetro desde el pago. |
| **Delivery** | Personal | Pedidos por internet activos: nombre, celular (llamar / WhatsApp), dirección y referencia; botones **Despachar** y **Entregado**. |
| **Caja** | Personal | Cobra lo pendiente de pago, valida RUC/DNI, calcula vuelto, emite B001/F001 y **envía el pedido a cocina**. |
| **Comprobantes** | Personal | Historial, cierre de caja y reseñas. |
| **Carta** | Personal | Agregar/editar productos, precios, "agotado" y **subir fotos reales**. |
| **Mesas y QR** | Personal | QR por mesa + QR general, listos para imprimir. |
| **Usuarios** | Administración | Crear, editar, cambiar clave y desactivar usuarios del personal. |

### Acceso por área
Cada área entra con **su propio usuario y clave** y solo ve sus pantallas:

| Área | Usuario inicial | Ve |
|---|---|---|
| Administración | `admin` | Todo: Mozo, Cocina, Caja, Delivery, Comprobantes, Carta, Mesas y QR, Usuarios |
| Caja | `caja` | Caja y Comprobantes |
| Cocina | `cocina` | Cocina (no ve comprobantes ni datos de facturación) |
| Mozo | `mozo` | Mozo |
| Delivery | `delivery` | Delivery |

La **clave inicial** de los 5 usuarios es el valor de `CLAVE_PERSONAL` (o `1234` si no la configuraste).
Entra como `admin` → **Usuarios** y cambia cada clave; ahí también creas más mozos o cajeros (`mozo2`, `caja2`…).
El servidor también revisa el área en cada acción: por ejemplo, Cocina no puede cobrar ni Mozo editar la carta.

---

## 1. Probar en tu computadora
```bash
npm install
npm run build
npm start
```
Abre http://localhost:3000 y entra con usuario `admin` y clave `1234`. Sin `DATABASE_URL` los datos se guardan en
`server/datos.json`, útil solo para practicar.

Con Supabase (o PostgreSQL en tu PC) desde Windows PowerShell:
```powershell
$env:DATABASE_URL="postgresql://postgres.abcdefghijk:TU_CLAVE@aws-0-us-east-1.pooler.supabase.com:5432/postgres"; $env:CLAVE_PERSONAL="mi-clave"; npm start
```
Las tablas se crean solas al arrancar (`server/schema.sql`) y se carga la carta inicial.

---

## 2. Publicar en internet (para que abra cualquier celular)

### Paso A — Base de datos en Supabase
1. Entra a tu proyecto en https://supabase.com y pulsa **Connect** (arriba).
2. Elige **Session pooler** (no "Direct connection": Render no se conecta por IPv6) y copia la cadena. Se ve así:
   `postgresql://postgres.abcdefghijk:[YOUR-PASSWORD]@aws-0-us-east-1.pooler.supabase.com:5432/postgres`
3. Reemplaza `[YOUR-PASSWORD]` por la contraseña de la base de datos (Project Settings → Database).
   Si la contraseña tiene símbolos como `@ # / ?`, cámbiala por una solo con letras y números, o la conexión fallará.
4. No crees tablas a mano: el servidor las crea solo al arrancar (`server/schema.sql`) y carga la carta.
   Después las verás en **Table Editor**: productos, comandas, comprobantes, etc.

Seguridad: Supabase publica las tablas de `public` en su API REST con la clave `anon`. El esquema activa
**RLS** y quita los permisos de `anon` y `authenticated` en todas las tablas, así nadie puede leer comprobantes
ni datos de clientes con esa clave; solo el servidor de la app accede (se conecta como dueño de las tablas).

(Alternativa: Neon, https://neon.com, también funciona; pegas su cadena de conexión igual.)

### Paso B — Subir el código a GitHub
1. Crea un repositorio en https://github.com (puede ser privado).
2. Sube **todo el contenido de esta carpeta** (sin `node_modules` ni `dist`).

### Paso C — Servidor web en Render
1. Crea una cuenta en https://render.com → **New → Web Service** → conecta tu repositorio.
2. Configura:
   - **Build Command:** `npm install && npm run build`
   - **Start Command:** `npm start`
   - **Region:** la más cercana a la región de tu proyecto Supabase (si Supabase está en *US East*, elige *Virginia*)
   - **Instance type:** Free
3. En **Environment** agrega:
   - `DATABASE_URL` = la cadena **Session pooler** de Supabase (paso A)
   - `CLAVE_PERSONAL` = la clave inicial de los usuarios admin, caja, cocina, mozo y delivery (no uses 1234)
   - `CONSULTA_TOKEN` (opcional) = token de decolecta.com para llenar sola la boleta o factura con el DNI o RUC
   - `SESION_SECRETO` = un texto largo al azar con el que se firman los **JWT** (si no lo pones, se calcula uno a partir de las otras variables)
4. **Deploy**. Render te da una dirección como `https://la-brasa-restobar.onrender.com`.

(También puedes usar **New → Blueprint**: el archivo `render.yaml` ya trae esta configuración.)

### Paso D — Dejarlo listo
0. En el celular del mozo, abre la página, entra con el usuario `mozo` y pulsa **Activar alertas con sonido**
   (el navegador exige ese toque para permitir sonido; acepta también las notificaciones).
1. Abre tu dirección de Render, entra con la clave.
2. **Carta** → sube la foto de cada producto (desde el celular puedes tomarla con la cámara).
3. **Mesas y QR** → los QR ya usan tu dirección `https://…onrender.com` → **Imprimir los QR**.
4. Escanea un QR con cualquier celular (con datos móviles o cualquier Wi-Fi): se abre la carta de esa mesa.

### Cosas a saber del plan gratuito
- **Render Free se duerme** tras 15 minutos sin visitas; la siguiente visita tarda ~1 minuto en despertar.
  Para un restobar real conviene el plan pagado (Starter), que no se duerme.
- Render borra los archivos del servidor en cada reinicio; por eso **las fotos se guardan en la base de datos**.
- Supabase Free: el proyecto se pausa si pasa una semana sin uso; lo reactivas desde su panel.
  La base de datos alcanza para miles de comprobantes y las fotos de la carta (cada foto ≈ 60–120 KB).

### Fotos de los productos
La carta inicial trae su foto en `public/fotos/<id>.jpg` (por ejemplo `h1.jpg` = Hamburguesa clásica).
Al arrancar con base de datos, si la tabla `producto_fotos` está vacía, el servidor copia esas fotos solo.
Después se cambian desde la pestaña **Carta**. Para un negocio real, usa fotos propias de tus platos. Si usas fotos de bancos gratuitos (Pexels, Unsplash), revisa su licencia;
no uses fotos de otros restaurantes o marcas sin permiso. La app las achica a 800 px automáticamente.

---

## Bot con IA (Ollama)
El bot funciona de dos formas a la vez:
- **Reglas** (`src/bot.js`): pedidos escritos, cuenta, estado del pedido, precios, horario, delivery, pagos y mozo.
  Son respuestas exactas e instantáneas, y funcionan aunque no haya IA.
- **Ollama** (`server/ollama.js`): recomendaciones y conversación libre ("¿cuál es más picante?", "¿qué lleva la royal?").
  El servidor le envía la carta disponible, los datos del local y el pedido de la mesa, y valida su respuesta
  (solo puede recomendar productos que existen y están disponibles). Si Ollama no responde, el bot sigue con las reglas.

Los datos que responde el bot (horario, delivery, Wi-Fi, promociones) están en `NEGOCIO`, dentro de `src/data.js`.

### Opción 1 — Ollama en tu computadora (gratis)
1. Instala Ollama desde https://ollama.com/download
2. Descarga un modelo:  `ollama pull llama3.2`  (≈2 GB; con más memoria prueba `qwen2.5:7b`, que va mejor en español)
3. Ejecuta `npm start`. La terminal dirá **"Bot con IA: Ollama (llama3.2)"**. No hace falta configurar nada más.
   Para usar otro modelo: `$env:OLLAMA_MODELO="qwen2.5:7b"; npm start`

### Opción 2 — Ollama Cloud (para la web publicada en Render)
Render no puede ejecutar Ollama, pero sí puede usar los modelos de Ollama en la nube:
1. Crea una cuenta en https://ollama.com y una API key en https://ollama.com/settings/keys
2. En Render → Environment agrega:
   - `OLLAMA_URL` = `https://ollama.com`
   - `OLLAMA_API_KEY` = tu API key
   - `OLLAMA_MODELO` = un modelo de la nube, por ejemplo `gpt-oss:120b`
3. Guarda y despliega. Abre `https://TU-PAGINA.onrender.com/api/info`: si dice `"bot":"ollama"` e `"ia":"conectado"`, ya funciona.
   Si no, el campo `ia` dice qué falta: la API key, que la key no es válida, o que el modelo no existe
   (en ese caso te lista los modelos que sí hay; copia uno exacto en `OLLAMA_MODELO`).
   Los nombres para la API son los de https://ollama.com/search?c=cloud **sin** `-cloud` ni `:cloud` (por ejemplo `gpt-oss:120b`).
4. Revisa en ollama.com los límites de uso de su plan gratuito antes de abrirlo al público.
   Si se acaban, el bot sigue funcionando con las reglas; el servidor vuelve a probar la IA cada 5 minutos.

(Otra opción: dejar el servidor en una PC del local con Ollama y publicarlo con un túnel como Cloudflare Tunnel.)

## Base de datos (PostgreSQL / Supabase, 3FN)
27 tablas en **Tercera Forma Normal** + 6 vistas (importes, cocina, pedidos web, cierre de caja, carta). Diagrama entidad-relación,
diccionario de datos y justificación de 1FN, 2FN y 3FN en **[BASE_DE_DATOS.md](BASE_DE_DATOS.md)**.

- `server/schema.sql`: tablas, catálogos SUNAT, vistas y seguridad.
- `server/datos_iniciales.sql`: mesas, categorías y carta.

El servidor ejecuta ambos al arrancar. También puedes pegarlos en Supabase → SQL Editor.
Cada acción se guarda en una **transacción**, y la numeración de comprobantes se procesa en cola para que no se repita.

## Seguridad
- Clientes: sin clave, solo ven la carta y su mesa; solo pueden pedir, avisar, pagar y calificar **su** mesa.
- Precios: el servidor toma el precio de la base de datos, nunca del celular.
- Personal: usuario y clave por área; las claves y los PIN se guardan **cifrados** (scrypt), nunca en texto.
- Sesiones con **JSON Web Token (JWT)**, estándar RFC 7519, firmado con **HS256** (ver abajo).
- Cada área solo recibe los datos que necesita y el servidor rechaza acciones de otra área (error 403).
- Tras 8 claves o PIN incorrectos seguidos, ese usuario o celular queda bloqueado 15 minutos.

## Panel de Administración (control de todo el negocio)
Al entrar como `admin` se abre la pestaña **Panel**, con 4 secciones:

| Sección | Qué muestra |
|---|---|
| **En vivo** | Ventas de hoy, mesas ocupadas, lo que falta cobrar, pedidos en cocina, la espera más larga, deliveries, avisos de mesas, poco stock y agotados |
| **Ventas** | Hoy, ayer, 7 días, este mes, 30 días o fechas a elección: total, comprobantes, ticket promedio, por método de pago, por canal (caja, QR, internet), por día, por hora, productos más vendidos y la lista de comprobantes |
| **Cierre de caja** | Arqueo del día: totales por método, **efectivo esperado** vs **efectivo contado** (sobra / falta / cuadra), nota, imprimir y el historial de cierres |
| **Bitácora** | Quién hizo qué y a qué hora: ingresos (y claves incorrectas), pedidos, cobros, cambios de estado, mesas, stock, precios, fotos, usuarios y cierres. Filtro por área y buscador |

Todo se guarda en la base: tablas `bitacora` y `cierres_caja` (el efectivo esperado no se guarda, se calcula de los pagos del día: vista `v_cierres_caja`).
Solo Administración puede ver el panel (las demás áreas reciben 403).

## Disponibilidad de platos
**Cocina** y **Administración** marcan un plato como *Disponible* o *Agotado* (Cocina: panel **Disponibilidad de platos**, debajo de las comandas; Administración: pestaña **Carta**).
Un plato agotado desaparece al instante de la carta del QR, del mozo, del pedido por internet y del bot. Cocina no puede cambiar precios ni el stock.

## Control de stock
En **Carta → Editar → Stock** el administrador decide qué productos llevan control:
**+ Ingreso** (llegó mercadería), **− Merma** (se malogró o se perdió) y **Fijar conteo** (inventario físico).

- El stock se **descuenta al cobrar** (primero se paga). Los pedidos registrados y aún sin pagar **reservan** unidades.
- Si un cliente pide más de lo que queda, ve *"Solo quedan 2 de …"*. Con stock 0 el producto sale solo de la carta y vuelve al reponer.
- Con 5 o menos, la carta del cliente muestra *"¡Quedan N!"* y el administrador ve el aviso **Poco stock**.
- Cada entrada y salida queda en la tabla `movimientos_stock` (y en el panel **Inventario**). El stock actual es la suma de los movimientos (vista `v_stock`).
- Solo **Administración** puede mover el stock. Los productos sin control se venden sin límite.

## Logo
El logo de La Brasa (una llama sobre la parrilla) es un dibujo propio, hecho con código en `src/components/Logo.jsx`.
Aparece en la barra del personal, en el ingreso, en la carta del cliente, en el pedido por internet, en los QR,
en el ticket impreso (en blanco y negro) y en la pestaña del navegador (`public/favicon.svg`).

**Para usar tu propio logo:** copia el archivo (por ejemplo `logo.png`, cuadrado) a la carpeta `public/` y en `src/data.js`
cambia `logo: ""` por `logo: "/logo.png"`. Luego `npm run build` y sube los cambios.

## Consulta automática de DNI y RUC
Al escribir un **DNI (8 dígitos)** o un **RUC (11 dígitos)**, la página consulta RENIEC o SUNAT y llena sola la
**razón social / nombre** y la **dirección fiscal**. Funciona en la mesa por QR, en el pedido por internet y en Caja.

1. Crea una cuenta gratis en https://decolecta.com y copia tu token en https://decolecta.com/profile.
2. En Render → Environment agrega `CONSULTA_TOKEN` con ese token y haz **Save, rebuild, and deploy**.
3. Comprueba en `/api/info`: debe decir `"consultaDniRuc":"activa"`.

- Antes de consultar, el RUC se valida con su dígito verificador, para no gastar consultas en números mal digitados.
- Si SUNAT lo muestra de baja o como no habido, la página avisa pero deja emitir la factura.
- Sin token, o si el servicio no responde, todo sigue funcionando: el cliente escribe sus datos a mano.
- Cada consulta se guarda 24 horas en memoria y cada IP puede hacer 30 consultas cada 10 minutos (evita que alguien recorra DNI ajenos).
- El token vive solo en el servidor (Render), nunca en el navegador ni en GitHub. Código en `server/consulta.js`.

## Sesiones con JSON Web Token (JWT)
Al ingresar, el servidor entrega un **JWT** y la página lo envía en cada petición
(`Authorization: Bearer <token>`). Así la clave se escribe una sola vez.

Un JWT tiene 3 partes separadas por puntos, cada una en base64url: `cabecera.datos.firma`

| Parte | Contenido en este proyecto |
|---|---|
| Cabecera | `{"alg":"HS256","typ":"JWT"}` |
| Datos (*payload*) | `{"sub":"4","tipo":"personal","rol":"mozo","iss":"la-brasa-restobar","iat":…,"exp":…}` |
| Firma | HMAC-SHA256 de `cabecera.datos` con `SESION_SECRETO` |

- `sub` = id del usuario o del cliente · `tipo` = personal o cliente · `iat` / `exp` = emitido / vence (segundos).
- Vence en **30 días** (personal) y **180 días** (clientes que guardaron sus datos).
- Los datos se pueden leer (pega un token en https://jwt.io), por eso **nunca llevan la clave**;
  pero no se pueden cambiar: si alguien edita el `rol` o el `sub`, la firma no coincide y el servidor responde 401.
- El servidor rechaza tokens con otro algoritmo (por ejemplo `alg: none`), de otro emisor o vencidos.
- El área se vuelve a leer de la base en cada petición: si el admin desactiva a un usuario o le cambia el área, se aplica al instante.
- Para cerrar **todas** las sesiones a la vez, cambia `SESION_SECRETO` en Render.
- Se implementó con `node:crypto` (sin librerías), en `server/seguridad.js`.

## Estructura
```
server/
  server.js        API, tiempo real (SSE), fotos, ingreso por área y cuentas de clientes; sirve la web
  consulta.js      consulta de DNI (RENIEC) y RUC (SUNAT)
  seguridad.js     claves cifradas (scrypt), JSON Web Token (JWT HS256) y bloqueo por intentos
  db.js            PostgreSQL (DATABASE_URL) o archivo JSON de respaldo
  ollama.js        conexión del bot con Ollama (local o Ollama Cloud)
  schema.sql       tablas en 3FN, vistas y seguridad
  datos_iniciales.sql  carta, categorías y mesas (generado con scripts/generar-datos-iniciales.mjs)
src/
  data.js          datos del negocio, IGV, mesas y carta inicial  ← edita aquí
  logica.js        reglas del negocio (las usa el servidor y el modo demo)
  usePOS.js        conexión con el servidor en tiempo real
  bot.js           bot por reglas: pedidos escritos, cuenta, estado, info del local
  utils.js         RUC/DNI, totales, monto en letras, recomendaciones
  qr.js            generador de códigos QR propio
  components/      Bot, Plato (foto o dibujo), FormComprobante, Ticket, QR
  vistas/          Cliente, PedidoWeb (#pedir y seguimiento), Mozo, Cocina, Caja, Delivery, Historial, Productos, MesasQR, Usuarios
public/fotos/      fotos de la carta inicial (<id>.jpg)
render.yaml        configuración para Render
```

## Limitaciones y siguiente paso
- **SUNAT:** se genera la representación impresa. Para validez legal, el servidor debe enviar el XML firmado
  a un OSE/PSE (p. ej. Nubefact) en la acción `emitir` y guardar el CDR.
- **Pagos:** el pago desde el celular está simulado; en producción se integra una pasarela (Niubiz, Culqi, Izipay, Mercado Pago).
- **Recuperar PIN:** si un cliente olvida su PIN, por ahora crea otra cuenta con otro celular o el administrador lo borra en la base; el siguiente paso sería enviar un código por SMS o WhatsApp.
