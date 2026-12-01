import Link from "next/link";
import type { ReactNode } from "react";

export function adminMedia(key: string) {
  return `/admin/media/${key}`;
}

export function Thumb({ k, alt, size = 96 }: { k: string | null | undefined; alt: string; size?: number }) {
  if (!k) return <div style={{ width: size, height: size }} className="shrink-0 bg-ground-raised" />;
  return <img src={adminMedia(k)} alt={alt} width={size} height={size} loading="lazy" style={{ width: size, height: size }} className="shrink-0 object-cover" />;
}

const TONE: Record<string, string> = {
  ok: "border-ok/50 text-ok",
  warn: "border-edge/60 text-edge",
  bad: "border-alert/60 text-alert",
  quiet: "border-rebate text-silver",
};

export function Badge({ tone = "quiet", children }: { tone?: keyof typeof TONE; children: ReactNode }) {
  return <span className={`inline-block border px-1.5 py-px text-[0.8rem] leading-5 ${TONE[tone]}`}>{children}</span>;
}

export function statusTone(s: string): keyof typeof TONE {
  if (["verified", "owner_verified", "public", "completed", "succeeded", "ok", "imported", "resolved"].includes(s)) return "ok";
  if (["needs_review", "pending", "queued", "running", "open", "needs_attention", "importing", "seen"].includes(s)) return "warn";
  if (["failed", "dead", "hidden", "error"].includes(s)) return "bad";
  return "quiet";
}

export function PageTitle({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-4 border-b border-rebate pb-4">
      <h1 className="text-title">{children}</h1>
      {aside}
    </div>
  );
}

export function Section({ title, children, aside }: { title: string; children: ReactNode; aside?: ReactNode }) {
  return (
    <section className="mt-10">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h2 className="text-lede">{title}</h2>
        {aside}
      </div>
      <div className="mt-4">{children}</div>
    </section>
  );
}

export function Stat({ label, value, href, tone }: { label: string; value: ReactNode; href?: string; tone?: "warn" | "bad" }) {
  const body = (
    <>
      <span className={`numeral block text-5xl ${tone === "warn" ? "text-edge" : tone === "bad" ? "text-alert" : ""}`}>{value}</span>
      <span className="mt-1 block text-caption text-silver">{label}</span>
    </>
  );
  return href ? <Link href={href} className="block no-underline hover:opacity-80">{body}</Link> : <div>{body}</div>;
}

export const button = "inline-block border border-rebate px-3 py-1.5 text-caption hover:border-silver disabled:opacity-50";
export const primary = "inline-block border border-edge px-3 py-1.5 text-caption text-edge hover:bg-edge hover:text-ground";
export const input = "w-full border-b border-rebate bg-transparent py-1.5 text-body text-paper outline-none focus:border-edge";

export function when(d: string | Date | null | undefined, tz = "Asia/Dhaka") {
  if (!d) return "never";
  return new Intl.DateTimeFormat("en-GB", { timeZone: tz, dateStyle: "medium", timeStyle: "short" }).format(new Date(d));
}

export function bytes(n: number | null | undefined) {
  if (!n) return "0 B";
  const u = ["B", "KB", "MB", "GB", "TB"];
  const i = Math.min(u.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
  return `${(n / 1024 ** i).toFixed(i ? 1 : 0)} ${u[i]}`;
}
