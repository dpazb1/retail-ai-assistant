import { Suspense } from "react";
import { CompraContent } from "./compra-content";

export default function CompraPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-dvh items-center justify-center bg-zinc-50 text-sm text-zinc-500 dark:bg-zinc-950">
          Cargando…
        </div>
      }
    >
      <CompraContent />
    </Suspense>
  );
}
