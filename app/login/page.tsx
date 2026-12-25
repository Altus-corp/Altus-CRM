import { Fraunces, Inter, Kalam } from "next/font/google";
import { LoginForm } from "./login-form";
import "./khata.css";

export const instant = false;

const serif = Fraunces({ subsets: ["latin"], variable: "--kh-serif", style: ["normal", "italic"], axes: ["opsz"] });
const hand = Kalam({ subsets: ["latin", "devanagari"], weight: ["300", "400", "700"], variable: "--kh-hand" });
const sans = Inter({ subsets: ["latin"], variable: "--kh-sans" });

type LoginPageProps = {
    searchParams: Promise<{ error?: string }>;
};

const errorMessages: Record<string, string> = {
    "missing-fields": "Enter your email and password.",
    "invalid-credentials": "Invalid email or password.",
    "not-authorized": "This account does not have a CRM role.",
    "account-suspended": "This account has been suspended. Contact an administrator.",
    "password-changed": "Your password has been changed. Please log in again with your new password.",
    "geo-required": "This account can only sign in from an approved location. Allow location access in your browser and try again.",
    "geo-outside": "This account can only sign in from an approved location, and you're currently outside it.",
};

// Sample entries: they show what the khata is for, not anyone's real leads.
const entries: { time: string; text: string; mark: "tick" | "struck" | "open" }[] = [
    { time: "10:12", text: "Priya ji called back. Wants the weekend batch, will bring her partner.", mark: "tick" },
    { time: "11:40", text: "Rahul bhai, demo done. Send the fee details before evening.", mark: "tick" },
    { time: "1:05", text: "Neha said not now. Try again after the new year.", mark: "struck" },
    { time: "3:30", text: "Arjun signed today. Thank him in person, not by email.", mark: "tick" },
    { time: "5:00", text: "Call Mehul's father back. He asked twice.", mark: "open" },
];

function todayInIndia() {
    const now = new Date();
    const parts = Object.fromEntries(
        new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", day: "2-digit", month: "2-digit", year: "numeric" })
            .formatToParts(now)
            .map((part) => [part.type, part.value]),
    );
    const year = Number(parts.year);
    const dayOfYear = Math.floor((Date.UTC(year, Number(parts.month) - 1, Number(parts.day)) - Date.UTC(year, 0, 0)) / 86_400_000);
    return { label: `${parts.day} · ${parts.month} · ${parts.year}`, dayOfYear, year };
}

export default async function LoginPage({ searchParams }: LoginPageProps) {
    const { error } = await searchParams;
    const today = todayInIndia();

    return (
        <main className={`kh ${serif.variable} ${hand.variable} ${sans.variable}`}>
            <div className="kh-book">
                <section className="kh-page kh-paper kh-left" aria-label="Today's khata">
                    <div className="kh-binding" aria-hidden="true" />
                    <div className="kh-ruled">
                        <div className="kh-margin" aria-hidden="true" />
                        <div className="flex items-baseline justify-between" style={{ minHeight: "calc(var(--kh-row) * 2)" }}>
                            <span className="kh-hand kh-ink text-[clamp(22px,3.3vh,30px)] text-[var(--kh-green)]" style={{ ["--s" as string]: "0.1s" }}>॥ शुभ लाभ ॥</span>
                            <span className="kh-hand kh-ink text-[clamp(17px,2.5vh,22px)] text-[var(--kh-ink-2)]" style={{ ["--s" as string]: "0.4s" }}>{today.label}</span>
                        </div>
                        <div className="flex items-end text-[10.5px] font-semibold tracking-[0.2em] text-[var(--kh-faint)]" style={{ height: "var(--kh-row)" }}>
                            <span className="w-[52px] max-[899px]:w-[40px]">TIME</span>
                            <span className="flex-1 pl-[18px]">WHO, AND WHAT WE PROMISED</span>
                            <span>NEXT</span>
                        </div>
                        <div className="kh-hand kh-entries">
                            {entries.map((entry, index) => {
                                const d = 1.4;
                                const s = 0.9 + index * (d + 0.25);
                                return (
                                    <div className="kh-entry" key={entry.time}>
                                        <span className="kh-time">{entry.time}</span>
                                        <span className="relative min-w-0 flex-1">
                                            <span className="kh-write" style={{ ["--s" as string]: `${s}s`, ["--d" as string]: `${d}s` }}>{entry.text}</span>
                                            {entry.mark === "struck" && <span className="kh-strike" aria-hidden="true" style={{ ["--s" as string]: `${s + d}s` }} />}
                                        </span>
                                        <span className="grid w-[22px] flex-none place-items-center" aria-hidden="true">
                                            {entry.mark === "tick" && <svg className="kh-tick" width="22" height="22" viewBox="0 0 22 22" style={{ ["--s" as string]: `${s + d}s` }}><path d="M3 12 l5 6 l11 -13" fill="none" stroke="var(--kh-green)" strokeWidth="2.4" strokeLinecap="round" /></svg>}
                                            {entry.mark === "struck" && <span className="kh-hand kh-ink text-[var(--kh-ink-2)]" style={{ ["--s" as string]: `${s + d + 0.3}s` }}>↻</span>}
                                            {entry.mark === "open" && <span className="kh-ink block h-3.5 w-3.5 rounded-full border-2 border-[var(--kh-hand-ink)]" style={{ ["--s" as string]: `${s + d}s` }} />}
                                        </span>
                                    </div>
                                );
                            })}
                        </div>
                        <span className="flex-1" />
                        <div className="kh-rise max-w-[600px]" style={{ ["--s" as string]: "1.2s" }}>
                            <p className="kh-serif kh-statement">Behind every lead is a person who gave you <em>a few minutes</em> of their day.</p>
                            <p className="kh-story">For generations, Indian businesses kept a khata: every name, every promise, settled by hand. Altus CRM keeps that promise for the whole team, so no one who trusted you is forgotten.</p>
                        </div>
                        <div className="mt-[clamp(12px,2.4vh,26px)] flex justify-between text-[11px] font-medium tracking-[0.16em] text-[var(--kh-faint)]">
                            <span>PAGE {today.dayOfYear} OF {today.year}</span>
                            <span>ALTUS CORP · MUMBAI</span>
                        </div>
                    </div>
                </section>
                <LoginForm year={today.year} error={error ? errorMessages[error] ?? "Unable to sign in." : undefined} />
            </div>
        </main>
    );
}
