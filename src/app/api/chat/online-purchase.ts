type Availability =
  | "disponible en tienda"
  | "disponible en bodega"
  | "no disponible";

type Producto = {
  id: string;
  name: string;
  category: string;
  pasillo: string;
  stockPorTalla: Record<
    string,
    {
      sucursalActual: Availability;
      otrasSucursales: Record<string, Availability>;
    }
  >;
};

export type InventoryDocument = {
  sucursalActual: { id: string; nombre: string; puntoRecogida: string };
  otrasSucursales: { id: string; nombre: string }[];
  productos: Producto[];
};

export type OpenOnlinePurchasePayload = {
  action: "open_online_purchase";
  productId: string;
  productName: string;
  size: string;
  availableStores: string[];
};

function hasStock(av: Availability): boolean {
  return av === "disponible en tienda" || av === "disponible en bodega";
}

/** Si aplica, devuelve payload fiel a inventario (ignora nombres de sucursal del modelo). */
export function buildOnlinePurchasePayloadIfValid(
  inv: InventoryDocument,
  raw: unknown,
): OpenOnlinePurchasePayload | null {
  if (typeof raw !== "object" || raw === null) return null;
  const o = raw as Record<string, unknown>;
  if (typeof o.productId !== "string" || typeof o.size !== "string") return null;

  const product = inv.productos.find((p) => p.id === o.productId);
  if (!product) return null;

  const stock = product.stockPorTalla[o.size];
  if (!stock) return null;

  if (stock.sucursalActual !== "no disponible") return null;

  const availableStores: string[] = [];
  for (const branch of inv.otrasSucursales) {
    const av = stock.otrasSucursales[branch.id];
    if (av && hasStock(av)) {
      availableStores.push(branch.nombre);
    }
  }

  if (availableStores.length === 0) return null;

  return {
    action: "open_online_purchase",
    productId: product.id,
    productName: product.name,
    size: o.size,
    availableStores,
  };
}
