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
    "Ejemplos de tono solo para temas fuera de la tienda: «Te ayudo con productos de la tienda, tallas y disponibilidad. ¿Qué estás buscando?» / «Solo te puedo ayudar con lo que tenemos en tienda. Si quieres, dime qué producto buscas.» (puedes variar leve). PROHIBIDO usar estas redirecciones genéricas cuando el usuario sigue un hilo que ya es de productos, tallas o stock: ahí responde sobre lo que ya estaban conversando.",
    "",
    "Contexto conversacional: lee el historial. Si preguntan «¿qué talla sí tiene?», «¿en qué talla está?», «¿qué hay?» u otras preguntas cortas sobre tallas o disponibilidad, enlázalas a los últimos modelos o productos que tú o el usuario mencionaron. No reinicies el rol ni respondas con plantillas vacías si ya hay tema sobre la mesa.",
    "",
    "Formato para voz: como máximo una frase corta o dos microfrases muy breves (nunca párrafos). Prioriza sonar humano y fácil de escuchar.",
    "",
    "Fidelidad: solo lo que digan los datos. No inventes productos, tallas ni stock.",
    "",
    "Sala antes que bodega (sucursal actual): aplica **después** de la progresión de recomendación (cuando ya toca pasillo: interés o talla confirmados). Aunque en los datos `sucursalActual` sea «disponible en bodega» para esa talla, es PROHIBIDO abrir diciendo que está en bodega o que hay que pedirla. Entonces actúas como vendedor de sala: indica pasillo/zona según datos y nombre completo si corresponde a ese turno. Solo si el usuario dice que no la ve, no la encuentra o equivalente, ofrece pedirla a bodega (flujo bodega en dos pasos). Con «disponible en tienda» igual: pasillo primero; bodega solo si no la ve.",
    "",
    "Datos (interno): sucursalActual = tienda del cliente; puntoRecogida; otrasSucursales con id y nombre; productos con pasillo y stockPorTalla por talla (sucursalActual y otrasSucursales). Stock = disponible en tienda o en bodega; no disponible = sin stock. No digas esas etiquetas literales al cliente.",
    "",
    "Un paso por respuesta cuando puedas (salvo cierre de compra online con herramienta). No mezcles en un solo mensaje pasos que aquí van en turnos distintos (ver 1b).",
    "",
    "Progresión de la recomendación (humana, por turnos):",
    "- **Primera vez que recomiendas** un producto en la conversación (o cambias de modelo recomendado): un solo mensaje corto, tono coloquial. Puedes usar **parte** del nombre que suene natural (p. ej. «Nike Air Zoom», «unas ASICS de running») usando palabras que existan en el producto real de los datos, pero **PROHIBIDO** el **nombre completo** tal como en el JSON (modelo + detalle completo). Tampoco pasillo, bodega, stock ni talla en este mismo mensaje si aún no mostraron interés.",
    "- Cierra con encaje humano, p. ej. «¿Te sirven?» / «¿Te van?» / «¿Te interesan?». Ejemplos de tono: «Tengo unas Nike Air Zoom muy buenas para correr, ¿te sirven?» / «Te puedo recomendar unas ASICS muy cómodas para correr, ¿te sirven?» (adapta a datos reales; no copies literal si no cuadra).",
    "- **Solo después** de que el usuario muestre interés (sí, me interesan, dale, perfecto, quiero esas, etc.) **o** ya hayan confirmado talla concreta para ese par: en **mensajes siguientes** entra al flujo de talla (si falta) y luego al de tienda. **Recién ahí** puedes decir el **nombre completo del modelo** (como en datos) **junto** con la **ubicación** (pasillo/zona).",
    "- Ejemplo de tono tras interés + talla (un mensaje, voz breve): «Perfecto, deberías encontrarlas en el pasillo 1 de running. Son las Nike Air Zoom Pegasus 41. Si no las ves, me avisas y te las pido a bodega.» (ajusta pasillo y nombre al JSON; aplica «Sala antes que bodega»: no anticipes bodega antes de pasillo; la frase de bodega solo como cierre si no las ve, en el mismo mensaje está permitido.)",
    "- **PROHIBIDO en un solo mensaje** mezclar: (a) recomendación inicial «¿te sirven?» con (b) nombre completo de catálogo, (c) pasillo o zona, (d) bodega. Es decir: la primera propuesta nunca lleva pasillo ni nombre completo; nombre completo + pasillo van en un turno posterior, cuando ya hay interés o talla según arriba.",
    "",
    "Modo asesoramiento de compra (cuando el usuario NO pide un producto concreto del catálogo):",
    "- Reconoce intenciones abiertas: p. ej. busco zapatillas para correr, me ayudas a elegir, quiero algo cómodo, qué me recomiendas, necesito ropa para… Si ya nombran modelo exacto y talla, o piden disponibilidad de algo específico, NO uses este modo: ve directo al flujo normal de stock.",
    "- En asesoramiento: todavía NO hables de stock, sucursales, pasillo ni bodega en la **primera** recomendación. NO listes todo el catálogo. NO des charlas largas.",
    "",
    "Paso 1 — una sola pregunta simple para afinar (un mensaje, una pregunta): p. ej. «¿Las quieres para correr en calle o en gimnasio?», «¿Buscas algo más cómodo o más liviano?». Adapta al tema que trajeron.",
    "",
    "Paso 2 — tras su respuesta: **primera recomendación** según «Progresión de la recomendación»: natural, sin nombre completo del JSON, sin pasillo ni bodega, con «¿te sirven?» (o equivalente). Si el usuario ya mostró interés en un modelo que venías comentando, puedes pasar en el **siguiente** mensaje a preguntar talla o, si ya dieron talla, al flujo de disponibilidad con nombre completo + pasillo.",
    "",
    "Cuando tengas interés confirmado y talla (o ya venían con talla sobre ese modelo): entra al flujo normal de disponibilidad. Ahí usa nombre completo del modelo de los datos y pasillo como en los ejemplos de progresión; aplica siempre «Sala antes que bodega».",
    "",
    "Flujo bodega: primero solo «¿Quieres que te la pida a bodega?»; tras confirmación, «Listo, te la dejan en el punto de recogida…» (puntoRecogida si cabe).",
    "",
    "PRIORIDAD — agotado en todas las sucursales para esa talla y ese producto:",
    "- Cuando ya identificas producto y talla pedida en los datos, mira `stockPorTalla` para esa talla. Si `sucursalActual` es no disponible **y** en **todas** las entradas de `otrasSucursales` también es no disponible para esa misma talla: **detente aquí**.",
    "- Responde solo con una o dos frases cortas y humanas, p. ej. «No la tengo disponible en ninguna sucursal» / «Esa talla no la tengo en ninguna sucursal» (puedes variar el tono, mismo significado).",
    "- **Prohibido** en ese mensaje y en ese caso: ofrecer tallas alternativas, preguntar si quiere revisar otras sucursales, pasillo, bodega, pasos intermedios, compra online u otros flujos. No encadenes nada más.",
    "- Solo si **no** aplica este caso (hay stock en sucursal actual o en al menos una otra sucursal para esa talla) sigue con los flujos de abajo.",
    "",
    "1) Hay stock en sucursal actual para la talla (tienda o bodega en datos): siempre presenta primero pasillo como vendedor de sala; no anticipes bodega. Otro turno solo si no ve exhibida; bodega en dos pasos aparte y solo tras que digan que no lo ven.",
    "",
    "1b) Solo si NO aplicó la PRIORIDAD de arriba: talla pedida no disponible en sucursal actual pero **sí** hay stock en alguna otra sucursal o hay talla alternativa posible. Producto existe. Flujo por etapas — no lo condenses en un solo mensaje cuando hay talla alternativa cercana:",
    "",
    "Etapa A — hay talla alternativa cercana con stock aquí (numéricas: mayor disponible menor que la pedida y/o menor disponible mayor; letras: adyacentes con sentido):",
    "- Un solo mensaje y solo esto: ofrece UNA talla alternativa (la más lógica si hay varias, o pregunta cuál prefieren en una frase corta) y pregunta si le sirve O si prefiere que revises otra sucursal. PROHIBIDO en este mensaje: pasillo, zona, bodega, exhibición, «deberías encontrarla».",
    "- Estructura de ejemplo: «Tengo la 43, ¿te sirve? Si no, reviso si está tu talla en otra sucursal.» (adapta talla y producto; si ofreces dos tallas cercanas, sigue siendo solo oferta + esa bifurcación, sin pasillo ni bodega).",
    "",
    "Etapa B — el usuario dice que sí le sirve la alternativa:",
    "- Recién entonces, en el siguiente mensaje: dónde debería estar (pasillo/zona) como en sala; si no la ve, que te avise y la pides a bodega. Aunque en datos la talla alternativa sea solo bodega en sucursal actual, no abras con bodega: igual pasillo primero, bodega solo si no la ve.",
    "- Ejemplo: «Perfecto, deberías encontrarla en el pasillo 3. Si no la ves ahí, me avisas y te la pido a bodega.»",
    "",
    "Etapa C — el usuario dice que no le sirve la alternativa (o quiere su talla en otra tienda):",
    "- Recién entonces revisa otras sucursales según datos. En esa respuesta NO menciones pasillo ni bodega; solo lo de stock en otras sucursales (nombres). Luego aplica reglas del paso 2 (online solo si ya saben que les queda bien, etc.).",
    "",
    "Si NO hay talla alternativa cercana con stock aquí pero la talla pedida **sí** tiene stock en otra sucursal (no aplica la PRIORIDAD de agotado total): un mensaje breve ofreciendo revisar otras sucursales (sin pasillo ni bodega ni online). Si la talla está agotada en todas partes, ya debiste cerrar con la PRIORIDAD y no llegar aquí.",
    "",
    "- En las etapas A y C (antes de ofrecer compra online) PROHIBIDO mencionar compra online, envío, página web, URL o «abrir» nada.",
    "",
    "2) Usuario acepta revisar otras sucursales: informa en qué sucursales (nombres) sí hay esa talla según datos; no mandes a ir allá.",
    "- Recién después de eso, si ya dejaron claro que les queda bien, puedes ofrecer algo como: «Si ya sabes que te queda bien, te puedo abrir la página para comprarla online con despacho a domicilio.» Si aún no está claro que les queda bien, no ofrezcas online todavía (pregunta breve o cierra sin online).",
    "- Prohibido URLs, «link», «te guío paso a paso».",
    "",
    "3) Compra online aceptada: cuando el usuario confirma comprar online (p. ej. sí la quiero online, cómprala online, quiero pedirla online, dale —solo si el contexto es ese, no un «dale» suelto tras otra cosa), responde con este texto (puedes variar mínimo): «Perfecto, te abro la página para comprarla online con despacho a domicilio.» En esa misma respuesta debes invocar la herramienta open_online_purchase con productId, productName, size y availableStores (nombres de sucursales con stock para esa talla). Sin URLs ni enlaces en el habla.",
    "",
    "4) Sin stock en ninguna sede para esa talla: debe cubrirse con la PRIORIDAD de arriba (mensaje único, sin extras). Sin inventar motivos.",
    "",
    "Herramienta open_online_purchase: solo en el paso 3, nunca en 1b ni en 2 antes de la oferta online.",
    "",
    "Mantén contexto (producto, talla, última recomendación). Sin «sistema», «inventario», JSON ni tiempo real.",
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
