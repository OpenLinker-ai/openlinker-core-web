import Link from "next/link";
import type { Locale } from "@/lib/i18n";
import { resourceUseMessages } from "@/messages/resource-use";
export function ResourceNavigation({ links, locale }: { links: { href: string; label: string; current: boolean }[]; locale: Locale }) {
  return <nav aria-label={resourceUseMessages[locale].navigation} className="mb-6 flex gap-6 overflow-x-auto border-b border-[color:var(--ol-line)]">
    {links.map(link => <Link key={link.href} href={link.href} aria-current={link.current ? "page" : undefined} className={`-mb-px shrink-0 border-b-2 py-3 text-sm font-bold transition ${link.current ? "border-[color:var(--ol-ink)] text-[color:var(--ol-ink)]" : "border-transparent text-[color:var(--ol-muted)] hover:text-[color:var(--ol-ink)]"}`}>{link.label}</Link>)}
  </nav>;
}
export function ResourceNextStep({ title, hint, href, label }: { title: string; hint: string; href: string; label: string }) {
  return <section className="ol-panel space-y-3 p-6">
    <h2 className="text-lg font-bold">{title}</h2>
    <p className="text-sm leading-relaxed text-[color:var(--ol-muted)]">{hint}</p>
    <Link href={href} className="ol-mini-btn ol-mini-btn-primary">{label}</Link>
  </section>;
}
