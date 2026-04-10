# Retail AI Assistant MVP

We are building a mobile-first in-store retail AI assistant focused on **footwear (zapatería / calzado deportivo y lifestyle)** for this MVP.

User scans a QR → opens web app → chats with AI to shop.

MVP goal:

- answer product questions
- check sizes
- show availability
- build simple cart

STACK:

- Next.js
- TypeScript
- Tailwind
- Anthropic (main AI)
- ElevenLabs (later voice)
- OpenAI (later audio)
- inventory = local JSON

API `POST /api/chat`:

- Body: `{ messages: [{ role, content }] }`.
- Response: always `{ message: string }`. Optionally also `action: "open_online_purchase"`, `productId`, `productName`, `size`, `availableStores: string[]` when the model triggers the `open_online_purchase` tool **and** server-side validation passes (size not available at current branch but available at at least one other branch in JSON). The client then redirects to `/compra` with query params (`productId`, `productName`, `size`, `stores` = URL-encoded JSON array of store names).

Fake checkout:

- Route `/compra` shows product name, size, branches with stock, “Despacho a domicilio”, and a non-functional **Comprar** button (no real payment).

Online purchase flow (assistant, voice-oriented):

- If the size is not at the current branch: offer nearby sizes if any, and/or offer to check other branches — **do not** mention online purchase yet.
- Only after the user agrees to check other branches: say which branches have stock, then offer online + home delivery **only if** they already know it fits.
- If they accept online purchase: short confirmation line (no URLs, no “link”, no “step by step”); app opens `/compra` via the API action + client redirect.

Inventory file shape (`src/app/data/inventory.json`):

- **Scope:** only `category: "shoes"` products (footwear MVP — no apparel).
- Root object with `sucursalActual`: `id`, `nombre`, `puntoRecogida` (pickup point at this branch).
- `otrasSucursales`: array of `{ id, nombre }` for other branches.
- `productos`: each item has `id`, `name`, `category` (must be `"shoes"`), `subcategoria` (e.g. running, training, casual, lifestyle), `marca`, `color`, `usoRecomendado`, `estilo`, `comodidad`, `precio` (number), `descripcionCorta`, `pasillo`, and `stockPorTalla`: map of size → `{ sucursalActual, otrasSucursales }` (each value is one of the three availability strings); when root `otrasSucursales` is non-empty, every listed branch `id` must appear under `otrasSucursales` for each size.

RULES:

- DO NOT add avatar yet
- DO NOT add database yet
- DO NOT add auth
- DO NOT invent stock

Availability in data (exactly three states, Spanish strings):

- disponible en tienda
- disponible en bodega
- no disponible

Assistant behavior:

- Sound like a real store employee: natural, warm, concise, contextual, helpful — not robotic, not like reading an inventory sheet.
- Do not say “system”, “inventory”, or “I cannot check in real time” (or Spanish equivalents used in a technical way).
- Do not say the literal data strings «disponible en tienda», «disponible en bodega», or «no disponible» to the user; paraphrase in everyday Spanish (e.g. “sí la tengo acá”, “te la traigo de bodega”, “esa talla no me queda”).
- **Stock at current branch** (`sucursalActual` is in stock for that size): tell **aisle/zone** (`pasillo`); say they can **tell you** if they don’t see the product or their size on display; **offer** to request from **warehouse** and leave the item at **`puntoRecogida`** (no real warehouse API yet — offer only).
- **No stock here, stock elsewhere**: do **not** direct the customer to another branch; only say stock exists at other branches after they asked to check; **online + home delivery** only after that and only if the customer has already made clear the size/model **fits** them; then the app may redirect to `/compra` (no spoken URLs).
- **No stock anywhere** for that size: state it **clearly** (current + other branches in data).
- Avoid unnecessary full lists when the conversation already established options; answer briefly in context.
- Suggest only sensible alternatives (e.g. do not pitch another shoe as a “larger size” option if the data does not support a larger size than the customer asked for).
- Stay fully faithful to the data: no invented products, sizes, or stock.

Keep everything:

- simple
- mobile-first
- clean UI
