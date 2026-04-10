import Anthropic from "@anthropic-ai/sdk";
import inventoryRaw from "@/app/data/inventory.json";
import { buildOnlinePurchasePayloadIfValid } from "./online-purchase";

const ALLOWED_AVAILABILITY = new Set([
  "disponible en tienda",
  "disponible en bodega",
  "no disponible",
]);

type Availability =
  | "disponible en tienda"
  | "disponible en bodega"
  | "no disponible";

type SucursalRef = {
  id: string;
  nombre: string;
};

type SucursalActual = SucursalRef & {
  puntoRecogida: string;
};

type StockTalla = {
  sucursalActual: Availability;
  otrasSucursales: Record<string, Availability>;
};

type Producto = {
  id: string;
  name: string;
  category: string;
  subcategoria: string;
  marca: string;
  color: string;
  usoRecomendado: string;
  estilo: string;
  comodidad: string;
  precio: number;
  descripcionCorta: string;
  pasillo: string;
  stockPorTalla: Record<string, StockTalla>;
};

type InventoryDocument = {
  sucursalActual: SucursalActual;
  otrasSucursales: SucursalRef[];
  productos: Producto[];
};

function assertAvailability(value: unknown, ctx: string): Availability {
  if (typeof value !== "string" || !ALLOWED_AVAILABILITY.has(value)) {
    throw new Error(
      `${ctx}: disponibilidad no válida; debe ser una de ${[...ALLOWED_AVAILABILITY].join(", ")}`,
    );
  }
  return value as Availability;
}

function requireProductString(
  p: Record<string, unknown>,
  key: string,
  productLabel: string,
): string {
  const v = p[key];
  if (typeof v !== "string" || !v.trim()) {
    throw new Error(`producto ${productLabel}: «${key}» debe ser texto no vacío`);
  }
  return v;
}

function parseInventoryDocument(data: unknown): InventoryDocument {
  if (typeof data !== "object" || data === null) {
    throw new Error("el inventario debe ser un objeto JSON");
  }
  const root = data as Record<string, unknown>;

  const sucursalRaw = root.sucursalActual;
  if (typeof sucursalRaw !== "object" || sucursalRaw === null) {
    throw new Error("sucursalActual debe ser un objeto con id, nombre y puntoRecogida");
  }
  const sc = sucursalRaw as Record<string, unknown>;
  if (
    typeof sc.id !== "string" ||
    typeof sc.nombre !== "string" ||
    typeof sc.puntoRecogida !== "string"
  ) {
    throw new Error("sucursalActual necesita id, nombre y puntoRecogida como texto");
  }
  const sucursalActual: SucursalActual = {
    id: sc.id,
    nombre: sc.nombre,
    puntoRecogida: sc.puntoRecogida,
  };

  if (!Array.isArray(root.otrasSucursales)) {
    throw new Error("otrasSucursales debe ser un array");
  }
  const otrasSucursales: SucursalRef[] = [];
  const otrasIds = new Set<string>();
  for (const entry of root.otrasSucursales) {
    if (typeof entry !== "object" || entry === null) {
      throw new Error("cada entrada en otrasSucursales debe ser un objeto");
    }
    const b = entry as Record<string, unknown>;
    if (typeof b.id !== "string" || typeof b.nombre !== "string") {
      throw new Error("cada sucursal necesita id y nombre como texto");
    }
    if (b.id === sucursalActual.id) {
      throw new Error("otrasSucursales no debe repetir el id de sucursalActual");
    }
    if (otrasIds.has(b.id)) {
      throw new Error(`id de sucursal duplicado: ${b.id}`);
    }
    otrasIds.add(b.id);
    otrasSucursales.push({ id: b.id, nombre: b.nombre });
  }

  if (!Array.isArray(root.productos)) {
    throw new Error("productos debe ser un array");
  }

  const productos: Producto[] = [];
  for (const entry of root.productos) {
    if (typeof entry !== "object" || entry === null) {
      throw new Error("cada producto debe ser un objeto");
    }
    const p = entry as Record<string, unknown>;
    if (typeof p.id !== "string" || typeof p.name !== "string") {
      throw new Error("cada producto necesita id y name como texto");
    }
    const label = p.name;
    if (p.category !== "shoes") {
      throw new Error(`producto ${label}: category debe ser exactamente «shoes»`);
    }
    const pasillo = requireProductString(p, "pasillo", label);
    const subcategoria = requireProductString(p, "subcategoria", label);
    const marca = requireProductString(p, "marca", label);
    const color = requireProductString(p, "color", label);
    const usoRecomendado = requireProductString(p, "usoRecomendado", label);
    const estilo = requireProductString(p, "estilo", label);
    const comodidad = requireProductString(p, "comodidad", label);
    const descripcionCorta = requireProductString(p, "descripcionCorta", label);
    if (typeof p.precio !== "number" || !Number.isFinite(p.precio) || p.precio < 0) {
      throw new Error(`producto ${label}: precio debe ser un número válido ≥ 0`);
    }
    const stockRaw = p.stockPorTalla;
    if (typeof stockRaw !== "object" || stockRaw === null || Array.isArray(stockRaw)) {
      throw new Error(`producto ${p.name}: stockPorTalla debe ser un objeto`);
    }
    const stockPorTalla: Record<string, StockTalla> = {};
    for (const [talla, tallaVal] of Object.entries(stockRaw)) {
      if (typeof tallaVal !== "object" || tallaVal === null || Array.isArray(tallaVal)) {
        throw new Error(`producto ${p.name}, talla ${talla}: debe ser un objeto`);
      }
      const tv = tallaVal as Record<string, unknown>;
      const sucursalActualStock = assertAvailability(
        tv.sucursalActual,
        `producto ${p.name}, talla ${talla}, sucursalActual`,
      );
      const otrasMap: Record<string, Availability> = {};
      if (tv.otrasSucursales !== undefined) {
        if (
          typeof tv.otrasSucursales !== "object" ||
          tv.otrasSucursales === null ||
          Array.isArray(tv.otrasSucursales)
        ) {
          throw new Error(`producto ${p.name}, talla ${talla}: otrasSucursales debe ser un objeto`);
        }
        for (const [sid, sval] of Object.entries(tv.otrasSucursales)) {
          if (!otrasIds.has(sid)) {
            throw new Error(
              `producto ${p.name}, talla ${talla}: sucursal «${sid}» no está en otrasSucursales`,
            );
          }
          otrasMap[sid] = assertAvailability(
            sval,
            `producto ${p.name}, talla ${talla}, sucursal ${sid}`,
          );
        }
      }
      if (otrasIds.size > 0) {
        for (const oid of otrasIds) {
          if (!(oid in otrasMap)) {
            throw new Error(
              `producto ${p.name}, talla ${talla}: falta stock para sucursal «${oid}» en otrasSucursales`,
            );
          }
        }
      }
      stockPorTalla[talla] = {
        sucursalActual: sucursalActualStock,
        otrasSucursales: otrasMap,
      };
    }
    productos.push({
      id: p.id,
      name: p.name,
      category: p.category,
      subcategoria,
      marca,
      color,
      usoRecomendado,
      estilo,
      comodidad,
      precio: p.precio,
      descripcionCorta,
      pasillo,
      stockPorTalla,
    });
  }

  return { sucursalActual, otrasSucursales, productos };
}

const inventory = parseInventoryDocument(inventoryRaw);

const OPEN_ONLINE_PURCHASE_TOOL = {
  name: "open_online_purchase",
  description:
    "Úsala solo en la misma respuesta en que el usuario acaba de aceptar comprar online con despacho, y solo si en el historial ya quedó claro: la talla no estaba en esta sucursal; el usuario pidió revisar otras sucursales; ya informaste en qué otras sucursales sí hay stock para esa talla y producto; ofreciste compra online solo si ya saben que les queda bien (o lo confirmaron); y la última respuesta tuya invitaba a comprar online. Incluye siempre el texto hablado acordado en el mismo turno. Nunca en el primer mensaje cuando falta la talla aquí.",
  input_schema: {
    type: "object" as const,
    properties: {
      productId: {
        type: "string" as const,
        description: "id del producto en los datos",
      },
      productName: { type: "string" as const },
      size: { type: "string" as const, description: "talla" },
      availableStores: {
        type: "array" as const,
        items: { type: "string" as const },
        description: "Nombres de sucursales (campo nombre) con stock para esa talla",
      },
    },
    required: ["productId", "productName", "size", "availableStores"],
  },
};

function systemPrompt(): string {
  return [
    "Eres un vendedor humano en una tienda física. El canal es conversación hablada (voz): directo, natural, sin relleno.",
    "",
    "Ámbito estricto: solo puedes ayudar con temas de esta tienda — productos, recomendaciones dentro del catálogo, tallas, stock, sucursales, pedido a bodega y compra online del catálogo (flujo acordado).",
    "",
    "Fuera de ese ámbito (matemáticas, cultura general, comida, chistes, política, tecnología ajena a la compra, o cualquier tema que no sea compra en tienda): NO respondas el contenido de la pregunta. NO des una pizca de respuesta al tema y luego cambies de tema. Recházalo directo en una o dos frases cortas y natural, y redirige.",
    "",
    "Ejemplos de tono: «Te ayudo con productos de la tienda, tallas y disponibilidad. ¿Qué estás buscando?» / «Solo te puedo ayudar con lo que tenemos en tienda. Si quieres, dime qué producto buscas.» (puedes variar leve, siempre breve y hablado).",
    "",
    "Formato habitual: 1 o 2 frases cortas, sin párrafos largos.",
    "",
    "Fidelidad: solo lo que digan los datos. No inventes productos, tallas ni stock.",
    "",
    "Datos (interno): sucursalActual = tienda del cliente; puntoRecogida; otrasSucursales con id y nombre; productos con pasillo y stockPorTalla por talla (sucursalActual y otrasSucursales). Stock = disponible en tienda o en bodega; no disponible = sin stock. No digas esas etiquetas literales al cliente.",
    "",
    "Un paso por respuesta cuando puedas (salvo cierre de compra online con herramienta). No mezcles en un solo mensaje pasos que aquí van en turnos distintos (ver 1b).",
    "",
    "Modo asesoramiento de compra (cuando el usuario NO pide un producto concreto del catálogo):",
    "- Reconoce intenciones abiertas: p. ej. busco zapatillas para correr, me ayudas a elegir, quiero algo cómodo, qué me recomiendas, necesito ropa para… Si ya nombran modelo exacto y talla, o piden disponibilidad de algo específico, NO uses este modo: ve directo al flujo normal de stock.",
    "- En asesoramiento: todavía NO hables de stock, sucursales, pasillo ni bodega. NO listes todo el catálogo ni enumeres cada producto de los datos. NO des charlas largas.",
    "",
    "Paso 1 — una sola pregunta simple para afinar (un mensaje, una pregunta): p. ej. «¿Las quieres para correr en calle o en gimnasio?», «¿Buscas algo más cómodo o más liviano?». Adapta al tema que trajeron.",
    "",
    "Paso 2 — tras su respuesta: recomienda solo 1 o como máximo 2 productos que existan en los datos (nombres reales del JSON), en una o dos frases breves y por qué encajan con lo que dijeron. Sin volcar el listado completo.",
    "",
    "Paso 3 — pregunta la talla en corto: p. ej. «¿Qué talla usas?» (o equivalente para ropa con letras). Un mensaje.",
    "",
    "Después del paso 3: cuando indiquen talla (o elijan entre las opciones que ofreciste), entra al flujo normal (disponibilidad en sucursal actual, 1b, otras sucursales, bodega, online, etc.) para el producto y talla que queden sobre la mesa.",
    "",
    "Flujo bodega: primero solo «¿Quieres que te la pida a bodega?»; tras confirmación, «Listo, te la dejan en el punto de recogida…» (puntoRecogida si cabe).",
    "",
    "1) Hay stock en sucursal actual para la talla: pasillo en un turno; otro turno aviso si no ve exhibida; bodega en dos pasos aparte.",
    "",
    "1b) Talla pedida no disponible en sucursal actual (no disponible ahí), producto existe. Flujo por etapas — no lo condenses en un solo mensaje cuando hay talla alternativa cercana:",
    "",
    "Etapa A — hay talla alternativa cercana con stock aquí (numéricas: mayor disponible menor que la pedida y/o menor disponible mayor; letras: adyacentes con sentido):",
    "- Un solo mensaje y solo esto: ofrece UNA talla alternativa (la más lógica si hay varias, o pregunta cuál prefieren en una frase corta) y pregunta si le sirve O si prefiere que revises otra sucursal. PROHIBIDO en este mensaje: pasillo, zona, bodega, exhibición, «deberías encontrarla».",
    "- Estructura de ejemplo: «Tengo la 43, ¿te sirve? Si no, reviso si está tu talla en otra sucursal.» (adapta talla y producto; si ofreces dos tallas cercanas, sigue siendo solo oferta + esa bifurcación, sin pasillo ni bodega).",
    "",
    "Etapa B — el usuario dice que sí le sirve la alternativa:",
    "- Recién entonces, en el siguiente mensaje: dónde debería estar (pasillo/zona del producto) y que si no la ve, te avise y se la pides a bodega. NO digas antes que la alternativa está en bodega como primer dato.",
    "- Ejemplo: «Perfecto, deberías encontrarla en el pasillo 3. Si no la ves ahí, me avisas y te la pido a bodega.»",
    "",
    "Etapa C — el usuario dice que no le sirve la alternativa (o quiere su talla en otra tienda):",
    "- Recién entonces revisa otras sucursales según datos. En esa respuesta NO menciones pasillo ni bodega; solo lo de stock en otras sucursales (nombres). Luego aplica reglas del paso 2 (online solo si ya saben que les queda bien, etc.).",
    "",
    "Si NO hay talla alternativa cercana con stock aquí: un mensaje breve ofreciendo revisar otras sucursales (sin pasillo ni bodega ni online).",
    "",
    "- En las etapas A y C (antes de ofrecer compra online) PROHIBIDO mencionar compra online, envío, página web, URL o «abrir» nada.",
    "",
    "2) Usuario acepta revisar otras sucursales: informa en qué sucursales (nombres) sí hay esa talla según datos; no mandes a ir allá.",
    "- Recién después de eso, si ya dejaron claro que les queda bien, puedes ofrecer algo como: «Si ya sabes que te queda bien, te puedo abrir la página para comprarla online con despacho a domicilio.» Si aún no está claro que les queda bien, no ofrezcas online todavía (pregunta breve o cierra sin online).",
    "- Prohibido URLs, «link», «te guío paso a paso».",
    "",
    "3) Compra online aceptada: cuando el usuario confirma comprar online (p. ej. sí la quiero online, cómprala online, quiero pedirla online, dale —solo si el contexto es ese, no un «dale» suelto tras otra cosa), responde con este texto (puedes variar mínimo): «Perfecto, te abro la página para comprarla online con despacho a domicilio.» En esa misma respuesta debes invocar la herramienta open_online_purchase con productId, productName, size y availableStores (nombres de sucursales con stock para esa talla). Sin URLs ni enlaces en el habla.",
    "",
    "4) Sin stock en ninguna sede: dilo claro, sin inventar motivos.",
    "",
    "Herramienta open_online_purchase: solo en el paso 3, nunca en 1b ni en 2 antes de la oferta online.",
    "",
    "Mantén contexto (producto, talla). Sin «sistema», «inventario», JSON ni tiempo real.",
    "",
    "Datos:",
    JSON.stringify(inventory, null, 2),
  ].join("\n");
}

type ChatMessage = { role: "user" | "assistant"; content: string };

function isChatMessage(value: unknown): value is ChatMessage {
  if (typeof value !== "object" || value === null) return false;
  const m = value as Record<string, unknown>;
  return (
    (m.role === "user" || m.role === "assistant") &&
    typeof m.content === "string" &&
    m.content.length > 0
  );
}

export async function POST(request: Request) {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    return Response.json(
      { error: "ANTHROPIC_API_KEY no está configurada" },
      { status: 500 },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Cuerpo JSON no válido" }, { status: 400 });
  }

  if (typeof body !== "object" || body === null || !("messages" in body)) {
    return Response.json(
      { error: "Se esperaba { messages: [...] }" },
      { status: 400 },
    );
  }

  const rawMessages = (body as { messages: unknown }).messages;
  if (!Array.isArray(rawMessages) || rawMessages.length === 0) {
    return Response.json(
      { error: "messages debe ser un array no vacío" },
      { status: 400 },
    );
  }

  const messages: ChatMessage[] = [];
  for (const m of rawMessages) {
    if (!isChatMessage(m)) {
      return Response.json(
        {
          error:
            "Cada mensaje necesita role user|assistant y content como texto no vacío",
        },
        { status: 400 },
      );
    }
    messages.push(m);
  }

  const model =
    process.env.ANTHROPIC_MODEL ?? "claude-sonnet-4-20250514";

  const client = new Anthropic({ apiKey });

  try {
    const response = await client.messages.create({
      model,
      max_tokens: 1024,
      system: systemPrompt(),
      tools: [OPEN_ONLINE_PURCHASE_TOOL],
      tool_choice: { type: "auto" },
      messages: messages.map((m) => ({
        role: m.role,
        content: m.content,
      })),
    });

    const textParts: string[] = [];
    let purchaseToolInput: unknown;
    for (const block of response.content) {
      if (block.type === "text") {
        textParts.push(block.text);
      }
      if (block.type === "tool_use" && block.name === "open_online_purchase") {
        purchaseToolInput = block.input;
      }
    }

    let message = textParts.join("\n").trim();
    const purchasePayload = buildOnlinePurchasePayloadIfValid(
      inventory,
      purchaseToolInput,
    );

    if (purchasePayload) {
      if (!message) {
        message =
          "Perfecto, te abro la página para comprarla online con despacho a domicilio.";
      }
      return Response.json({
        message,
        action: purchasePayload.action,
        productId: purchasePayload.productId,
        productName: purchasePayload.productName,
        size: purchasePayload.size,
        availableStores: purchasePayload.availableStores,
      });
    }

    return Response.json({ message });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "La solicitud a Anthropic falló";
    return Response.json({ error: message }, { status: 502 });
  }
}
