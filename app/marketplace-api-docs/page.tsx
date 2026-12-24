"use client";

import { useState } from "react";
import { Check, Link2 } from "lucide-react";
import { ApiReference } from "@/components/marketplace/api-reference";

export default function MarketplaceApiDocsPage() {
  const [copiedUrl, setCopiedUrl] = useState(false);
  const copyPageLink = async () => {
    await navigator.clipboard.writeText(typeof window !== "undefined" ? window.location.href : "");
    setCopiedUrl(true);
    setTimeout(() => setCopiedUrl(false), 1800);
  };

  return (
    <div className="min-h-screen bg-[#f5f7fb]">
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-[1200px] items-center justify-between gap-4 px-6 py-4">
          <div>
            <p className="text-[10px] font-extrabold tracking-[0.16em] text-red-600">ALTUS CRM</p>
            <h1 className="mt-0.5 text-lg font-extrabold tracking-[-0.02em] text-slate-900">Marketplace Leads and Marketing Manager API — Reference</h1>
          </div>
          <button type="button" onClick={copyPageLink} className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-extrabold text-slate-700 hover:border-red-200 hover:text-red-600">
            {copiedUrl ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Link2 className="h-3.5 w-3.5" />}
            {copiedUrl ? "Link copied" : "Copy page link"}
          </button>
        </div>
      </header>

      <ApiReference />
    </div>
  );
}
