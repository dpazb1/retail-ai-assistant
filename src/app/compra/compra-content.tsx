"use client";

import { useSearchParams } from "next/navigation";
import { useMemo } from "react";

export function CompraContent() {
  const searchParams = useSearchParams();

  const { productName, size, stores } = useMemo(() => {
    const name = searchParams.get("productName") ?? "";
    const sz = searchParams.get("size") ?? "";
    let list: string[] = [];
    const raw = searchParams.get("stores");
    if (raw) {
      try {
        const parsed = JSON.parse(decodeURIComponent(raw)) as unknown;
        if (Array.isArray(parsed)) {
          list = parsed.filter((x): x is string => typeof x === "string");
        }
      } catch {
        list = [];
      }
    }
    return { productName: name, size: sz, stores: list };
  }, [searchParams]);

  return (
    <div className="min-h-dvh bg-zinc-50 px-4 py-8 text-zinc-900 dark:bg-zinc-950 dark:text-zinc-50">
      <div className="mx-auto max-w-md space-y-6">
        <h1 className="text-lg font-semibold tracking-tight">Compra online</h1>

        <div className="space-y-3 rounded-2xl border border-zinc-200/90 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900">
          <div>
            <p className="text-xs font-medium uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
              Producto
            </p>
            <p className="mt-1 text-[15px] font-medium">{productName || "—"}</p>
          </div>
          <div>
            <p className="text-xs font-medium uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
              Talla
            </p>
            <p className="mt-1 text-[15px]">{size || "—"}</p>
          </div>
          <div>
            <p className="text-xs font-medium uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
              Stock en sucursales
            </p>
            {stores.length > 0 ? (
              <ul className="mt-2 list-inside list-disc text-[15px] text-zinc-700 dark:text-zinc-300">
                {stores.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ul>
            ) : (
              <p className="mt-1 text-[15px] text-zinc-500">—</p>
            )}
          </div>
          <p className="border-t border-zinc-100 pt-3 text-[15px] text-zinc-600 dark:border-zinc-800 dark:text-zinc-400">
            Despacho a domicilio
          </p>
        </div>

        <button
          type="button"
          className="flex h-14 w-full items-center justify-center rounded-xl bg-zinc-900 text-base font-semibold text-white dark:bg-zinc-100 dark:text-zinc-900"
        >
          Comprar
        </button>
      </div>
    </div>
  );
}
