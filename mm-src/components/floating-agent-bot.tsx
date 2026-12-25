"use client";
import { mmHref, mmPath } from "@mm/lib/base";
import { usePathname, useRouter, useSearchParams } from "@mm/lib/nav";
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { BotFace, type BotExpression } from "@mm/components/bot-face";

type PendingAction = {
  id: string;
  action: "sendEmailOrCampaign" | "publishOrScheduleSocialPost" | "sendWhatsAppMessage" | "appApi";
  title: string;
  summary: string;
  warnings: string[];
  payload: Record<string, unknown>;
};

type AgentResponse = {
  answer?: string;
  reply?: string;
  providerUsed: "groq" | "gemini" | "router";
  modelUsed: string;
  fallbackTriggered: boolean;
  actions?: string[];
  actionsTaken?: string[];
  pendingConfirmations: PendingAction[];
  navigate?: string | null;
  error?: string;
};

type ChatEntry = {
  id: string;
  role: "user" | "assistant";
  content: string;
  pageLabel?: string;
  providerUsed?: "groq" | "gemini" | "router";
  fallbackTriggered?: boolean;
  actionsTaken?: string[];
};

declare global {
  interface Window {
    SpeechRecognition?: new () => SpeechRecognitionLike;
    webkitSpeechRecognition?: new () => SpeechRecognitionLike;
  }
}

type SpeechRecognitionLike = {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal?: boolean }> }) => void) | null;
  onerror: ((ev: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
};

const CRM_PAGE_LABELS: Record<string, string> = {
  leads: "Leads", "focus-leads": "Focused Leads", team: "Team Leads", unassigned: "Unassigned Leads", uncategorized: "Uncategorized",
  "follow-ups": "Follow-ups", dnd: "Do Not Call", calls: "Call Log", activity: "Activity Report", "custom-leads": "My Customized Leads",
};
const CRM_SUGGESTIONS = ["Which of my leads are overdue for follow-up?", "What's my pipeline by stage?", "How many calls have I made today?"];

function describePage(pathname: string, tab: string | null): { label: string; suggestions: string[] } {
  // Altus CRM pages (/crm/<module>/<page> and the classic /dashboard pages).
  if (pathname === "/crm" || pathname.startsWith("/crm/")) {
    const [, , mod = "dashboards", page = ""] = pathname.split("/");
    const label = mod === "sales" ? (CRM_PAGE_LABELS[page] ?? (page.startsWith("product-") ? `Product ${page.slice(8)}` : "Sales"))
      : mod === "dashboards" ? "Dashboards" : mod.charAt(0).toUpperCase() + mod.slice(1).replace(/-/g, " ");
    return { label: `CRM · ${label}`, suggestions: CRM_SUGGESTIONS };
  }
  if (pathname === "/dashboard" || pathname.startsWith("/dashboard/")) return { label: "CRM", suggestions: CRM_SUGGESTIONS };
  if (pathname.startsWith("/contacts")) {
    return {
      label: "Contacts",
      suggestions: [
        "Find all contacts tagged Palghar",
        "Create a draft campaign for Palghar contacts using Productivity Shastra",
      ],
    };
  }
  if (pathname.startsWith("/campaigns")) {
    return {
      label: pathname === "/campaigns" ? "Campaigns" : "Campaign Detail",
      suggestions: [
        "List recent campaigns",
        "Create a draft campaign for Palghar contacts using Productivity Shastra",
      ],
    };
  }
  if (pathname.startsWith("/templates")) {
    return {
      label: "Templates",
      suggestions: [
        "List saved email templates",
        "Create a draft campaign using Productivity Shastra template",
      ],
    };
  }
  if (pathname.startsWith("/social")) {
    const sub = tab === "whatsapp" ? "Social · WhatsApp Groups" : tab === "calendar" ? "Social · Content Calendar" : "Social";
    return {
      label: sub,
      suggestions: [
        "What WhatsApp groups are due this week?",
        "Draft a LinkedIn post about Altus OS",
      ],
    };
  }
  if (pathname.startsWith("/sending") || pathname.startsWith("/accounts")) {
    return {
      label: pathname.startsWith("/accounts") ? "Sending Accounts" : "Sending Engine",
      suggestions: [
        "Show recent email logs",
        "Check bounces and DND list",
      ],
    };
  }
  if (pathname.startsWith("/do-not-send")) {
    return {
      label: "DND",
      suggestions: ["Show recent bounces and DND entries"],
    };
  }
  if (pathname.startsWith("/email-log") || pathname.startsWith("/activity")) {
    return {
      label: pathname.startsWith("/activity") ? "Live Activity" : "Email Log",
      suggestions: [
        "Who replied this week?",
        "Check who replied this week and draft a follow-up for each",
      ],
    };
  }
  return {
    label: "Overview",
    suggestions: [
      "Who replied this week?",
      "What WhatsApp groups are due this week?",
      "Schedule a calendar reminder tomorrow 11 AM to review replies",
    ],
  };
}

function stripForSpeech(text: string, max = 500): string {
  return text
    .replace(/https?:\/\/\S+/g, "")
    .replace(/[`*_#>\[\]]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

/** Splits a reply into short pieces, because some browsers stop reading a long text after about 15 seconds. */
function speechChunks(text: string): string[] {
  const out: string[] = [];
  for (const sentence of stripForSpeech(text, 1200).split(/(?<=[.!?])\s+/)) {
    let rest = sentence.trim();
    while (rest.length > 180) {
      const cut = rest.lastIndexOf(" ", 180);
      out.push(rest.slice(0, cut > 60 ? cut : 180));
      rest = rest.slice(cut > 60 ? cut + 1 : 180);
    }
    if (rest) out.push(rest);
  }
  return out;
}

function pickVoice(): SpeechSynthesisVoice | null {
  try {
    const voices = window.speechSynthesis.getVoices();
    return voices.find((v) => v.lang === "en-IN") ?? voices.find((v) => /^en[-_](GB|US)/.test(v.lang) && /natural|google|samantha|aria|jenny/i.test(v.name)) ?? voices.find((v) => v.lang.startsWith("en")) ?? null;
  } catch { return null; }
}

type VoicePhase = "off" | "listening" | "thinking" | "speaking" | "waiting";
type SendMode = "auto" | "press";

function speakText(text: string, enabled: boolean) {
  if (!enabled || typeof window === "undefined" || !("speechSynthesis" in window)) return;
  try {
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(stripForSpeech(text));
    u.rate = 1.03;
    window.speechSynthesis.speak(u);
  } catch { /* ignore */ }
}

/** POST to the agent. It uses the CRM sign-in, so there is no separate session to refresh. */
async function agentFetch(url: string, init: RequestInit): Promise<Response> {
  return fetch(url, { ...init, credentials: "same-origin" });
}

async function readJson<T>(r: Response): Promise<T & { error?: string }> {
  try { return (await r.json()) as T & { error?: string }; } catch { return { error: `The server answered ${r.status} without details.` } as T & { error?: string }; }
}

/** Shows an assistant reply word by word so it feels alive, then settles on the full text. */
function RevealText({ text, animate, onGrow }: { text: string; animate: boolean; onGrow?: () => void }) {
  const words = useMemo(() => text.split(/(\s+)/), [text]);
  const [count, setCount] = useState(animate ? 0 : words.length);
  useEffect(() => {
    if (!animate) { setCount(words.length); return; }
    setCount(0);
    const step = Math.max(2, Math.ceil(words.length / 90));
    const t = setInterval(() => {
      setCount((c) => {
        const n = Math.min(words.length, c + step);
        if (n >= words.length) clearInterval(t);
        return n;
      });
    }, 22);
    return () => clearInterval(t);
  }, [animate, words]);
  useEffect(() => { onGrow?.(); }, [count, onGrow]);
  const done = count >= words.length;
  return <>{words.slice(0, count).join("")}{!done && <span className="altus-caret" />}</>;
}

const THINKING_LINES = ["Thinking…", "Looking at your data…", "Putting it together…", "Almost there…"];

const ALTUS_CSS = `
@keyframes altusPanelIn { from { opacity: 0; transform: translateY(14px) scale(.96); } to { opacity: 1; transform: none; } }
@keyframes altusPanelOut { from { opacity: 1; transform: none; } to { opacity: 0; transform: translateY(10px) scale(.97); } }
@keyframes altusMsgIn { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: none; } }
@keyframes altusDot { 0%, 80%, 100% { transform: translateY(0); opacity: .35; } 40% { transform: translateY(-4px); opacity: 1; } }
@keyframes altusFloat { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-3px); } }
@keyframes altusRing { 0% { box-shadow: 0 0 0 0 rgba(110,231,249,.45); } 100% { box-shadow: 0 0 0 12px rgba(110,231,249,0); } }
@keyframes altusBlink { 50% { opacity: 0; } }
@media (max-width: 767px) { body:has(.crm2 .mnav) .altus-agent-dock.auto-pos { bottom: 140px !important; right: 14px !important; } }
.altus-orb-btn { touch-action: none; cursor: grab; }
.altus-orb-btn:active { cursor: grabbing; }
.altus-panel { transform-origin: bottom right; animation: altusPanelIn 200ms cubic-bezier(.2,.9,.3,1.2) both; }
.altus-panel.closing { animation: altusPanelOut 150ms ease-in both; }
.altus-msg { animation: altusMsgIn 180ms ease-out both; }
.altus-dots { display: inline-flex; gap: 4px; align-items: center; }
.altus-dots i { width: 6px; height: 6px; border-radius: 50%; background: #6EE7F9; display: block; animation: altusDot 1.1s infinite ease-in-out; }
.altus-dots i:nth-child(2) { animation-delay: .15s; }
.altus-dots i:nth-child(3) { animation-delay: .3s; }
.altus-orb-idle { animation: altusFloat 3.2s ease-in-out infinite; }
.altus-orb-busy { border-radius: 999px; animation: altusRing 1.2s ease-out infinite; }
.altus-caret { display: inline-block; width: 6px; height: 12px; margin-left: 2px; background: #6EE7F9; vertical-align: -1px; border-radius: 1px; animation: altusBlink .9s step-end infinite; }
.altus-chip { transition: background 120ms ease, transform 120ms ease; }
.altus-chip:hover { background: rgba(110,231,249,0.16) !important; transform: translateY(-1px); }
.altus-iconbtn { transition: background 120ms ease, transform 120ms ease; }
.altus-iconbtn:hover { background: rgba(255,255,255,0.16) !important; }
.altus-iconbtn:active { transform: scale(.92); }
.altus-live { width: 6px; height: 6px; border-radius: 50%; background: #34D399; display: inline-block; margin-right: 5px; vertical-align: 1px; }
.altus-live.busy { background: #6EE7F9; animation: altusBlink 1s step-end infinite; }
.altus-live.err { background: #F87171; }
@keyframes altusWave { 0%, 100% { transform: scaleY(.35); } 50% { transform: scaleY(1); } }
@keyframes altusSpeak { 0%, 100% { transform: scale(1); } 50% { transform: scale(1.08); } }
.altus-wave { display: inline-flex; gap: 3px; align-items: center; height: 18px; }
.altus-wave i { width: 3px; height: 18px; border-radius: 2px; background: #6EE7F9; display: block; transform-origin: 50% 50%; animation: altusWave .9s infinite ease-in-out; }
.altus-wave i:nth-child(2) { animation-delay: .12s; } .altus-wave i:nth-child(3) { animation-delay: .24s; } .altus-wave i:nth-child(4) { animation-delay: .36s; } .altus-wave i:nth-child(5) { animation-delay: .48s; }
.altus-wave.still i { animation: none; transform: scaleY(.3); opacity: .5; }
.altus-orb-speak { border-radius: 999px; animation: altusSpeak .7s ease-in-out infinite; }
.altus-seg { display: inline-flex; background: rgba(255,255,255,0.08); border-radius: 999px; padding: 2px; }
.altus-seg button { border: 0; background: transparent; color: #D1D5DB; font-size: 11px; padding: 4px 9px; border-radius: 999px; cursor: pointer; }
.altus-seg button.on { background: #0A84FF; color: #fff; }
@media (prefers-reduced-motion: reduce) {
  .altus-panel, .altus-panel.closing, .altus-msg, .altus-orb-idle, .altus-orb-busy, .altus-dots i, .altus-caret, .altus-live.busy, .altus-wave i, .altus-orb-speak { animation: none !important; }
}
`;

export function FloatingAgentBot() {
  const pathname = usePathname() || "/";
  const router = useRouter();
  const searchParams = useSearchParams();
  const tab = searchParams?.get("tab") ?? null;
  const search = searchParams?.toString() ? `?${searchParams.toString()}` : "";
  const pageInfo = useMemo(() => describePage(pathname, tab), [pathname, tab]);

  const [open, setOpen] = useState(false);
  const [closing, setClosing] = useState(false);
  const [revealId, setRevealId] = useState<string | null>(null);
  const [thinkIdx, setThinkIdx] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [sleepy, setSleepy] = useState(false);
  const [moodOverride, setMoodOverride] = useState<BotExpression | null>(null);

  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [history, setHistory] = useState<ChatEntry[]>([]);
  const [pending, setPending] = useState<PendingAction[]>([]);
  const [confirmBusy, setConfirmBusy] = useState<string | null>(null);
  const [voiceReplies, setVoiceReplies] = useState(false);
  const [listening, setListening] = useState(false);
  const [lastProvider, setLastProvider] = useState<{ provider: "groq" | "gemini" | "router"; fallback: boolean } | null>(null);
  // Voice mode: talk, hear the answer, and it listens again. "auto" sends after a short pause; "press" waits for Send.
  const [voicePhase, setVoicePhase] = useState<VoicePhase>("off");
  const [sendMode, setSendModeState] = useState<SendMode>("auto");
  const voiceOnRef = useRef(false);
  const phaseRef = useRef<VoicePhase>("off");
  const sendModeRef = useRef<SendMode>("auto");
  const voiceRecRef = useRef<SpeechRecognitionLike | null>(null);
  const heardRef = useRef("");
  const silenceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const finishRef = useRef<(() => void) | null>(null);
  const cancelRecorderRef = useRef<(() => void) | null>(null);
  const speakTokenRef = useRef(0);
  const useRecorderRef = useRef(false);
  const runPromptRef = useRef<((raw: string, fromVoice?: boolean) => Promise<{ text: string; pending: number } | null>) | null>(null);

  const recRef = useRef<SpeechRecognitionLike | null>(null);
  const mediaRef = useRef<MediaRecorder | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  // Drag the dock (face button + panel, they share this one fixed-position box) anywhere on screen; the chosen
  // spot is remembered per browser, same as the other "mm.agent.*" preferences below, so the bot stays put.
  const dockRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const dragStart = useRef<{ px: number; py: number; left: number; top: number } | null>(null);
  const draggedRef = useRef(false);
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem("mm.agent.pos") || "null");
      if (saved && typeof saved.x === "number" && typeof saved.y === "number") setPos(saved);
    } catch { /* ignore */ }
  }, []);
  const clampPos = useCallback((x: number, y: number) => {
    const el = dockRef.current;
    const w = el?.offsetWidth ?? 58, h = el?.offsetHeight ?? 58;
    return { x: Math.min(Math.max(x, 4), Math.max(4, window.innerWidth - w - 4)), y: Math.min(Math.max(y, 4), Math.max(4, window.innerHeight - h - 4)) };
  }, []);
  const onDragStart = useCallback((e: ReactPointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    const rect = dockRef.current?.getBoundingClientRect();
    if (!rect) return;
    dragStart.current = { px: e.clientX, py: e.clientY, left: rect.left, top: rect.top };
    draggedRef.current = false;
    e.currentTarget.setPointerCapture(e.pointerId);
  }, []);
  const onDragMove = useCallback((e: ReactPointerEvent<HTMLButtonElement>) => {
    const start = dragStart.current;
    if (!start) return;
    const dx = e.clientX - start.px, dy = e.clientY - start.py;
    if (!draggedRef.current && Math.hypot(dx, dy) < 4) return;
    draggedRef.current = true;
    setPos(clampPos(start.left + dx, start.top + dy));
  }, [clampPos]);
  const onDragEnd = useCallback(() => {
    if (draggedRef.current) {
      const rect = dockRef.current?.getBoundingClientRect();
      if (rect) {
        const next = clampPos(rect.left, rect.top);
        setPos(next);
        try { localStorage.setItem("mm.agent.pos", JSON.stringify(next)); } catch { /* ignore */ }
      }
    }
    dragStart.current = null;
  }, [clampPos]);
  // Keep it on-screen if the window is resized or rotated after it was dragged somewhere.
  useEffect(() => {
    if (!pos) return;
    const onResize = () => setPos((p) => (p ? clampPos(p.x, p.y) : p));
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [pos, clampPos]);

  const scrollToEnd = useCallback(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, []);
  useEffect(() => { scrollToEnd(); }, [history, pending, busy, open, expanded, err, scrollToEnd]);

  // Bring the chat back after the agent reloaded the page to open a section.
  useEffect(() => {
    try {
      const saved = sessionStorage.getItem("mm.agent.resume");
      if (!saved) return;
      sessionStorage.removeItem("mm.agent.resume");
      const rows = JSON.parse(saved) as ChatEntry[];
      if (Array.isArray(rows) && rows.length) { setHistory(rows.filter((r) => r && (r.role === "user" || r.role === "assistant") && typeof r.content === "string")); setOpen(true); }
    } catch { /* ignore */ }
  }, []);

  // Rotate the "thinking" line so a long answer still feels like progress.
  useEffect(() => {
    if (!busy) { setThinkIdx(0); return; }
    const t = setInterval(() => setThinkIdx((i) => Math.min(i + 1, THINKING_LINES.length - 1)), 2600);
    return () => clearInterval(t);
  }, [busy]);

  const closePanel = useCallback(() => {
    setClosing(true);
    setRevealId(null);
    setTimeout(() => { setOpen(false); setClosing(false); }, 150);
  }, []);

  // Go to sleep when minimized and untouched for 15s
  useEffect(() => {
    if (open || hovered || listening || busy || pending.length > 0 || voicePhase !== "off") {
      setSleepy(false);
      return;
    }
    const t = setTimeout(() => setSleepy(true), 15000);
    return () => clearTimeout(t);
  }, [open, hovered, listening, busy, pending.length, voicePhase]);

  const flashMood = useCallback((m: BotExpression, ms = 3200) => {
    setMoodOverride(m);
    setTimeout(() => {
      setMoodOverride((cur) => (cur === m ? null : cur));
    }, ms);
  }, []);

  const expression: BotExpression = useMemo(() => {
    if (listening || voicePhase === "listening") return "listening";
    if (voicePhase === "speaking") return "playful";
    if (confirmBusy) return "working";
    if (busy) return "thinking";
    if (err) return "confused";
    if (pending.length > 0) return "surprised";
    if (moodOverride) return moodOverride;
    if (hovered && !open) return "playful";
    if (sleepy && !open) return "sleep";
    return "idle";
  }, [listening, voicePhase, confirmBusy, busy, err, pending.length, moodOverride, hovered, open, sleepy]);

  const statusText = useMemo(() => {
    if (listening || voicePhase === "listening") return "Listening…";
    if (voicePhase === "speaking") return "Speaking… tap my face to interrupt";
    if (confirmBusy) return "Executing action…";
    if (busy) return THINKING_LINES[thinkIdx];
    if (pending.length > 0) return "Waiting for your approval…";
    if (err) return "Couldn't finish that one";
    return `Online · ${pageInfo.label}`;
  }, [listening, voicePhase, confirmBusy, busy, thinkIdx, pending.length, err, pageInfo.label]);

  const afterAllowRef = useRef<((say: string) => void) | null>(null);

  const approvePending = useCallback(async (item: PendingAction) => {
    setConfirmBusy(item.id);
    setErr(null);
    try {
      const r = await agentFetch("/api/altus-agent", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ confirmAction: { action: item.action, payload: item.payload } }),
      });
      const data = await readJson<{ receipt?: { message?: string; ok?: boolean } }>(r);
      if (!r.ok) throw new Error(data?.error || `HTTP ${r.status}`);
      const failed = data?.receipt?.ok === false;
      const receiptMsg = String(data?.receipt?.message || (failed ? "That action did not go through." : "Action executed."));
      setPending((prev) => prev.filter((p) => p.id !== item.id));
      setHistory((prev) => [...prev, { id: `rcpt-${Date.now()}`, role: "assistant", content: receiptMsg, actionsTaken: [receiptMsg] }]);
      flashMood(failed ? "confused" : "success");
      if (voiceOnRef.current) afterAllowRef.current?.(receiptMsg); else speakText(receiptMsg, voiceReplies);
    } catch (e) {
      setErr((e as Error).message);
      flashMood("confused");
    } finally {
      setConfirmBusy(null);
    }
  }, [flashMood, voiceReplies]);

  const cancelPending = useCallback((id: string) => {
    setPending((prev) => prev.filter((p) => p.id !== id));
    setHistory((prev) => [...prev, { id: `cancel-${Date.now()}`, role: "assistant", content: "Action denied. Nothing was sent." }]);
    flashMood("idle", 1500);
    if (voiceOnRef.current) afterAllowRef.current?.("Okay, nothing was sent.");
  }, [flashMood]);

  const runPrompt = useCallback(async (raw: string, fromVoice = false): Promise<{ text: string; pending: number } | null> => {
    const t = raw.trim();
    if (t.length < 2 || busy) return null;

    // A spoken "yes" never approves a card: voice can mishear, so Allow is always a tap.
    if (pending.length > 0 && !fromVoice) {
      if (/^(confirm|approve|allow|yes|go ahead|execute)$/i.test(t)) {
        setQ("");
        await approvePending(pending[0]);
        return null;
      }
      if (/^(cancel|deny|abort|stop|no)$/i.test(t)) {
        setQ("");
        cancelPending(pending[0].id);
        return null;
      }
    }

    setBusy(true);
    setErr(null);
    setShowSuggestions(false);
    setQ("");
    const userEntry: ChatEntry = { id: `u-${Date.now()}`, role: "user", content: t, pageLabel: pageInfo.label };
    const nextHistory = [...history, userEntry];
    setHistory(nextHistory);

    try {
      const r = await agentFetch("/api/altus-agent", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          messages: nextHistory.slice(-10).map((m) => ({ role: m.role, content: m.content })),
          pageContext: { pathname, search, pageLabel: pageInfo.label },
        }),
      });
      const data = await readJson<AgentResponse>(r);
      if (!r.ok || data.error) throw new Error(data.error || `HTTP ${r.status}`);
      setLastProvider({ provider: data.providerUsed, fallback: data.fallbackTriggered });
      if (data.pendingConfirmations?.length) setPending(data.pendingConfirmations);
      const replyText = data.answer ?? data.reply ?? "Done.";
      const actionsList = data.actions ?? data.actionsTaken ?? [];
      const replyId = `a-${Date.now()}`;
      setRevealId(replyId);
      setHistory((prev) => [
        ...prev,
        {
          id: replyId,
          role: "assistant",
          content: replyText,
          providerUsed: data.providerUsed,
          fallbackTriggered: data.fallbackTriggered,
          actionsTaken: actionsList,
        },
      ]);
      flashMood(data.pendingConfirmations?.length ? "surprised" : "success");
      if (!fromVoice) speakText(replyText, voiceReplies);
      // The agent can take the user to a page (only paths inside this app).
      const to = typeof data.navigate === "string" ? data.navigate : "";
      if (to.startsWith("/") && !to.startsWith("//") && !to.includes("\\")) {
        const target = new URL(to, window.location.origin);
        if (target.origin === window.location.origin) {
          const here = mmPath(window.location.pathname) + window.location.search;
          if (target.pathname + target.search !== here) {
            // Pages read their section from the address when they load, so a change on the same page reloads it.
            if (target.pathname === mmPath(window.location.pathname) && target.pathname !== "/social") {
              try { sessionStorage.setItem("mm.agent.resume", JSON.stringify([...nextHistory, { id: replyId, role: "assistant", content: replyText, actionsTaken: actionsList }].slice(-20))); } catch { /* ignore */ }
              window.location.assign(mmHref(target.pathname + target.search));
            }
            else router.push(target.pathname + target.search);
          }
        }
      }
      return { text: replyText, pending: data.pendingConfirmations?.length ?? 0 };
    } catch (e) {
      setErr((e as Error).message);
      flashMood("confused");
      return { text: "Sorry, that one didn't work. " + String((e as Error).message || "").slice(0, 120), pending: 0 };
    } finally {
      setBusy(false);
    }
  }, [approvePending, busy, cancelPending, flashMood, history, pageInfo.label, pathname, pending, router, search, voiceReplies]);

  useEffect(() => {
    const handler = (ev: Event) => {
      const detail = (ev as CustomEvent<{ prompt?: string }>).detail;
      setOpen(true);
      flashMood("playful", 1400);
      if (detail?.prompt) {
        setQ(detail.prompt);
        void runPrompt(detail.prompt);
      }
    };
    window.addEventListener("mm:open-agent", handler);
    return () => window.removeEventListener("mm:open-agent", handler);
  }, [flashMood, runPrompt]);

  const toggleMic = async () => {
    if (listening) {
      recRef.current?.stop();
      if (mediaRef.current && mediaRef.current.state !== "inactive") mediaRef.current.stop();
      setListening(false);
      return;
    }
    setErr(null);
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (SR) {
      const rec = new SR();
      rec.continuous = false;
      rec.interimResults = true;
      rec.lang = "en-IN";
      let finalTranscript = "";
      rec.onresult = (ev) => {
        let txt = "";
        for (let i = 0; i < ev.results.length; i++) txt += ev.results[i][0]?.transcript ?? "";
        finalTranscript = txt.trim();
        setQ(finalTranscript);
      };
      rec.onerror = (ev) => {
        setErr(ev.error === "not-allowed" ? "Microphone permission denied." : `Voice error: ${ev.error ?? "unknown"}`);
        setListening(false);
      };
      rec.onend = () => {
        setListening(false);
        if (finalTranscript.length >= 2) void runPrompt(finalTranscript);
      };
      recRef.current = rec;
      setListening(true);
      rec.start();
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const chunks: BlobPart[] = [];
      const mr = new MediaRecorder(stream);
      mr.ondataavailable = (ev) => { if (ev.data.size) chunks.push(ev.data); };
      mr.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        setListening(false);
        const blob = new Blob(chunks, { type: "audio/webm" });
        const fd = new FormData();
        fd.append("audio", blob, "voice.webm");
        const tr = await agentFetch("/api/altus-agent/transcribe", { method: "POST", body: fd });
        const data = await readJson<{ text?: string }>(tr);
        if (data.text) { setQ(data.text); void runPrompt(data.text); }
        else if (data.error) setErr(data.error);
      };
      mediaRef.current = mr;
      setListening(true);
      mr.start();
    } catch {
      setErr("Microphone unavailable in this browser.");
    }
  };


  useEffect(() => { runPromptRef.current = runPrompt; }, [runPrompt]);

  const setPhase = useCallback((ph: VoicePhase) => { phaseRef.current = ph; setVoicePhase(ph); }, []);

  useEffect(() => {
    try { const saved = localStorage.getItem("mm.agent.voiceSend"); if (saved === "auto" || saved === "press") { sendModeRef.current = saved; setSendModeState(saved); } } catch { /* ignore */ }
  }, []);
  const setSendMode = useCallback((m: SendMode) => {
    sendModeRef.current = m; setSendModeState(m);
    try { localStorage.setItem("mm.agent.voiceSend", m); } catch { /* ignore */ }
    if (m === "auto" && phaseRef.current === "listening" && heardRef.current.trim().length >= 2) {
      if (silenceRef.current) clearTimeout(silenceRef.current);
      silenceRef.current = setTimeout(() => finishRef.current?.(), 1300);
    }
  }, []);

  /** Stops the microphone without ending voice mode. */
  const stopMic = useCallback(() => {
    if (silenceRef.current) { clearTimeout(silenceRef.current); silenceRef.current = null; }
    const rec = voiceRecRef.current; voiceRecRef.current = null;
    try { rec?.stop(); } catch { /* ignore */ }
    cancelRecorderRef.current?.(); cancelRecorderRef.current = null;
    finishRef.current = null;
  }, []);

  const startListeningRef = useRef<(() => void) | null>(null);

  /** Reads the reply aloud, then calls done (unless it was interrupted). */
  const speakThen = useCallback((text: string, done: () => void) => {
    const token = ++speakTokenRef.current;
    if (typeof window === "undefined" || !("speechSynthesis" in window)) { done(); return; }
    const parts = speechChunks(text);
    if (!parts.length) { done(); return; }
    const synth = window.speechSynthesis;
    synth.cancel();
    setPhase("speaking");
    let finished = false;
    const finish = () => { if (finished || token !== speakTokenRef.current) return; finished = true; clearTimeout(safety); done(); };
    // Some browsers never fire "end"; this makes sure the conversation carries on.
    const safety = setTimeout(finish, parts.join(" ").length * 95 + 5000);
    const voice = pickVoice();
    parts.forEach((part, i) => {
      const u = new SpeechSynthesisUtterance(part);
      if (voice) u.voice = voice;
      u.lang = voice?.lang ?? "en-IN";
      u.rate = 1.03;
      if (i === parts.length - 1) { u.onend = finish; u.onerror = finish; }
      synth.speak(u);
    });
  }, [setPhase]);

  /** One voice turn: send what was heard, read the answer, listen again. */
  const submitVoice = useCallback(async (text: string) => {
    if (!voiceOnRef.current) return;
    if (text.trim().length < 2) { startListeningRef.current?.(); return; }
    setPhase("thinking");
    const out = await runPromptRef.current?.(text, true);
    if (!voiceOnRef.current) return;
    if (!out) { startListeningRef.current?.(); return; }
    const say = out.pending ? `${out.text} Tap Allow or Deny on the card when you're ready.` : out.text;
    speakThen(say, () => {
      if (!voiceOnRef.current) return;
      if (out.pending) setPhase("waiting");
      else startListeningRef.current?.();
    });
  }, [setPhase, speakThen]);

  // After an Allow or Deny press in voice mode, say the result and listen again.
  useEffect(() => {
    afterAllowRef.current = (say: string) => {
      if (!voiceOnRef.current) return;
      speakThen(say, () => { if (voiceOnRef.current) startListeningRef.current?.(); });
    };
  }, [speakThen]);

  /** Recording fallback for browsers without speech recognition: Groq Whisper turns the audio into text. */
  const startRecorder = useCallback(async () => {
    let stream: MediaStream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
    catch { setErr("Microphone unavailable in this browser."); voiceOnRef.current = false; setPhase("off"); return; }
    if (!voiceOnRef.current || phaseRef.current !== "listening") { stream.getTracks().forEach((tr) => tr.stop()); return; }
    const chunks: BlobPart[] = [];
    const mr = new MediaRecorder(stream);
    let ctx: AudioContext | null = null;
    let tick: ReturnType<typeof setInterval> | null = null;
    let heard = false;
    let cancelled = false;
    const stopAll = () => { if (tick) clearInterval(tick); if (mr.state !== "inactive") mr.stop(); };
    try {
      ctx = new AudioContext();
      const an = ctx.createAnalyser(); an.fftSize = 1024;
      ctx.createMediaStreamSource(stream).connect(an);
      const buf = new Uint8Array(an.fftSize);
      const started = Date.now(); let quietSince = 0;
      tick = setInterval(() => {
        an.getByteTimeDomainData(buf);
        let sum = 0; for (const v of buf) { const x = (v - 128) / 128; sum += x * x; }
        const rms = Math.sqrt(sum / buf.length);
        if (rms > 0.035) { heard = true; quietSince = 0; } else if (heard && !quietSince) quietSince = Date.now();
        if (sendModeRef.current === "auto" && heard && quietSince && Date.now() - quietSince > 1300) stopAll();
        if (Date.now() - started > 45000) stopAll();
      }, 100);
    } catch { heard = true; /* no level meter: Send or the 45 s cap ends the turn */ }
    mr.ondataavailable = (ev) => { if (ev.data.size) chunks.push(ev.data); };
    mr.onstop = async () => {
      stream.getTracks().forEach((tr) => tr.stop());
      try { await ctx?.close(); } catch { /* ignore */ }
      if (cancelled || !voiceOnRef.current) return;
      if (!heard || !chunks.length) { startListeningRef.current?.(); return; }
      setPhase("thinking");
      try {
        const fd = new FormData();
        fd.append("audio", new Blob(chunks, { type: mr.mimeType || "audio/webm" }), "voice.webm");
        const tr = await agentFetch("/api/altus-agent/transcribe", { method: "POST", body: fd });
        const data = await readJson<{ text?: string }>(tr);
        if (data.error) { setErr(data.error); voiceOnRef.current = false; setPhase("off"); return; }
        setQ(data.text ?? "");
        void submitVoice(data.text ?? "");
      } catch (e) { setErr((e as Error).message); voiceOnRef.current = false; setPhase("off"); }
    };
    finishRef.current = () => { heard = true; stopAll(); };
    cancelRecorderRef.current = () => { cancelled = true; stopAll(); };
    mr.start(250);
  }, [setPhase, submitVoice]);

  const startListening = useCallback(() => {
    if (!voiceOnRef.current) return;
    stopMic();
    heardRef.current = "";
    setQ("");
    setPhase("listening");
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR || useRecorderRef.current) { void startRecorder(); return; }
    const rec = new SR();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = "en-IN";
    let before = "";
    const finishTurn = () => { const text = heardRef.current.trim(); stopMic(); void submitVoice(text); };
    rec.onresult = (ev) => {
      let now = "";
      for (let i = 0; i < ev.results.length; i++) now += ev.results[i][0]?.transcript ?? "";
      const text = `${before} ${now}`.replace(/\s+/g, " ").trim();
      heardRef.current = text;
      setQ(text);
      if (silenceRef.current) clearTimeout(silenceRef.current);
      if (sendModeRef.current === "auto" && text.length >= 2) silenceRef.current = setTimeout(finishTurn, 1300);
    };
    rec.onerror = (ev) => {
      if (ev.error === "no-speech" || ev.error === "aborted") return;
      if (ev.error === "not-allowed" || ev.error === "service-not-allowed") {
        setErr("Microphone permission denied."); voiceOnRef.current = false; stopMic(); setPhase("off"); return;
      }
      // The browser's own speech service failed (for example offline): switch to recording and Whisper.
      useRecorderRef.current = true;
    };
    rec.onend = () => {
      if (voiceRecRef.current !== rec || !voiceOnRef.current || phaseRef.current !== "listening") return;
      if (useRecorderRef.current) { voiceRecRef.current = null; void startRecorder(); return; }
      // Browsers end recognition on their own after a while; carry on listening.
      before = heardRef.current;
      try { rec.start(); } catch { startListeningRef.current?.(); }
    };
    voiceRecRef.current = rec;
    finishRef.current = finishTurn;
    try { rec.start(); } catch { void startRecorder(); }
  }, [setPhase, startRecorder, stopMic, submitVoice]);
  useEffect(() => { startListeningRef.current = startListening; }, [startListening]);

  const endVoice = useCallback(() => {
    voiceOnRef.current = false;
    speakTokenRef.current++;
    stopMic();
    try { window.speechSynthesis?.cancel(); } catch { /* ignore */ }
    heardRef.current = "";
    setPhase("off");
  }, [setPhase, stopMic]);

  const startVoice = useCallback(() => {
    if (listening) { recRef.current?.stop(); if (mediaRef.current && mediaRef.current.state !== "inactive") mediaRef.current.stop(); setListening(false); }
    setErr(null);
    voiceOnRef.current = true;
    // Phones only allow speech after a tap, so say nothing now to unlock it for the reply.
    try { window.speechSynthesis?.speak(new SpeechSynthesisUtterance("")); } catch { /* ignore */ }
    if (pending.length) { setPhase("waiting"); return; }
    startListening();
  }, [listening, pending.length, setPhase, startListening]);

  /** Tap the face (or Interrupt) while it is talking: stop and listen. */
  const interruptVoice = useCallback(() => {
    if (phaseRef.current !== "speaking") return;
    speakTokenRef.current++;
    try { window.speechSynthesis?.cancel(); } catch { /* ignore */ }
    if (pending.length) setPhase("waiting"); else startListening();
  }, [pending.length, setPhase, startListening]);

  // Voice mode ends when the panel closes or the page unloads.
  useEffect(() => { if (!open && voiceOnRef.current) endVoice(); }, [open, endVoice]);
  useEffect(() => () => { voiceOnRef.current = false; try { window.speechSynthesis?.cancel(); } catch { /* ignore */ } }, []);

  const voiceOn = voicePhase !== "off";
  const voiceLine = voicePhase === "listening"
    ? (sendMode === "auto" ? "Listening… I'll send when you pause" : "Listening… press Send when you're done")
    : voicePhase === "thinking" ? "Thinking…"
    : voicePhase === "speaking" ? "Speaking… tap Interrupt or my face to talk"
    : voicePhase === "waiting" ? "Tap Allow or Deny on the card" : "";

  if (pathname === "/login") return null;

  return (
    <div
      ref={dockRef}
      className={`altus-agent-dock${pos ? "" : " auto-pos"}`}
      style={{ position: "fixed", zIndex: 60, fontFamily: "inherit", ...(pos ? { left: pos.x, top: pos.y } : { right: 18, bottom: 18 }) }}
    >
      <style>{ALTUS_CSS}</style>
      {open && (
        <section
          aria-label="Altus Agent"
          className={`altus-panel${closing ? " closing" : ""}`}
          style={{
            position: "relative",
            width: expanded ? "min(560px, calc(100vw - 32px))" : "min(340px, calc(100vw - 24px))",
            height: expanded ? "min(80vh, 720px)" : "min(520px, 72vh)",
            marginTop: 22,
            marginBottom: 12,
            display: "flex",
            flexDirection: "column",
            background: "#151619",
            color: "#F3F4F6",
            border: "1px solid rgba(255,255,255,0.12)",
            borderRadius: 20,
            boxShadow: "0 18px 48px rgba(0,0,0,0.42)",
            transition: "width 220ms cubic-bezier(.2,.9,.3,1), height 220ms cubic-bezier(.2,.9,.3,1)",
          }}
        >
          {/* Overlapping Top Center Bot Face Orb */}
          <div
            onClick={voicePhase === "speaking" ? interruptVoice : undefined}
            title={voicePhase === "speaking" ? "Tap to interrupt" : undefined}
            style={{ position: "absolute", top: -22, left: "50%", transform: "translateX(-50%)", display: "flex", flexDirection: "column", alignItems: "center", pointerEvents: voicePhase === "speaking" ? "auto" : "none", cursor: voicePhase === "speaking" ? "pointer" : undefined, zIndex: 3 }}
          >
            <div className={voicePhase === "speaking" ? "altus-orb-speak" : busy || confirmBusy ? "altus-orb-busy" : "altus-orb-idle"}>
              <BotFace expression={expression} size={44} />
            </div>
          </div>

          {/* Header Bar */}
          <header style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "8px 10px 8px 12px", borderBottom: "1px solid rgba(255,255,255,0.08)" }}>
            <div style={{ fontSize: 10.5, color: "#9CA3AF", minWidth: 64 }}>
              {lastProvider ? `${lastProvider.provider === "router" ? "Instant" : lastProvider.provider === "groq" ? "Groq" : "Gemini"}${lastProvider.fallback ? " (FB)" : ""}` : "Groq · Gemini"}
            </div>

            <div style={{ textAlign: "center", paddingTop: 16, minWidth: 0 }}>
              <div style={{ fontWeight: 700, fontSize: 13.5, color: "#FFFFFF" }}>Altus</div>
              <div key={statusText} className="altus-msg" style={{ fontSize: 11, color: "#9CA3AF", whiteSpace: "nowrap" }}>
                <span className={`altus-live${busy || confirmBusy || listening || voiceOn ? " busy" : err ? " err" : ""}`} />
                {statusText}
              </div>
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
              <button
                type="button"
                className="altus-iconbtn"
                title={voiceReplies ? "Mute voice replies" : "Enable voice replies"}
                onClick={() => {
                  const next = !voiceReplies;
                  setVoiceReplies(next);
                  if (!next && typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis.cancel();
                }}
                style={{ background: "rgba(255,255,255,0.08)", color: "#E5E7EB", border: 0, borderRadius: 999, width: 24, height: 24, cursor: "pointer", fontSize: 12 }}
              >
                {voiceReplies ? "🔊" : "🔇"}
              </button>
              <button
                type="button"
                className="altus-iconbtn"
                title={expanded ? "Compact view" : "Expand view"}
                onClick={() => setExpanded((v) => !v)}
                style={{ background: "rgba(255,255,255,0.08)", color: "#E5E7EB", border: 0, borderRadius: 999, width: 24, height: 24, cursor: "pointer", fontSize: 13 }}
              >
                {expanded ? "⤡" : "⤢"}
              </button>
              <button
                type="button"
                className="altus-iconbtn"
                title="Minimize"
                onClick={closePanel}
                style={{ background: "rgba(255,255,255,0.08)", color: "#E5E7EB", border: 0, borderRadius: 999, width: 24, height: 24, cursor: "pointer", fontSize: 12 }}
              >
                ✕
              </button>
            </div>
          </header>

          {/* Messages */}
          <div ref={scrollRef} style={{ flex: 1, overflowY: "auto", padding: "12px 12px", display: "flex", flexDirection: "column", gap: 8, scrollBehavior: "smooth" }}>
            {!history.length && (
              <div className="altus-msg" style={{ background: "#23252A", borderRadius: 14, padding: "10px 12px", fontSize: 12.8, lineHeight: 1.5, color: "#E5E7EB" }}>
                <div style={{ marginBottom: 8 }}>
                  Hi! I’m on <b>{pageInfo.label}</b> with you. Ask me anything and I’ll check this page first.
                </div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                  {pageInfo.suggestions.map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => void runPrompt(s)}
                      className="altus-chip"
                      style={{ background: "rgba(255,255,255,0.08)", color: "#F3F4F6", border: "1px solid rgba(255,255,255,0.1)", borderRadius: 999, padding: "4px 9px", fontSize: 11.2, cursor: "pointer", textAlign: "left" }}
                    >
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {history.map((m) => (
              <div
                key={m.id}
                className="altus-msg"
                style={{
                  alignSelf: m.role === "user" ? "flex-end" : "flex-start",
                  maxWidth: m.role === "user" ? "84%" : "96%",
                  background: m.role === "user" ? "#0A84FF" : "#25272C",
                  color: "#FFFFFF",
                  borderRadius: m.role === "user" ? "16px 16px 4px 16px" : "16px 16px 16px 4px",
                  padding: "8px 12px",
                  fontSize: 13,
                  whiteSpace: "pre-wrap",
                  lineHeight: 1.48,
                }}
              >
                {m.role === "assistant" ? <RevealText text={m.content} animate={m.id === revealId} onGrow={scrollToEnd} /> : m.content}
                {m.actionsTaken && m.actionsTaken.length > 0 && (
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 5, marginTop: 8 }}>
                    {m.actionsTaken.map((act, idx) => (
                      <span key={idx} style={{ fontSize: 11, background: "rgba(110,231,249,0.14)", color: "#6EE7F9", padding: "2px 8px", borderRadius: 999 }}>
                        {act}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            ))}

            {pending.map((item) => (
              <div key={item.id} className="altus-msg" style={{ padding: 12, borderRadius: 16, border: "1px solid rgba(255,255,255,0.14)", background: "#202227", fontSize: 12.8 }}>
                <div style={{ fontWeight: 700, marginBottom: 4, color: "#FFFFFF" }}>{item.title}</div>
                <div style={{ marginBottom: 8, color: "#D1D5DB" }}>{item.summary}</div>
                {item.warnings.length > 0 && (
                  <div style={{ color: "#FCA5A5", background: "rgba(239,68,68,0.14)", padding: "6px 9px", borderRadius: 8, marginBottom: 8 }}>
                    ⚠ {item.warnings.join(" · ")}
                  </div>
                )}
                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  <button
                    type="button"
                    disabled={confirmBusy === item.id}
                    onClick={() => void approvePending(item)}
                    style={{ background: "#0A84FF", color: "#fff", border: 0, borderRadius: 12, padding: "9px 12px", fontWeight: 600, fontSize: 13, cursor: "pointer" }}
                  >
                    {confirmBusy === item.id ? "Executing…" : "Allow"}
                  </button>
                  <button
                    type="button"
                    disabled={confirmBusy === item.id}
                    onClick={() => cancelPending(item.id)}
                    style={{ background: "#2E3036", color: "#E5E7EB", border: 0, borderRadius: 12, padding: "8px 12px", fontWeight: 600, fontSize: 13, cursor: "pointer" }}
                  >
                    Deny
                  </button>
                </div>
              </div>
            ))}

            {busy && (
              <div className="altus-msg" aria-live="polite" style={{ alignSelf: "flex-start", display: "flex", alignItems: "center", gap: 8, background: "#25272C", borderRadius: "16px 16px 16px 4px", padding: "9px 12px", fontSize: 12, color: "#9CA3AF" }}>
                <span className="altus-dots"><i /><i /><i /></span>
                <span key={thinkIdx} className="altus-msg">{THINKING_LINES[thinkIdx]}</span>
              </div>
            )}

            {err && (
              <div className="altus-msg" style={{ fontSize: 12.5, color: "#FCA5A5", background: "rgba(239,68,68,0.14)", padding: "8px 12px", borderRadius: 12 }}>
                {err}
              </div>
            )}
          </div>

          {/* Quick suggestions popover */}
          {showSuggestions && (
            <div style={{ padding: "8px 14px", borderTop: "1px solid rgba(255,255,255,0.08)", display: "flex", flexWrap: "wrap", gap: 6, background: "#1B1C20" }}>
              {pageInfo.suggestions.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => void runPrompt(s)}
                  style={{ background: "rgba(255,255,255,0.08)", color: "#E5E7EB", border: 0, borderRadius: 999, padding: "4px 10px", fontSize: 11.5, cursor: "pointer" }}
                >
                  {s}
                </button>
              ))}
              {history.length > 0 && (
                <button
                  type="button"
                  onClick={() => { setHistory([]); setPending([]); setErr(null); setShowSuggestions(false); }}
                  style={{ background: "rgba(239,68,68,0.16)", color: "#FCA5A5", border: 0, borderRadius: 999, padding: "4px 10px", fontSize: 11.5, cursor: "pointer" }}
                >
                  Clear chat
                </button>
              )}
            </div>
          )}

          {/* Bottom Floating Capsule Composer (Muse Style) */}
          {voiceOn && (
            <div aria-live="polite" style={{ margin: "0 10px 6px", padding: "9px 11px", background: "#1E2025", border: "1px solid rgba(110,231,249,0.25)", borderRadius: 16, display: "flex", flexDirection: "column", gap: 8 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 9 }}>
                <span className={`altus-wave${voicePhase === "listening" || voicePhase === "speaking" ? "" : " still"}`}><i /><i /><i /><i /><i /></span>
                <span style={{ fontSize: 12, color: "#E5E7EB", flex: 1, minWidth: 0 }}>{voiceLine}</span>
              </div>
              {voicePhase === "listening" && q && (
                <div style={{ fontSize: 12.5, color: "#FFFFFF", lineHeight: 1.4, maxHeight: 54, overflowY: "auto" }}>{q}</div>
              )}
              <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                <span className="altus-seg" role="group" aria-label="How to send">
                  <button type="button" className={sendMode === "auto" ? "on" : ""} aria-pressed={sendMode === "auto"} onClick={() => setSendMode("auto")}>Auto send</button>
                  <button type="button" className={sendMode === "press" ? "on" : ""} aria-pressed={sendMode === "press"} onClick={() => setSendMode("press")}>Press to send</button>
                </span>
                <span style={{ flex: 1 }} />
                {voicePhase === "listening" && sendMode === "press" && (
                  <button type="button" disabled={q.trim().length < 2} onClick={() => finishRef.current?.()} style={{ background: q.trim().length < 2 ? "#374151" : "#0A84FF", color: "#fff", border: 0, borderRadius: 999, padding: "5px 12px", fontSize: 12, fontWeight: 600, cursor: q.trim().length < 2 ? "default" : "pointer" }}>Send</button>
                )}
                {voicePhase === "speaking" && (
                  <button type="button" onClick={interruptVoice} style={{ background: "rgba(255,255,255,0.1)", color: "#E5E7EB", border: 0, borderRadius: 999, padding: "5px 11px", fontSize: 12, cursor: "pointer" }}>Interrupt</button>
                )}
                <button type="button" onClick={endVoice} style={{ background: "rgba(239,68,68,0.2)", color: "#FCA5A5", border: 0, borderRadius: 999, padding: "5px 11px", fontSize: 12, fontWeight: 600, cursor: "pointer" }}>End</button>
              </div>
            </div>
          )}

          <form onSubmit={(e) => { e.preventDefault(); if (voiceOn) { if (voicePhase === "listening" && q.trim().length >= 2) finishRef.current?.(); return; } void runPrompt(q); }} style={{ padding: "6px 10px 10px" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 4, background: "#23252A", border: "1px solid rgba(255,255,255,0.1)", borderRadius: 999, padding: "4px 5px 4px 6px" }}>
              <button
                type="button"
                title="Quick prompts & clear"
                onClick={() => setShowSuggestions((v) => !v)}
                style={{ width: 28, height: 28, borderRadius: 999, border: 0, background: "transparent", color: "#D1D5DB", fontSize: 18, cursor: "pointer", display: "grid", placeItems: "center" }}
              >
                +
              </button>
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                maxLength={800}
                placeholder={listening || voicePhase === "listening" ? "Listening…" : "Ask Altus…"}
                readOnly={voiceOn}
                autoFocus
                style={{ flex: 1, minWidth: 0, border: 0, outline: "none", background: "transparent", color: "#FFFFFF", fontSize: 13 }}
              />
              <button
                type="button"
                title={voiceOn ? "End voice mode" : "Talk with Altus (voice mode)"}
                aria-label={voiceOn ? "End voice mode" : "Start voice mode"}
                onClick={() => (voiceOn ? endVoice() : startVoice())}
                style={{ width: 30, height: 30, borderRadius: 999, border: 0, background: voiceOn ? "rgba(110,231,249,0.22)" : "transparent", color: voiceOn ? "#6EE7F9" : "#D1D5DB", cursor: "pointer", display: "grid", placeItems: "center" }}
              >
                <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><g fill="currentColor"><rect x="1" y="6" width="2" height="4" rx="1" /><rect x="4.5" y="3.5" width="2" height="9" rx="1" /><rect x="8" y="1" width="2" height="14" rx="1" /><rect x="11.5" y="4.5" width="2" height="7" rx="1" /></g></svg>
              </button>
              <button
                type="button"
                disabled={voiceOn}
                title={listening ? "Stop listening" : "Voice input"}
                onClick={() => void toggleMic()}
                style={{
                  width: 30,
                  height: 30,
                  borderRadius: 999,
                  border: 0,
                  background: listening ? "rgba(239,68,68,0.28)" : "transparent",
                  color: listening ? "#FCA5A5" : "#D1D5DB",
                  cursor: "pointer",
                  fontSize: 14,
                }}
              >
                🎤
              </button>
              <button
                type="submit"
                disabled={busy || q.trim().length < 2}
                aria-label="Send"
                className="altus-iconbtn"
                style={{
                  width: 30,
                  height: 30,
                  borderRadius: 999,
                  border: 0,
                  background: busy || q.trim().length < 2 ? "#374151" : "#0A84FF",
                  transition: "background 150ms ease, transform 120ms ease",
                  color: "#FFFFFF",
                  fontWeight: 700,
                  fontSize: 15,
                  cursor: busy || q.trim().length < 2 ? "default" : "pointer",
                  display: "grid",
                  placeItems: "center",
                }}
              >
                ↑
              </button>
            </div>
          </form>
        </section>
      )}

      {/* Floating Bot Face Orb (No Text!) */}
      <div style={{ display: "flex", justifyContent: "flex-end" }}>
        <button
          type="button"
          className="altus-orb-btn"
          onPointerDown={onDragStart}
          onPointerMove={onDragMove}
          onPointerUp={onDragEnd}
          onPointerCancel={onDragEnd}
          onClick={() => { if (draggedRef.current) { draggedRef.current = false; return; } if (open) closePanel(); else setOpen(true); flashMood("playful", 1200); }}
          onMouseEnter={() => setHovered(true)}
          onMouseLeave={() => setHovered(false)}
          title={`Altus Agent · ${pageInfo.label} · drag to move`}
          aria-label={open ? "Minimize Altus Agent" : "Open Altus Agent"}
          style={{
            position: "relative",
            width: 58,
            height: 58,
            padding: 0,
            borderRadius: 999,
            border: "none",
            background: "transparent",
            cursor: "pointer",
            transform: hovered ? "scale(1.07) translateY(-2px)" : "scale(1)",
            transition: "transform 180ms cubic-bezier(.2,.9,.3,1.4)",
          }}
        >
          <span className={busy || confirmBusy ? "altus-orb-busy" : open ? undefined : "altus-orb-idle"} style={{ display: "block" }}>
            <BotFace expression={expression} size={58} />
          </span>
          {pending.length > 0 && (
            <span
              style={{
                position: "absolute",
                top: 0,
                right: 0,
                background: "#0A84FF",
                color: "#fff",
                borderRadius: 999,
                minWidth: 20,
                height: 20,
                padding: "0 5px",
                fontSize: 11,
                fontWeight: 700,
                display: "grid",
                placeItems: "center",
                border: "2px solid #151619",
              }}
            >
              {pending.length}
            </span>
          )}
        </button>
      </div>
    </div>
  );
}
