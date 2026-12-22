"use client";

import { useEffect, useState } from "react";

export type BotExpression =
  | "idle"
  | "thinking"
  | "success"
  | "confused"
  | "working"
  | "sleep"
  | "surprised"
  | "playful"
  | "listening";

// While the bot is idle it keeps cycling through these moods so it never sits still.
const IDLE_CYCLE: BotExpression[] = ["idle", "playful", "idle", "listening", "idle", "success", "idle", "surprised"];

const FACE_CSS = `
.bf-bob { animation: bfBob 3.4s ease-in-out infinite; transform-box: view-box; transform-origin: 50% 50%; }
.bf-look { animation: bfLook 6.5s ease-in-out infinite; transform-box: view-box; transform-origin: 50% 48%; }
.bf-blink { animation: bfBlink 4.6s ease-in-out infinite; transform-box: view-box; transform-origin: 50% 47%; }
.bf-pop { animation: bfPop 420ms cubic-bezier(.2,1.4,.4,1) both; transform-box: view-box; transform-origin: 50% 48%; }
.bf-visor { animation: bfVisor 3s ease-in-out infinite; }
.bf-shine { animation: bfShine 5.5s ease-in-out infinite; }
.bf-busy .bf-look { animation: bfScan 1.1s ease-in-out infinite; }
.bf-busy .bf-bob { animation-duration: 1.6s; }
.bf-busy .bf-visor { animation-duration: 1.1s; }
.bf-sleep .bf-blink, .bf-sleep .bf-look { animation: none; }
.bf-sleep .bf-bob { animation: bfBreathe 4.8s ease-in-out infinite; }
.bf-z { animation: bfZ 2.6s ease-out infinite; opacity: 0; }
.bf-z2 { animation-delay: 1.3s; }
.bf-wave { animation: bfWave 0.9s ease-in-out infinite; transform-box: fill-box; transform-origin: 50% 50%; }
.bf-q { animation: bfQ 1.4s ease-in-out infinite; transform-box: fill-box; transform-origin: 50% 100%; }
@keyframes bfBob { 0%,100% { transform: translateY(0) rotate(0deg); } 30% { transform: translateY(-1.6px) rotate(-2deg); } 70% { transform: translateY(1px) rotate(2deg); } }
@keyframes bfBreathe { 0%,100% { transform: scale(1); } 50% { transform: scale(0.97) translateY(1px); } }
@keyframes bfLook { 0%,18%,100% { transform: translate(0,0); } 25%,40% { transform: translate(-3.5px,-0.5px); } 48%,52% { transform: translate(0,1px); } 60%,75% { transform: translate(3.5px,-1px); } 85% { transform: translate(0,-1.5px); } }
@keyframes bfScan { 0%,100% { transform: translateX(-3.5px); } 50% { transform: translateX(3.5px); } }
@keyframes bfBlink { 0%,44%,50%,90%,96%,100% { transform: scaleY(1); } 47%,93% { transform: scaleY(0.08); } }
@keyframes bfPop { 0% { transform: scale(0.55); opacity: 0.2; } 100% { transform: scale(1); opacity: 1; } }
@keyframes bfVisor { 0%,100% { stroke: #2A313A; } 50% { stroke: #3FB8CC; } }
@keyframes bfShine { 0%,70%,100% { opacity: 0.16; } 80% { opacity: 0.55; } }
@keyframes bfZ { 0% { opacity: 0; transform: translate(0,0) scale(0.6); } 25% { opacity: 1; } 100% { opacity: 0; transform: translate(6px,-12px) scale(1.15); } }
@keyframes bfWave { 0%,100% { transform: scaleY(1); } 50% { transform: scaleY(0.45); } }
@keyframes bfQ { 0%,100% { transform: rotate(-10deg); } 50% { transform: rotate(12deg) translateY(-1px); } }
@media (prefers-reduced-motion: reduce) {
  .bf-bob, .bf-look, .bf-blink, .bf-pop, .bf-visor, .bf-shine, .bf-wave, .bf-q, .bf-z { animation: none !important; }
  .bf-z { opacity: 1; }
}
`;

function useLivelyExpression(expression: BotExpression) {
  const [step, setStep] = useState(0);
  useEffect(() => {
    if (expression !== "idle") return;
    if (typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      setStep((s) => (s + 1) % IDLE_CYCLE.length);
      // Neutral face holds a little longer, the other moods are short flashes.
      timer = setTimeout(tick, 1800 + Math.round(Math.random() * 1600));
    };
    timer = setTimeout(tick, 2200);
    return () => clearTimeout(timer);
  }, [expression]);
  return expression === "idle" ? IDLE_CYCLE[step] : expression;
}

export function BotFace({
  expression = "idle",
  size = 56,
}: {
  expression?: BotExpression;
  size?: number;
}) {
  const glow = "#6EE7F9";
  const glowSoft = "rgba(110, 231, 249, 0.35)";
  const shown = useLivelyExpression(expression);
  const mode = expression === "sleep" ? "bf-sleep" : expression === "thinking" || expression === "working" || expression === "listening" ? "bf-busy" : "";

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 100 100"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={mode}
      style={{ display: "block", overflow: "visible", filter: "drop-shadow(0 6px 14px rgba(0,0,0,0.28))" }}
    >
      <style>{FACE_CSS}</style>
      <defs>
        <radialGradient id="altusShell" cx="35%" cy="28%" r="72%">
          <stop offset="0%" stopColor="#FAF7F0" />
          <stop offset="65%" stopColor="#EAE3D5" />
          <stop offset="100%" stopColor="#CFC6B4" />
        </radialGradient>
        <radialGradient id="altusVisor" cx="42%" cy="32%" r="70%">
          <stop offset="0%" stopColor="#1D232A" />
          <stop offset="60%" stopColor="#0D1014" />
          <stop offset="100%" stopColor="#050709" />
        </radialGradient>
        <filter id="cyanGlow" x="-30%" y="-30%" width="160%" height="160%">
          <feGaussianBlur stdDeviation="2.2" result="blur" />
          <feMerge>
            <feMergeNode in="blur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>

      <g className="bf-bob">
        {/* Cream Pod Shell */}
        <circle cx="50" cy="50" r="47" fill="url(#altusShell)" stroke="#DDD5C5" strokeWidth="1.5" />
        {/* Glossy Dark Visor */}
        <ellipse className="bf-visor" cx="50" cy="48" rx="35" ry="31" fill="url(#altusVisor)" stroke="#2A313A" strokeWidth="1.5" />
        {/* Subtle Glass Reflection */}
        <path className="bf-shine" d="M26 32 C34 21, 56 19, 71 27" stroke="#FFFFFF" strokeOpacity="1" opacity="0.16" strokeWidth="2.5" strokeLinecap="round" />

        <g className="bf-look">
          <g className="bf-blink">
            <g key={shown} className="bf-pop" filter="url(#cyanGlow)">
              {shown === "idle" && (
                <>
                  <rect x="31" y="40" width="12" height="15" rx="6" fill={glow} />
                  <rect x="57" y="40" width="12" height="15" rx="6" fill={glow} />
                  <path d="M45 60 Q50 63 55 60" stroke={glow} strokeWidth="2.2" strokeLinecap="round" opacity="0.8" />
                </>
              )}

              {shown === "thinking" && (
                <>
                  <path d="M29 35 Q36 31 43 35" stroke={glow} strokeWidth="2.6" strokeLinecap="round" />
                  <path d="M56 34 Q64 38 70 33" stroke={glow} strokeWidth="2.6" strokeLinecap="round" />
                  <circle cx="37" cy="46" r="6.2" fill={glow} />
                  <path d="M56 44 H70 A6 6 0 0 1 56 44 Z" fill={glow} />
                  <path d="M46 60 Q50 57 54 60" stroke={glow} strokeWidth="2.5" strokeLinecap="round" />
                </>
              )}

              {shown === "success" && (
                <>
                  <path d="M29 45 Q36 37 43 45" stroke={glow} strokeWidth="3.6" strokeLinecap="round" />
                  <path d="M57 45 Q64 37 71 45" stroke={glow} strokeWidth="3.6" strokeLinecap="round" />
                  <path d="M41 53 Q50 64 59 53 Z" fill={glow} />
                  <ellipse cx="29" cy="52" rx="4" ry="2.2" fill="#F59E7A" opacity="0.65" />
                  <ellipse cx="71" cy="52" rx="4" ry="2.2" fill="#F59E7A" opacity="0.65" />
                </>
              )}

              {shown === "confused" && (
                <>
                  <path d="M29 36 Q36 32 42 36" stroke={glow} strokeWidth="2.4" strokeLinecap="round" />
                  <circle cx="37" cy="46" r="6" fill={glow} />
                  <rect x="57" y="43" width="12" height="6.5" rx="3.2" fill={glow} />
                  <path d="M44 59 Q50 56 56 59" stroke={glow} strokeWidth="2.5" strokeLinecap="round" />
                  <text className="bf-q" x="69" y="34" fill="#FBBF24" fontSize="13" fontWeight="800" fontFamily="sans-serif">?</text>
                </>
              )}

              {shown === "working" && (
                <>
                  <line x1="24" y1="43" x2="76" y2="43" stroke={glowSoft} strokeWidth="1" />
                  <line x1="24" y1="50" x2="76" y2="50" stroke={glowSoft} strokeWidth="1" />
                  <path d="M29 39 L44 41 L44 48 Q36.5 51 29 48 Z" fill={glow} />
                  <path d="M71 39 L56 41 L56 48 Q63.5 51 71 48 Z" fill={glow} />
                </>
              )}

              {shown === "sleep" && (
                <>
                  <path d="M30 46 Q36 51 42 46" stroke={glow} strokeWidth="3" strokeLinecap="round" />
                  <path d="M58 46 Q64 51 70 46" stroke={glow} strokeWidth="3" strokeLinecap="round" />
                  <path d="M45 57 Q50 61 55 57" stroke={glow} strokeWidth="2.4" strokeLinecap="round" />
                </>
              )}

              {shown === "surprised" && (
                <>
                  <path d="M30 34 Q36 30 42 34" stroke={glow} strokeWidth="2.4" strokeLinecap="round" />
                  <path d="M58 34 Q64 30 70 34" stroke={glow} strokeWidth="2.4" strokeLinecap="round" />
                  <circle cx="36.5" cy="46" r="7.5" stroke={glow} strokeWidth="3" fill="rgba(110,231,249,0.22)" />
                  <circle cx="36.5" cy="46" r="2.8" fill={glow} />
                  <circle cx="63.5" cy="46" r="7.5" stroke={glow} strokeWidth="3" fill="rgba(110,231,249,0.22)" />
                  <circle cx="63.5" cy="46" r="2.8" fill={glow} />
                  <ellipse cx="50" cy="60" rx="4.2" ry="5.5" fill={glow} />
                </>
              )}

              {shown === "playful" && (
                <>
                  <circle cx="37" cy="45" r="6.5" fill={glow} />
                  <path d="M57 46 L68 41 M57 46 L68 50" stroke={glow} strokeWidth="3.2" strokeLinecap="round" />
                  <path d="M42 56 Q50 63 58 56" stroke={glow} strokeWidth="3" strokeLinecap="round" />
                  <ellipse cx="28" cy="52" rx="4" ry="2.2" fill="#F59E7A" opacity="0.65" />
                  <ellipse cx="72" cy="52" rx="4" ry="2.2" fill="#F59E7A" opacity="0.65" />
                </>
              )}

              {shown === "listening" && (
                <>
                  <circle cx="34" cy="48" r="6.5" fill={glow} />
                  <circle cx="66" cy="48" r="6.5" fill={glow} />
                  <path
                    className="bf-wave"
                    d="M22 48 Q28 48 32 48 Q38 38 43 48 Q47 58 50 48 Q53 38 57 48 Q62 58 68 48 Q72 48 78 48"
                    stroke={glow}
                    strokeWidth="2.4"
                    strokeLinecap="round"
                    fill="none"
                  />
                </>
              )}
            </g>
          </g>
        </g>

        {/* Subtle Altus mark at bottom chin */}
        <text x="50" y="90" textAnchor="middle" fill="#A69C88" fontSize="6.5" fontWeight="700" letterSpacing="1.1" fontFamily="sans-serif">
          ALTUS
        </text>
      </g>

      {shown === "sleep" && (
        <g fill={glow} fontFamily="sans-serif" fontWeight="800">
          <text className="bf-z" x="74" y="24" fontSize="10">z</text>
          <text className="bf-z bf-z2" x="80" y="16" fontSize="8">z</text>
        </g>
      )}
    </svg>
  );
}
