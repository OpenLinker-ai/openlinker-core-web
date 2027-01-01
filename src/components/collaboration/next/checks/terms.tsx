"use client";

import { z } from "zod";
import { ID, Natural, Positive, Text } from "@/lib/collaboration/contract";
import type { Locale } from "@/lib/i18n";
import { checkMessages } from "@/messages/collaboration-checks";
import { Arrangement, Completion, WindowSummary } from "./planning";
import { Utc } from "./schedule";

const Target = z.object({ alias: Text, branch: Text });
export const Rule = z.object({
  rule_ref: ID, label: Text, checks: z.array(z.object({ app: z.union([Positive, Text]), name: Text })), reviews: Natural,
});
export const Service = z.object({
  provider_ref: ID, label: Text, environment: Text, suites: z.array(Text).min(1), configuration: Text.optional(),
  max_cost: Natural, currency: z.string().regex(/^[A-Z]{3}$/), payer: Text, completion_range: Completion,
  runtime_seconds: Natural.optional(), queue_seconds: Natural.optional(), min_seconds: Natural.optional(),
});
export const Disclosure = z.object({ disclosure_ref: ID, label: Text, fields: z.array(Text) });
const shared = { targets: z.array(Target).min(1).max(8), rule: Rule };
const Tracking = z.object({ ...shared, required: z.literal(false) });
const Policy = z.object({
  ...shared, required: z.literal(true), provider: Service, disclosure: Disclosure, allow_extra_commits: z.literal(true),
  attempt_limit: z.literal(3), proof_seconds: z.literal(86400),
});
export const Terms = z.discriminatedUnion("required", [Tracking, Policy]);
export type Terms = z.infer<typeof Terms>;
export const Preview = z.object({
  preview_ref: ID, expires_at: Utc, display: z.discriminatedUnion("required", [
    Tracking, Policy.extend({ common_start: Utc, common_end: Utc, coordination: Arrangement }),
  ]),
});
export type Preview = z.infer<typeof Preview>;

type Cost = { max_cost: number; currency: string; payer: string; environment: string; suites: string[]; configuration?: string };

export function money(locale: Locale, amount: number, currency: string) {
  const format = new Intl.NumberFormat(locale === "zh" ? "zh-CN" : "en-GB", {
    style: "currency", currency, currencyDisplay: "code",
  });
  return format.format(amount / 10 ** (format.resolvedOptions().maximumFractionDigits ?? 2));
}

export function CostDetails({ locale, row }: { locale: Locale; row: Cost }) {
  const t = checkMessages[locale];
  return <dl className="cw-inset">
    <dt>{t.environment}</dt><dd>{row.environment}</dd>
    {row.configuration && <><dt>{t.configuration}</dt><dd>{row.configuration}</dd></>}
    <dt>{t.suites}</dt><dd>{row.suites.join(" · ")}</dd>
    <dt>{t.providerCost}</dt><dd>{money(locale, row.max_cost, row.currency)}</dd>
    <dt>{t.payer}</dt><dd>{row.payer}</dd>
  </dl>;
}

export function TermsSummary({ locale, terms }: { locale: Locale; terms: Terms | Preview["display"] }) {
  const t = checkMessages[locale];
  return <div className="cw-stack">
    <ol>{terms.targets.map((target, index) => <li className="cw-strip" key={index}>{index + 1}. {target.alias} · {target.branch}</li>)}</ol>
    <dl className="cw-inset">
      <dt>{t.rules}</dt><dd>{terms.rule.label}
        {terms.rule.checks.map((row, i) => <p key={i}>{row.app} · {row.name}</p>)}
      </dd>
      <dt>{t.reviews}</dt><dd>{terms.rule.reviews}</dd>
    </dl>
    {terms.required ? <>
      <p>{t.provider} · {terms.provider.label}</p>
      <CostDetails locale={locale} row={terms.provider}/>
      <p>{t.disclosures} · {terms.disclosure.label}</p>
      <p className="cw-plain">{terms.disclosure.fields.join(" · ")}</p>
      {"coordination" in terms && <>
        <p>{t.authors} · {terms.coordination.source_count}</p>
        <WindowSummary locale={locale} start={terms.common_start} end={terms.common_end}/>
        <p>{t.scheduleOnly}</p>
      </>}
      <p>{t.policyHelp}</p>
      <p>{t.budgetHelp}</p>
      <p>{t.servicePolicy}</p>
    </> : <p className="cw-muted">{t.trackHelp}</p>}
  </div>;
}
