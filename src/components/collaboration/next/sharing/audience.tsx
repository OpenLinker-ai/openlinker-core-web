import { PersonName, useShare } from "./shared";
import { nativeEnvironment, type Scope } from "./session-contract";

export function Price({ cents }: { cents: number }) {
  const { t, locale } = useShare();
  const amount = new Intl.NumberFormat(locale === "zh" ? "zh-CN" : "en-US",
    { style: "currency", currency: "USD", currencyDisplay: "code" }).format(cents / 100);
  return <span>{t.cost} · <strong>{amount}</strong></span>;
}

export function Audience({ scope }: { scope: Scope }) {
  const { t } = useShare();
  return <div className="grid min-w-0 gap-4 lg:grid-cols-2">
    <section className="cw-inset cw-stack">
      <h4>{t.audience}</h4>
      <ul>
        <li className="cw-row cw-strip">
          <span className="cw-badge">{t.owner}</span>
          <PersonName person={scope.owner} />
        </li>
        {scope.members.map(person => <li className="cw-row cw-strip" key={person.member_id}>
          <span className="cw-badge">{t[person.role]}</span>
          <PersonName person={person} />
        </li>)}
      </ul>
    </section>
    <section className="cw-inset cw-stack">
      <h4>{t.runIdentity}</h4>
      <div className="cw-row">{t.executor} <PersonName person={scope.executor} /></div>
      <div className="cw-row">{t.payer} <PersonName person={scope.payer} /></div>
      <Price cents={scope.cost_cents} />
      {scope.environment === nativeEnvironment ? <>
        <div>{t.environment} · {t.nativeEnvironment}</div>
        <p className="cw-muted">{t.nativeHint}</p>
      </> : <p role="status">{t.noIsolation}</p>}
      <div>{t.agent} · <bdi className="cw-code">{scope.agent_ref}</bdi></div>
    </section>
  </div>;
}
