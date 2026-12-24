"use client";
import { useEffect, useRef, useState } from "react";

const sizes = { laptop: { w: 1100, h: 680, label: "Laptop" }, tablet: { w: 768, h: 960, label: "Tablet" }, mobile: { w: 375, h: 720, label: "Mobile" } } as const;
type Dev = keyof typeof sizes;

export function DevicePreview({ html, height = 560 }: { html: string; height?: number }) {
  const [dev, setDev] = useState<Dev>("laptop");
  const box = useRef<HTMLDivElement>(null); const [avail, setAvail] = useState(800);
  useEffect(() => { const el = box.current; if (!el) return; const ro = new ResizeObserver(() => setAvail(el.clientWidth - 60)); ro.observe(el); return () => ro.disconnect(); }, []);
  const s = sizes[dev]; const scale = Math.min(1, avail / s.w, height / s.h);
  return <div className="stack" style={{ gap: 8 }}>
    <div className="devices" role="tablist" aria-label="Device">{(Object.keys(sizes) as Dev[]).map((d) => <button key={d} role="tab" aria-selected={dev === d} className={"btn btn-sm" + (dev === d ? " btn-primary" : "")} onClick={() => setDev(d)}>{sizes[d].label}</button>)}
      <span className="small muted" style={{ alignSelf: "center" }}>{s.w}px wide</span></div>
    <div className="device-stage" ref={box} style={{ height: s.h * scale + 50 }}>
      <div style={{ width: s.w * scale + 24, height: s.h * scale + 24 }}>
        <div className={"device " + dev} style={{ transform: `scale(${scale})`, transformOrigin: "top left", width: s.w + 24 }}>
          <iframe title={`${s.label} preview`} srcDoc={html} sandbox="" style={{ width: s.w, height: s.h }} />
        </div>
      </div>
    </div>
  </div>;
}
