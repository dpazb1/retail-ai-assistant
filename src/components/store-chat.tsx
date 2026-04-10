"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

type ChatMessage = { role: "user" | "assistant"; content: string };

type ChatApiSuccess = {
  message: string;
  action?: "open_online_purchase";
  productId?: string;
  productName?: string;
  size?: string;
  availableStores?: string[];
};

export function StoreChat() {
  const router = useRouter();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, loading]);

  const send = useCallback(async () => {
    const trimmed = input.trim();
    if (!trimmed || loading) return;

    const userMessage: ChatMessage = { role: "user", content: trimmed };
    const nextMessages = [...messages, userMessage];
    setMessages(nextMessages);
    setInput("");
    setError(null);
    setLoading(true);

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: nextMessages }),
      });
      const data = (await res.json()) as ChatApiSuccess & { error?: string };
      if (!res.ok) {
        throw new Error(data.error ?? "La solicitud falló");
      }
      const assistantText = data.message ?? "";
      setMessages((prev) => [...prev, { role: "assistant", content: assistantText }]);

      if (
        data.action === "open_online_purchase" &&
        typeof data.productId === "string" &&
        typeof data.productName === "string" &&
        typeof data.size === "string" &&
        Array.isArray(data.availableStores)
      ) {
        const params = new URLSearchParams();
        params.set("productId", data.productId);
        params.set("productName", data.productName);
        params.set("size", data.size);
        params.set(
          "stores",
          encodeURIComponent(JSON.stringify(data.availableStores)),
        );
        router.push(`/compra?${params.toString()}`);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Algo salió mal");
    } finally {
      setLoading(false);
    }
  }, [input, loading, messages, router]);

  return (
    <div className="flex min-h-dvh flex-col bg-zinc-50 text-zinc-900 dark:bg-zinc-950 dark:text-zinc-50">
      <header className="shrink-0 border-b border-zinc-200/90 px-4 py-3 dark:border-zinc-800">
        <h1 className="text-sm font-semibold tracking-tight">Asistente de tienda</h1>
        <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
          Pregunta por productos, tallas o disponibilidad
        </p>
      </header>

      <div
        className="flex min-h-0 flex-1 flex-col"
        style={{ paddingBottom: "env(safe-area-inset-bottom, 0px)" }}
      >
        <ul
          className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-4"
          aria-live="polite"
        >
          {messages.length === 0 && !loading ? (
            <li className="text-center text-sm text-zinc-500 dark:text-zinc-400">
              Los mensajes aparecerán aquí.
            </li>
          ) : null}

          {messages.map((m, i) => (
            <li
              key={i}
              className={`flex ${m.role === "user" ? "justify-end" : "justify-start"}`}
            >
              <div
                className={
                  m.role === "user"
                    ? "max-w-[min(85%,20rem)] rounded-2xl rounded-br-md bg-zinc-900 px-4 py-2.5 text-[15px] leading-relaxed text-white dark:bg-zinc-100 dark:text-zinc-900"
                    : "max-w-[min(85%,24rem)] rounded-2xl rounded-bl-md border border-zinc-200/90 bg-white px-4 py-2.5 text-[15px] leading-relaxed text-zinc-800 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100"
                }
              >
                {m.content}
              </div>
            </li>
          ))}

          {loading ? (
            <li className="flex justify-start">
              <div className="rounded-2xl rounded-bl-md border border-zinc-200/90 bg-white px-4 py-3 dark:border-zinc-800 dark:bg-zinc-900">
                <span className="text-sm text-zinc-500 dark:text-zinc-400">
                  Pensando…
                </span>
              </div>
            </li>
          ) : null}

          <div ref={bottomRef} aria-hidden />
        </ul>

        <form
          className="shrink-0 border-t border-zinc-200/90 bg-zinc-50 px-3 py-3 dark:border-zinc-800 dark:bg-zinc-950"
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
        >
          {error ? (
            <p className="mb-2 text-xs text-red-600 dark:text-red-400">{error}</p>
          ) : null}
          <div className="flex gap-2">
            <input
              type="text"
              name="message"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              disabled={loading}
              placeholder="Escribe un mensaje"
              autoComplete="off"
              enterKeyHint="send"
              className="min-h-11 min-w-0 flex-1 rounded-xl border border-zinc-200 bg-white px-3.5 text-[15px] text-zinc-900 outline-none ring-zinc-900/10 placeholder:text-zinc-400 focus:border-zinc-300 focus:ring-2 disabled:opacity-60 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-50 dark:placeholder:text-zinc-500 dark:focus:border-zinc-600 dark:focus:ring-white/10"
            />
            <button
              type="submit"
              disabled={loading || !input.trim()}
              className="shrink-0 rounded-xl bg-zinc-900 px-4 text-sm font-medium text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40 dark:bg-zinc-100 dark:text-zinc-900"
            >
              Enviar
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
