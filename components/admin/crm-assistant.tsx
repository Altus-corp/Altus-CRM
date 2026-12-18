"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Bot, Mic, Send, Volume2, VolumeX, X } from "lucide-react";

type ConversationTurn =
  | { role: "user"; content: string }
  | { role: "assistant"; content: string }
  | { role: "assistant"; toolCalls: unknown[] }
  | { role: "tool"; toolCallId: string; toolName: string; result: unknown };

type PendingAction = { type: string; summary: string; [key: string]: unknown };

type SpeechRecognitionLike = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
};

const SUGGESTIONS = ["Which of my leads are overdue for follow-up?", "What's my pipeline by stage?", "How many calls have I made today?"];

export function CrmAssistant() {
  const [open, setOpen] = useState(false);
  const [history, setHistory] = useState<ConversationTurn[]>([]);
  const [input, setInput] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [listening, setListening] = useState(false);
  const [speechSupported, setSpeechSupported] = useState(false);
  const [speakReplies, setSpeakReplies] = useState(false);
  const [pendingAction, setPendingAction] = useState<PendingAction | null>(null);
  const [confirming, setConfirming] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);

  const displayTurns = history.filter((turn): turn is { role: "user"; content: string } | { role: "assistant"; content: string } => "content" in turn);

  // Browser speech APIs only exist client-side; detecting them must happen
  // post-mount so server and first client render match (no hydration
  // mismatch from conditionally rendering the mic/speaker buttons).
  useEffect(() => {
    const SpeechRecognitionCtor = (window as unknown as { SpeechRecognition?: new () => SpeechRecognitionLike; webkitSpeechRecognition?: new () => SpeechRecognitionLike }).SpeechRecognition
      ?? (window as unknown as { webkitSpeechRecognition?: new () => SpeechRecognitionLike }).webkitSpeechRecognition;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSpeechSupported(Boolean(SpeechRecognitionCtor) && typeof window.speechSynthesis !== "undefined");
  }, []);

  function speak(text: string) {
    if (!speakReplies || typeof window.speechSynthesis === "undefined") return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.rate = 1;
    window.speechSynthesis.speak(utterance);
  }

  async function send(message: string) {
    if (!message.trim() || pending) return;
    setPending(true);
    setError("");
    setPendingAction(null);
    const optimistic: ConversationTurn[] = [...history, { role: "user", content: message }];
    setHistory(optimistic);
    setInput("");
    try {
      const response = await fetch("/api/admin/assistant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message, history }),
      });
      const result = await response.json() as { ok?: boolean; reply?: string; history?: ConversationTurn[]; pendingAction?: PendingAction; error?: string };
      if (!response.ok || !result.ok) throw new Error(result.error || "The assistant could not answer that.");
      setHistory(result.history ?? optimistic);
      if (result.pendingAction) setPendingAction(result.pendingAction);
      if (result.reply) speak(result.reply);
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "The assistant could not answer that.");
    } finally {
      setPending(false);
      requestAnimationFrame(() => scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" }));
    }
  }

  async function confirmPendingAction() {
    if (!pendingAction || confirming) return;
    setConfirming(true);
    setError("");
    try {
      const response = await fetch("/api/admin/assistant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirmAction: pendingAction }),
      });
      const result = await response.json() as { ok?: boolean; reply?: string; error?: string };
      if (!response.ok || !result.ok) throw new Error(result.error || "That change could not be made.");
      setHistory((prev) => [...prev, { role: "assistant", content: result.reply ?? "Done." }]);
      if (result.reply) speak(result.reply);
    } catch (submitError) {
      const message = submitError instanceof Error ? submitError.message : "That change could not be made.";
      setHistory((prev) => [...prev, { role: "assistant", content: message }]);
    } finally {
      setConfirming(false);
      setPendingAction(null);
      requestAnimationFrame(() => scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" }));
    }
  }

  function cancelPendingAction() {
    setPendingAction(null);
    setHistory((prev) => [...prev, { role: "assistant", content: "Cancelled — nothing was changed." }]);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void send(input);
  }

  function toggleListening() {
    if (listening) {
      recognitionRef.current?.stop();
      return;
    }
    const SpeechRecognitionCtor = (window as unknown as { SpeechRecognition?: new () => SpeechRecognitionLike; webkitSpeechRecognition?: new () => SpeechRecognitionLike }).SpeechRecognition
      ?? (window as unknown as { webkitSpeechRecognition?: new () => SpeechRecognitionLike }).webkitSpeechRecognition;
    if (!SpeechRecognitionCtor) return;
    const recognition = new SpeechRecognitionCtor();
    recognition.lang = "en-IN";
    recognition.interimResults = false;
    recognition.continuous = false;
    recognition.onresult = (event) => {
      const transcript = event.results[0]?.[0]?.transcript ?? "";
      if (transcript) void send(transcript);
    };
    recognition.onerror = () => setListening(false);
    recognition.onend = () => setListening(false);
    recognitionRef.current = recognition;
    setListening(true);
    recognition.start();
  }

  return <>
    <button type="button" onClick={() => setOpen(true)} aria-label="Open CRM assistant" title="Ask the CRM" className="fixed bottom-5 right-5 z-[90] grid h-12 w-12 place-items-center rounded-full bg-[#d90000] text-white shadow-lg hover:bg-red-700">
      <Bot className="h-5 w-5" />
    </button>
    {open && <div className="fixed bottom-5 right-5 z-[95] flex h-[520px] w-[360px] max-w-[calc(100vw-2.5rem)] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
      <div className="flex items-center justify-between gap-2 border-b border-slate-100 bg-red-50 px-4 py-3">
        <div className="flex items-center gap-2"><Bot className="h-4 w-4 text-red-600" /><div><p className="text-sm font-extrabold text-slate-900">Ask the CRM</p><p className="text-[10px] font-semibold text-slate-500">Scoped to your own access — changes always ask to confirm</p></div></div>
        <div className="flex items-center gap-1">
          {speechSupported && <button type="button" onClick={() => setSpeakReplies((value) => !value)} aria-label={speakReplies ? "Mute spoken replies" : "Read replies aloud"} title={speakReplies ? "Mute spoken replies" : "Read replies aloud"} className={`grid h-7 w-7 place-items-center rounded-lg hover:bg-white ${speakReplies ? "text-red-600" : "text-slate-500"}`}>{speakReplies ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}</button>}
          <button type="button" onClick={() => setOpen(false)} aria-label="Close" className="grid h-7 w-7 place-items-center rounded-lg text-slate-500 hover:bg-white"><X className="h-4 w-4" /></button>
        </div>
      </div>
      <div ref={scrollRef} className="flex-1 space-y-3 overflow-y-auto p-4">
        {!displayTurns.length && <div className="space-y-2">
          <p className="text-xs text-slate-500">Ask about your leads, follow-ups, resolutions, or performance — type or tap the mic.</p>
          {SUGGESTIONS.map((suggestion) => <button key={suggestion} type="button" onClick={() => void send(suggestion)} className="block w-full rounded-lg border border-slate-200 px-3 py-2 text-left text-xs font-semibold text-slate-700 hover:bg-slate-50">{suggestion}</button>)}
        </div>}
        {displayTurns.map((turn, index) => <div key={index} className={`max-w-[85%] rounded-xl px-3 py-2 text-xs font-medium leading-relaxed ${turn.role === "user" ? "ml-auto bg-red-600 text-white" : "bg-slate-100 text-slate-800"}`}>{turn.content}</div>)}
        {pending && <div className="max-w-[85%] rounded-xl bg-slate-100 px-3 py-2 text-xs font-semibold text-slate-500">Thinking…</div>}
        {listening && <div className="max-w-[85%] rounded-xl bg-red-50 px-3 py-2 text-xs font-semibold text-red-600">Listening…</div>}
        {error && <p className="text-xs font-bold text-red-600">{error}</p>}
      </div>
      {pendingAction && <div className="flex items-center justify-between gap-2 border-t border-amber-200 bg-amber-50 px-4 py-2.5">
        <p className="text-[11px] font-semibold text-amber-900">Confirm this change before it saves.</p>
        <div className="flex shrink-0 gap-1.5">
          <button type="button" onClick={cancelPendingAction} disabled={confirming} className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50">Cancel</button>
          <button type="button" onClick={() => void confirmPendingAction()} disabled={confirming} className="rounded-lg bg-[#d90000] px-2.5 py-1 text-[11px] font-bold text-white hover:bg-red-700 disabled:opacity-50">{confirming ? "Saving…" : "Confirm"}</button>
        </div>
      </div>}
      <form onSubmit={submit} className="flex items-center gap-2 border-t border-slate-100 p-3">
        <input value={input} onChange={(event) => setInput(event.target.value)} disabled={pending || Boolean(pendingAction)} placeholder="Ask a question..." className="h-9 min-w-0 flex-1 rounded-lg border border-slate-200 px-3 text-sm text-slate-900 outline-none focus:border-red-400 disabled:bg-slate-50" />
        {speechSupported && <button type="button" onClick={toggleListening} disabled={pending || Boolean(pendingAction)} aria-label={listening ? "Stop listening" : "Ask by voice"} title={listening ? "Stop listening" : "Ask by voice"} className={`grid h-9 w-9 shrink-0 place-items-center rounded-lg border disabled:opacity-50 ${listening ? "animate-pulse border-red-300 bg-red-50 text-red-600" : "border-slate-200 text-slate-600 hover:bg-slate-50"}`}><Mic className="h-4 w-4" /></button>}
        <button type="submit" disabled={pending || Boolean(pendingAction) || !input.trim()} aria-label="Send" className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-[#d90000] text-white disabled:opacity-50"><Send className="h-4 w-4" /></button>
      </form>
    </div>}
  </>;
}
