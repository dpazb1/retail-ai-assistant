"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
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

const VOICE_ID = "JM2A9JbRp8XUJ7bdCXJc";

/** Raw PCM from ElevenLabs (pcm_24000): mono, 16-bit signed little-endian */
const TTS_PCM_SAMPLE_RATE = 24000;
const TTS_PCM_BYTES_PER_FRAME = 2;
/** ~50ms — start playback as soon as enough audio arrives */
const TTS_MIN_INITIAL_BYTES = 2400;
/** After playback starts, smaller pulls keep audio smooth */
const TTS_MIN_CONTINUE_BYTES = 2400;
/** Cap per scheduled buffer (~200ms @ 24kHz mono) */
const TTS_MAX_CHUNK_BYTES = 9600;

type VoiceState = "idle" | "listening" | "processing";

type OrbVisualState = "idle" | "listening" | "thinking" | "speaking";

type SpeechRecognitionCtor = new () => {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start: () => void;
  stop: () => void;
  onstart: (() => void) | null;
  onresult: ((ev: SpeechRecognitionResultEvent) => void) | null;
  onerror: ((ev: SpeechRecognitionError) => void) | null;
  onend: (() => void) | null;
};

type SpeechRecognitionResultEvent = {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: { 0: { transcript: string }; isFinal: boolean };
  };
};

type SpeechRecognitionError = { error: string };

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

function MicIcon({ className }: { className?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="currentColor"
      className={className}
      aria-hidden
    >
      <path d="M12 14a3 3 0 0 0 3-3V5a3 3 0 1 0-6 0v6a3 3 0 0 0 3 3Zm5.5-3a.75.75 0 0 1 1.5 0A6.5 6.5 0 0 1 13 17.479V19h2.25a.75.75 0 0 1 0 1.5h-6.5a.75.75 0 0 1 0-1.5H11v-1.521A6.5 6.5 0 0 1 5.5 11a.75.75 0 0 1 1.5 0 5 5 0 0 0 10 0Z" />
    </svg>
  );
}

function decodePcm16leToAudioBuffer(
  ctx: AudioContext,
  pcm: Uint8Array,
): AudioBuffer | null {
  if (pcm.length < TTS_PCM_BYTES_PER_FRAME || pcm.length % TTS_PCM_BYTES_PER_FRAME !== 0) {
    return null;
  }
  const frameCount = pcm.length >> 1;
  const buffer = ctx.createBuffer(1, frameCount, TTS_PCM_SAMPLE_RATE);
  const channel = buffer.getChannelData(0);
  const view = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  for (let i = 0; i < frameCount; i++) {
    channel[i] = view.getInt16(i * 2, true) / 32768;
  }
  return buffer;
}

function Spinner({ className }: { className?: string }) {
  return (
    <svg
      className={`animate-spin ${className ?? ""}`}
      xmlns="http://www.w3.org/2000/svg"
      fill="none"
      viewBox="0 0 24 24"
      aria-hidden
    >
      <circle
        className="opacity-25"
        cx="12"
        cy="12"
        r="10"
        stroke="currentColor"
        strokeWidth="4"
      />
      <path
        className="opacity-75"
        fill="currentColor"
        d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
      />
    </svg>
  );
}

function VoiceAvatar({
  state,
  mouthRef,
}: {
  state: OrbVisualState;
  mouthRef: RefObject<HTMLDivElement | null>;
}) {
  const coreClass =
    state === "idle"
      ? "from-zinc-300 via-zinc-200 to-zinc-400 dark:from-zinc-600 dark:via-zinc-700 dark:to-zinc-800 shadow-zinc-400/25 dark:shadow-black/40"
      : state === "listening"
        ? "from-cyan-400 via-sky-500 to-blue-600 dark:from-cyan-500 dark:via-sky-600 dark:to-blue-700 shadow-cyan-500/35"
        : state === "thinking"
          ? "from-violet-400 via-indigo-500 to-blue-600 dark:from-violet-500 dark:via-indigo-600 dark:to-blue-700 shadow-violet-500/35"
          : "from-rose-400 via-fuchsia-500 to-indigo-600 dark:from-rose-500 dark:via-fuchsia-600 dark:to-indigo-700 shadow-fuchsia-500/35";

  const headMotion =
    state === "idle"
      ? "orb-motion-idle [animation:orb-idle_4s_ease-in-out_infinite]"
      : state === "speaking"
        ? "orb-motion-speak [animation:orb-speak_2.2s_ease-in-out_infinite]"
        : state === "listening"
          ? "scale-105 [transition:transform_0.4s_ease-out]"
          : "scale-105 [transition:transform_0.35s_ease-out]";

  return (
    <div
      className="relative mx-auto flex aspect-square w-[min(72vw,280px)] max-w-[280px] items-center justify-center"
      aria-hidden
    >
      <div
        className={`absolute inset-[8%] rounded-full bg-gradient-to-br opacity-40 blur-3xl ${coreClass.replace(/shadow-\S+/g, "")}`}
      />
      {state === "listening" ? (
        <div
          className="orb-motion-listen pointer-events-none absolute inset-0 rounded-full border-2 border-cyan-400/50 dark:border-cyan-400/40 [animation:orb-listen_1.8s_ease-out_infinite]"
        />
      ) : null}
      {state === "thinking" ? (
        <div
          className="orb-motion-think-ring pointer-events-none absolute inset-[6%] rounded-full border-2 border-transparent border-t-violet-400/90 border-r-indigo-400/50 dark:border-t-violet-300 dark:border-r-indigo-400/40 [animation:orb-think_1.2s_linear_infinite]"
        />
      ) : null}
      <div
        className={`relative flex h-[62%] w-[62%] flex-col items-center justify-center gap-[10%] rounded-full bg-gradient-to-br pb-[14%] shadow-2xl ${coreClass} ${headMotion}`}
      >
        <div className="pointer-events-none absolute inset-0 rounded-full bg-gradient-to-tr from-white/35 via-transparent to-transparent dark:from-white/12" />
        <div className="relative z-[1] flex w-[55%] justify-between gap-3 pt-[18%]">
          <div className="h-2 w-2 rounded-full bg-zinc-900/55 shadow-inner dark:bg-zinc-950/70" />
          <div className="h-2 w-2 rounded-full bg-zinc-900/55 shadow-inner dark:bg-zinc-950/70" />
        </div>
        <div
          ref={mouthRef}
          className="relative z-[1] h-2.5 w-[38%] origin-bottom rounded-full bg-zinc-900/75 shadow-sm dark:bg-zinc-950/85"
          style={{ transform: "scaleY(0.12)" }}
        />
      </div>
    </div>
  );
}

export function StoreChat() {
  const router = useRouter();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [voiceState, setVoiceState] = useState<VoiceState>("idle");
  const [assistantSpeaking, setAssistantSpeaking] = useState(false);
  const [speechSupported, setSpeechSupported] = useState(false);
  const [composerOpen, setComposerOpen] = useState(false);
  const historyEndRef = useRef<HTMLDivElement>(null);
  const recognitionRef = useRef<InstanceType<SpeechRecognitionCtor> | null>(null);
  const transcriptBufferRef = useRef("");
  const ttsAbortRef = useRef<AbortController | null>(null);
  const ttsSourcesRef = useRef<AudioBufferSourceNode[]>([]);
  const ttsAudioContextRef = useRef<AudioContext | null>(null);
  const ttsAnalyserRef = useRef<AnalyserNode | null>(null);
  const ttsNextPlayTimeRef = useRef(0);
  const mouthRef = useRef<HTMLDivElement | null>(null);
  const assistantSpeakingRef = useRef(false);

  useEffect(() => {
    setSpeechSupported(getSpeechRecognitionCtor() !== null);
  }, []);

  const visualState: OrbVisualState = useMemo(() => {
    if (assistantSpeaking) return "speaking";
    if (loading || voiceState === "processing") return "thinking";
    if (voiceState === "listening") return "listening";
    return "idle";
  }, [assistantSpeaking, loading, voiceState]);

  const statusLabel = useMemo(() => {
    switch (visualState) {
      case "speaking":
        return "Hablando";
      case "thinking":
        return "Pensando";
      case "listening":
        return "Escuchando";
      default:
        return "Listo";
    }
  }, [visualState]);

  const subtitle = useMemo(() => {
    if (messages.length === 0) {
      return "Toca el micrófono y pregunta por productos, tallas o disponibilidad.";
    }
    const last = messages[messages.length - 1];
    return last.content.trim() || "…";
  }, [messages]);

  const subtitleHint = useMemo(() => {
    if (messages.length === 0) return null;
    const last = messages[messages.length - 1];
    return last.role === "user" ? "Tú" : "Asistente";
  }, [messages]);

  useEffect(() => {
    historyEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, loading, composerOpen]);

  assistantSpeakingRef.current = assistantSpeaking;

  useEffect(() => {
    const closeMouth = () => {
      const el = mouthRef.current;
      if (el) el.style.transform = "scaleY(0.12)";
    };

    if (!assistantSpeaking) {
      closeMouth();
      return;
    }

    let rafId = 0;
    let stopped = false;
    let ema = 0;
    let timeDomain: Uint8Array<ArrayBuffer> | null = null;

    const tick = () => {
      if (stopped) return;

      if (!assistantSpeakingRef.current) {
        closeMouth();
        return;
      }

      const analyser = ttsAnalyserRef.current;
      const mouthEl = mouthRef.current;
      if (!analyser || !mouthEl) {
        rafId = requestAnimationFrame(tick);
        return;
      }

      const n = analyser.fftSize;
      if (!timeDomain || timeDomain.length !== n) {
        timeDomain = new Uint8Array(new ArrayBuffer(n)) as Uint8Array<ArrayBuffer>;
      }
      analyser.getByteTimeDomainData(timeDomain);

      let sum = 0;
      for (let i = 0; i < timeDomain.length; i++) {
        const x = (timeDomain[i] - 128) / 128;
        sum += x * x;
      }
      const rms = Math.sqrt(sum / timeDomain.length);
      const targetOpen = Math.min(1, rms * 6.2);
      ema = ema * 0.52 + targetOpen * 0.48;
      const scaleY = 0.1 + ema * 0.9;
      mouthEl.style.transform = `scaleY(${scaleY})`;

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      stopped = true;
      cancelAnimationFrame(rafId);
      closeMouth();
      ema = 0;
    };
  }, [assistantSpeaking]);

  const stopAssistantTts = useCallback(() => {
    try {
      ttsAbortRef.current?.abort();
    } catch {
      /* ignore */
    }
    ttsAbortRef.current = null;

    for (const src of ttsSourcesRef.current) {
      try {
        src.stop(0);
      } catch {
        /* ignore */
      }
      try {
        src.disconnect();
      } catch {
        /* ignore */
      }
    }
    ttsSourcesRef.current = [];
    ttsNextPlayTimeRef.current = 0;
    setAssistantSpeaking(false);
  }, []);

  const playAssistantTts = useCallback(
    async (text: string) => {
      const key = process.env.NEXT_PUBLIC_ELEVENLABS_API_KEY;
      if (!key?.trim() || !text.trim()) return;

      stopAssistantTts();

      const abort = new AbortController();
      ttsAbortRef.current = abort;

      const streamUrl = new URL(
        `https://api.elevenlabs.io/v1/text-to-speech/${VOICE_ID}/stream`,
      );
      streamUrl.searchParams.set("output_format", "pcm_24000");
      streamUrl.searchParams.set("optimize_streaming_latency", "4");

      let ctx = ttsAudioContextRef.current;
      if (!ctx) {
        try {
          ctx = new AudioContext({ sampleRate: TTS_PCM_SAMPLE_RATE });
        } catch {
          ctx = new AudioContext();
        }
        ttsAudioContextRef.current = ctx;
      }

      if (!ttsAnalyserRef.current) {
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 512;
        analyser.smoothingTimeConstant = 0.35;
        ttsAnalyserRef.current = analyser;
        analyser.connect(ctx.destination);
      }

      const ttsAnalyser = ttsAnalyserRef.current;

      let scheduled = 0;
      let ended = 0;
      let streamComplete = false;

      const tryFinishSpeaking = () => {
        if (streamComplete && ended >= scheduled) {
          setAssistantSpeaking(false);
        }
      };

      const scheduleBuffer = (pcm: Uint8Array) => {
        const audioBuffer = decodePcm16leToAudioBuffer(ctx!, pcm);
        if (!audioBuffer || audioBuffer.length === 0) return;

        if (abort.signal.aborted) return;

        const source = ctx!.createBufferSource();
        source.buffer = audioBuffer;
        source.connect(ttsAnalyser!);
        ttsSourcesRef.current.push(source);
        scheduled++;

        const startAt = Math.max(
          ctx!.currentTime + 0.02,
          ttsNextPlayTimeRef.current > 0
            ? ttsNextPlayTimeRef.current
            : ctx!.currentTime + 0.02,
        );
        ttsNextPlayTimeRef.current = startAt + audioBuffer.duration;

        source.onended = () => {
          ended++;
          const idx = ttsSourcesRef.current.indexOf(source);
          if (idx >= 0) ttsSourcesRef.current.splice(idx, 1);
          try {
            source.disconnect();
          } catch {
            /* ignore */
          }
          tryFinishSpeaking();
        };

        try {
          source.start(startAt);
        } catch {
          scheduled--;
          const idx = ttsSourcesRef.current.indexOf(source);
          if (idx >= 0) ttsSourcesRef.current.splice(idx, 1);
          try {
            source.disconnect();
          } catch {
            /* ignore */
          }
          tryFinishSpeaking();
        }
      };

      const appendPending = (buf: Uint8Array, chunk: Uint8Array) => {
        const next = new Uint8Array(buf.length + chunk.length);
        next.set(buf, 0);
        next.set(chunk, buf.length);
        return next;
      };

      const drainPending = (
        pending: Uint8Array,
        minBytes: number,
        flushAll: boolean,
      ): { pending: Uint8Array; emitted: boolean } => {
        let p = pending;
        let emitted = false;
        while (p.length >= TTS_PCM_BYTES_PER_FRAME) {
          const aligned = p.length - (p.length % TTS_PCM_BYTES_PER_FRAME);
          if (aligned < TTS_PCM_BYTES_PER_FRAME) break;

          if (!flushAll && p.length < minBytes) break;

          let take = flushAll
            ? aligned
            : Math.min(aligned, TTS_MAX_CHUNK_BYTES);
          if (take < minBytes && !flushAll) break;
          take -= take % TTS_PCM_BYTES_PER_FRAME;
          if (take < TTS_PCM_BYTES_PER_FRAME) break;

          const slice = p.subarray(0, take);
          scheduleBuffer(new Uint8Array(slice));
          emitted = true;
          p = p.subarray(take);
          if (flushAll) continue;
          minBytes = TTS_MIN_CONTINUE_BYTES;
        }
        return { pending: p, emitted };
      };

      try {
        const res = await fetch(streamUrl.toString(), {
          method: "POST",
          signal: abort.signal,
          headers: {
            "xi-api-key": key,
            "Content-Type": "application/json",
            Accept: "audio/pcm",
          },
          body: JSON.stringify({
            text,
            model_id: "eleven_multilingual_v2",
          }),
        });

        if (!res.ok || !res.body) {
          setAssistantSpeaking(false);
          return;
        }

        try {
          await ctx.resume();
        } catch {
          /* ignore */
        }

        const reader = res.body.getReader();
        let pending = new Uint8Array(0);
        let playbackStarted = false;

        setAssistantSpeaking(true);

        while (true) {
          const { done, value } = await reader.read();
          if (abort.signal.aborted) break;

          if (value?.length) {
            pending = appendPending(pending, value);
          }

          const minNeed = playbackStarted
            ? TTS_MIN_CONTINUE_BYTES
            : TTS_MIN_INITIAL_BYTES;
          const drained = drainPending(pending, minNeed, false);
          pending = drained.pending.slice();
          if (drained.emitted) playbackStarted = true;

          if (done) break;
        }

        if (!abort.signal.aborted && pending.length >= TTS_PCM_BYTES_PER_FRAME) {
          pending = drainPending(
            pending,
            TTS_PCM_BYTES_PER_FRAME,
            true,
          ).pending.slice();
        }

        streamComplete = true;
        if (scheduled === 0) {
          setAssistantSpeaking(false);
        } else {
          tryFinishSpeaking();
        }
      } catch (e) {
        if (e instanceof DOMException && e.name === "AbortError") {
          return;
        }
        setAssistantSpeaking(false);
      }
    },
    [stopAssistantTts],
  );

  const send = useCallback(
    async (textOverride?: string) => {
      const trimmed = (textOverride !== undefined ? textOverride : input).trim();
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
        void playAssistantTts(assistantText);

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
    },
    [input, loading, messages, playAssistantTts, router],
  );

  const stopRecognition = useCallback(() => {
    try {
      recognitionRef.current?.stop();
    } catch {
      /* ignore */
    }
    recognitionRef.current = null;
  }, []);

  const handleMicClick = useCallback(() => {
    if (!speechSupported) return;
    if (loading || voiceState === "processing") return;

    if (assistantSpeaking) {
      stopAssistantTts();
    }

    if (voiceState === "listening") {
      stopRecognition();
      setVoiceState("idle");
      return;
    }

    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) return;

    setError(null);
    transcriptBufferRef.current = "";

    const rec: InstanceType<SpeechRecognitionCtor> = new Ctor();
    rec.lang = "es-ES";
    rec.continuous = false;
    rec.interimResults = false;

    rec.onstart = () => {
      setVoiceState("listening");
    };

    rec.onresult = (event: SpeechRecognitionResultEvent) => {
      let text = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        text += event.results[i][0].transcript;
      }
      transcriptBufferRef.current = text.trim();
    };

    rec.onerror = (event: SpeechRecognitionError) => {
      if (event.error === "aborted") return;
      setVoiceState("idle");
      recognitionRef.current = null;
      if (event.error === "not-allowed") {
        setError("Activa el permiso del micrófono para usar la voz.");
      } else if (event.error !== "no-speech") {
        setError("No se pudo transcribir. Puedes escribir abajo.");
      }
    };

    rec.onend = () => {
      recognitionRef.current = null;
      const text = transcriptBufferRef.current.trim();
      transcriptBufferRef.current = "";
      if (!text) {
        setVoiceState("idle");
        return;
      }
      setInput(text);
      setVoiceState("processing");
      void (async () => {
        try {
          await send(text);
        } finally {
          setVoiceState("idle");
        }
      })();
    };

    recognitionRef.current = rec;
    try {
      rec.start();
    } catch {
      setVoiceState("idle");
      setError("No se pudo iniciar el micrófono.");
    }
  }, [
    assistantSpeaking,
    loading,
    send,
    speechSupported,
    stopAssistantTts,
    stopRecognition,
    voiceState,
  ]);

  useEffect(() => {
    return () => {
      try {
        recognitionRef.current?.stop();
      } catch {
        /* ignore */
      }
      try {
        ttsAbortRef.current?.abort();
      } catch {
        /* ignore */
      }
      ttsAbortRef.current = null;
      for (const src of ttsSourcesRef.current) {
        try {
          src.stop(0);
        } catch {
          /* ignore */
        }
        try {
          src.disconnect();
        } catch {
          /* ignore */
        }
      }
      ttsSourcesRef.current = [];
      ttsNextPlayTimeRef.current = 0;
      try {
        ttsAnalyserRef.current?.disconnect();
      } catch {
        /* ignore */
      }
      ttsAnalyserRef.current = null;
      void ttsAudioContextRef.current?.close().catch(() => undefined);
      ttsAudioContextRef.current = null;
    };
  }, []);

  const micDisabled =
    !speechSupported || loading || voiceState === "processing";
  const micLabel =
    voiceState === "listening"
      ? "Detener escucha"
      : voiceState === "processing"
        ? "Procesando"
        : assistantSpeaking
          ? "Toca para hablar de nuevo"
          : speechSupported
            ? "Hablar"
            : "Micrófono no disponible";

  return (
    <div
      className="relative flex min-h-dvh flex-col overflow-hidden bg-zinc-50 font-sans text-zinc-900 dark:bg-zinc-950 dark:text-zinc-50"
      style={{ paddingBottom: "env(safe-area-inset-bottom, 0px)" }}
    >
      <div
        className="pointer-events-none fixed inset-0 -z-10 bg-[radial-gradient(ellipse_120%_80%_at_50%_-20%,rgba(120,119,198,0.18),transparent_50%),radial-gradient(ellipse_80%_50%_at_100%_50%,rgba(56,189,248,0.08),transparent_45%),radial-gradient(ellipse_60%_40%_at_0%_80%,rgba(244,114,182,0.06),transparent_40%)] dark:bg-[radial-gradient(ellipse_120%_80%_at_50%_-20%,rgba(99,102,241,0.22),transparent_50%),radial-gradient(ellipse_80%_50%_at_100%_50%,rgba(56,189,248,0.1),transparent_45%),radial-gradient(ellipse_60%_40%_at_0%_80%,rgba(244,114,182,0.08),transparent_40%)]"
        aria-hidden
      />

      <header className="shrink-0 px-5 pt-[max(1rem,env(safe-area-inset-top))] pb-2 text-center">
        <p className="text-[10px] font-semibold uppercase tracking-[0.28em] text-zinc-400 dark:text-zinc-500">
          Asistente de tienda
        </p>
      </header>

      <div
        className="flex min-h-0 flex-1 flex-col items-center px-5 pt-2 pb-4"
        role="main"
      >
        <div className="flex w-full max-w-md flex-1 flex-col items-center justify-center">
          <VoiceAvatar state={visualState} mouthRef={mouthRef} />

          <p
            className="mt-5 text-[11px] font-semibold uppercase tracking-[0.22em] text-zinc-500 dark:text-zinc-400"
            aria-live="polite"
          >
            {statusLabel}
          </p>

          <button
            type="button"
            onClick={handleMicClick}
            disabled={micDisabled}
            title={micLabel}
            aria-label={micLabel}
            className={`mt-8 flex h-[4.5rem] w-[4.5rem] shrink-0 items-center justify-center rounded-full text-white shadow-lg transition-[transform,box-shadow] active:scale-[0.97] disabled:pointer-events-none disabled:opacity-35 sm:h-[5rem] sm:w-[5rem] ${
              voiceState === "listening"
                ? "bg-gradient-to-br from-red-500 to-rose-600 shadow-red-500/30 ring-4 ring-red-400/25"
                : voiceState === "processing"
                  ? "bg-gradient-to-br from-zinc-500 to-zinc-700 shadow-zinc-500/20"
                  : "bg-gradient-to-br from-zinc-800 to-zinc-950 shadow-zinc-900/25 ring-1 ring-white/10 dark:from-zinc-600 dark:to-zinc-800"
            }`}
          >
            {voiceState === "processing" ? (
              <Spinner className="h-9 w-9 text-white" />
            ) : (
              <MicIcon className="h-10 w-10 sm:h-11 sm:w-11" />
            )}
          </button>

          <p className="mt-3 max-w-[16rem] text-center text-[10px] leading-snug text-zinc-400 dark:text-zinc-500">
            {voiceState === "listening"
              ? "Toca de nuevo para cancelar"
              : speechSupported
                ? "Mantén frases cortas, como en tienda"
                : "Este navegador no tiene dictado por voz"}
          </p>
        </div>

        <div
          className="mt-auto w-full max-w-md shrink-0 pt-4"
          aria-live="polite"
          aria-atomic="true"
        >
          {subtitleHint ? (
            <p className="mb-1 text-center text-[10px] font-medium uppercase tracking-wider text-zinc-400 dark:text-zinc-500">
              {subtitleHint}
            </p>
          ) : null}
          <p className="line-clamp-4 text-center text-[13px] leading-relaxed text-zinc-600 dark:text-zinc-400 sm:text-sm">
            {subtitle}
          </p>
        </div>
      </div>

      {error ? (
        <div className="fixed bottom-[calc(5.5rem+env(safe-area-inset-bottom))] left-1/2 z-20 w-[min(calc(100vw-2rem),24rem)] -translate-x-1/2 rounded-xl border border-red-200/80 bg-red-50/95 px-3 py-2 text-center text-xs text-red-800 shadow-lg backdrop-blur-sm dark:border-red-900/50 dark:bg-red-950/90 dark:text-red-200">
          {error}
        </div>
      ) : null}

      <footer className="shrink-0 border-t border-zinc-200/60 bg-zinc-50/80 px-4 py-3 backdrop-blur-md dark:border-zinc-800/80 dark:bg-zinc-950/80">
        <div className="mx-auto flex max-w-md flex-col gap-2">
          <button
            type="button"
            onClick={() => setComposerOpen((o) => !o)}
            className="w-full rounded-lg py-2 text-center text-[11px] font-medium text-zinc-500 transition-colors hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200"
          >
            {composerOpen ? "Ocultar teclado" : "Escribir mensaje"}
          </button>

          {composerOpen ? (
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void send();
              }}
            >
              <input
                type="text"
                name="message"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                disabled={loading || voiceState === "processing"}
                placeholder="Mensaje…"
                autoComplete="off"
                enterKeyHint="send"
                className="min-h-11 min-w-0 flex-1 rounded-xl border border-zinc-200/90 bg-white/90 px-3 text-sm text-zinc-900 outline-none placeholder:text-zinc-400 focus:border-zinc-300 focus:ring-2 focus:ring-zinc-900/5 disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-900/90 dark:text-zinc-50 dark:placeholder:text-zinc-500 dark:focus:border-zinc-600 dark:focus:ring-white/10"
              />
              <button
                type="submit"
                disabled={loading || !input.trim() || voiceState === "processing"}
                className="shrink-0 rounded-xl bg-zinc-900 px-4 text-sm font-medium text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-35 dark:bg-zinc-100 dark:text-zinc-900"
              >
                Enviar
              </button>
            </form>
          ) : null}

          <details className="group rounded-lg text-zinc-500 dark:text-zinc-400">
            <summary className="cursor-pointer list-none py-2 text-center text-[11px] font-medium marker:content-none [&::-webkit-details-marker]:hidden">
              <span className="border-b border-dotted border-zinc-400/60 pb-px group-open:border-transparent dark:border-zinc-500/60">
                Historial ({messages.length})
              </span>
            </summary>
            <ul className="max-h-[30vh] space-y-2 overflow-y-auto overscroll-contain py-2 text-left text-[11px] leading-snug text-zinc-500 dark:text-zinc-500">
              {messages.length === 0 ? (
                <li className="text-center text-zinc-400 dark:text-zinc-600">
                  Sin mensajes aún
                </li>
              ) : (
                messages.map((m, i) => (
                  <li
                    key={i}
                    className={`border-l-2 pl-2 ${
                      m.role === "user"
                        ? "border-zinc-300 dark:border-zinc-600"
                        : "border-zinc-200 dark:border-zinc-700"
                    }`}
                  >
                    <span className="font-medium text-zinc-400 dark:text-zinc-500">
                      {m.role === "user" ? "Tú · " : "Asistente · "}
                    </span>
                    {m.content}
                  </li>
                ))
              )}
              {loading ? (
                <li className="border-l-2 border-violet-300 pl-2 italic text-zinc-400 dark:border-violet-600 dark:text-zinc-500">
                  Asistente · …
                </li>
              ) : null}
              <div ref={historyEndRef} />
            </ul>
          </details>
        </div>
      </footer>
    </div>
  );
}
