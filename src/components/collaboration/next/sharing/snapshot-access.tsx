import { useState } from "react";
import type { z } from "zod";
import { Session, Turns, InvitationCode } from "@/lib/collaboration/extensions/automation/sessions";
import {
  Action, Check, Confirm, Deadline, Fault, findRows, Pager, part, PersonName, readable, ReadState, useExpiredAt,
  usePage, useResource, useShare,
} from "./shared";
import { applications, candidates, declarations, invitations, issuedCode, type Candidate } from "./snapshot-contract";

export function useLocated<R>(
  path: string | null, schema: z.ZodType<{ items: R[]; next_cursor: string | null }>,
  id: string | undefined, match: (row: R, value: string) => boolean,
) {
  const { client } = useShare();
  const list = usePage(id ? null : path, schema);
  const current = useResource(path && id ? path + ":" + id : null, async signal => {
    const items = await findRows(path!, schema, url => client.read(url, signal), row => match(row, id!));
    return { items, next_cursor: null };
  });
  return id ? { ...current, next: null, previous: null } : list;
}

export function expiry(hours: number) {
  return hours === 24 ? null : new Date(Date.now() + hours * 3600000).toISOString();
}

export function Lifetime({ hours, change, invite }: { hours: number; change: (value: number) => void; invite?: boolean }) {
  const { t } = useShare();
  return <label className="cw-field">{invite ? t.issueDeadline : t.accessPeriod}
    <select value={hours} onChange={e => change(Number(e.currentTarget.value))}>
      <option value={1}>{t.hour}</option>
      <option value={6}>{t.sixHours}</option>
      <option value={24}>{t.day}</option>
      {!invite && <option value={168}>{t.week}</option>}
    </select>
  </label>;
}

function Declare({ item, sessionId, finish }: { item: Candidate; sessionId?: string; finish: () => void }) {
  const { client, run, t, locale } = useShare();
  const [checked, setChecked] = useState(false);
  const expired = useExpiredAt(item.expires_at);
  const original = useResource(sessionId ? sessionId + ":" + item.source_ref : null, async signal => {
    const path = "/sessions/" + part(sessionId!);
    const session = Session.parse(await client.original(path, signal));
    if (session.session_id !== sessionId || session.role !== "owner") throw Error("wrong_session");
    const found = session.turns.find(turn => turn.turn_id === item.source_ref);
    const turn = found ?? (await findRows(path + "/turns", Turns, url => client.original(url, signal),
      row => row.turn_id === item.source_ref))[0];
    if (!turn.input || turn.files.some(file => file.kind === "attachment")) throw Error("wrong_source");
    return turn.input;
  });
  const ready = !sessionId || (original.data && !original.checking);
  return <article className="cw-inset cw-stack">
    <div className="cw-row cw-between">
      <span>{t.origin} <bdi className="cw-code">{item.source_ref}</bdi> · {t.version} {item.source_version}</span>
      <Deadline stamp={item.expires_at} locale={locale} />
    </div>
    {sessionId ? <>
      <ReadState query={original} />
      {original.data && <p dir="auto" className="cw-plain">{original.data}</p>}
    </> : <p className="cw-muted">{t.sourceHelp}</p>}
    <Check checked={checked} onChange={setChecked}>{t.declareCheck}</Check>
    <div><Action primary disabled={!ready || !checked || expired} onClick={async () => {
      if (!readable(item.expires_at)) return;
      const result = await run({
        kind: "snapshot.declare", target: { source_ref: item.source_ref }, condition: item.T,
        input: { source_version: item.source_version, statement_ref: item.statement_ref },
      });
      if (result) { setChecked(false); finish(); }
    }}>{t.declare}</Action></div>
  </article>;
}

export function Sources({ source, declaration, session, compose }: {
  source?: string; declaration?: string; session?: string; compose?: (id: string) => void;
}) {
  const { t, locale, run, client } = useShare();
  const allowNew = client.can("snapshot.declare") && !declaration;
  const pool = useLocated(allowNew ? "/snapshot-candidates" : null, candidates, source, (row, id) => row.source_ref === id);
  const active = useLocated("/snapshot-declarations", declarations, declaration, (row, id) => row.declaration_ref === id);
  const [added, setAdded] = useState("");
  function reload() { pool.reload(); active.reload(); }
  return <>
    {allowNew && <section className="cw-stack">
      <h3>{t.candidateTitle}</h3>
      {!added && <ReadState query={pool} empty={t.noCandidates} />}
      {pool.data?.items.filter(item => item.source_ref !== added).map(item => <Declare
        key={[item.source_ref, item.T, item.source_version, item.statement_ref].join("/")} item={item}
        sessionId={session} finish={() => { setAdded(item.source_ref); reload(); }} />)}
      <Pager page={pool} />
    </section>}
    <section className="cw-stack">
      <h3>{t.activeDeclarations}</h3>
      <ReadState query={active} empty={t.noDeclarations} />
      {active.data?.items.map(item => <article key={item.declaration_ref + "/" + item.T} className="cw-inset cw-stack">
        <div className="cw-row cw-between">
          <span>{t.origin} <bdi className="cw-code">{item.source_ref}</bdi> · {t.version} {item.source_version}</span>
          <Deadline stamp={item.expires_at} locale={locale} />
        </div>
        <div className="cw-row">
          {compose && readable(item.expires_at) && <Action onClick={() => compose(item.source_ref)}>{t.openSource}</Action>}
          {client.can("snapshot.undeclare") && item.allowed.includes("snapshot.undeclare") &&
            <Confirm label={t.revokeDeclaration} details={<p>{t.revokeDeclarationImpact}</p>}
              disabled={active.checking} onConfirm={async () => {
                const result = await run({ kind: "snapshot.undeclare", condition: item.T,
                  target: { declaration_ref: item.declaration_ref }, input: {} });
                if (result) { setAdded(""); reload(); }
                return result;
              }} />}
        </div>
      </article>)}
      <Pager page={active} />
    </section>
  </>;
}

function Issue({ onIssued, code, hide }: {
  onIssued: (value: Code) => void; code: Code | null; hide: () => void;
}) {
  const { t, run, locale } = useShare();
  const [hours, setHours] = useState(24);
  const [lost, setLost] = useState(false);
  const expired = useExpiredAt(code?.expires_at);
  return <section className="cw-inset cw-stack">
    <h3>{t.issueTitle}</h3>
    <p>{t.issueHint}</p>
    {code && !expired ? <>
      <label className="cw-field">{t.issued}
        <input type="text" value={code.invitation_code} readOnly spellCheck={false} dir="ltr"
          autoComplete="off" onFocus={event => event.currentTarget.select()} />
      </label>
      <p role="status">{t.once}</p>
      <div className="cw-row cw-between">
        <Deadline locale={locale} stamp={code.expires_at} />
        <Action onClick={hide}>{t.hideCode}</Action>
      </div>
    </> : <>
      <Lifetime hours={hours} change={setHours} invite />
      <div><Action primary onClick={async () => {
        setLost(false);
        const deadline = new Date(Date.now() + hours * 3600000).toISOString();
        const response = await run({ kind: "snapshot.issue", target: {}, condition: null,
          input: { expires_at: hours === 24 ? null : deadline } });
        const result = issuedCode.safeParse(response);
        if (result.success) onIssued({ ...result.data, expires_at: deadline });
        else setLost(true);
      }}>{t.issue}</Action></div>
      {lost && <Fault>{t.lostCode}</Fault>}
    </>}
  </section>;
}

function Apply({ refresh }: { refresh: () => void }) {
  const { t, run } = useShare();
  const [value, setValue] = useState("");
  const valid = InvitationCode.safeParse(value).success;
  return <section className="cw-inset cw-stack">
    <label className="cw-field">{t.code}
      <input type="password" dir="ltr" autoComplete="off" autoCapitalize="none" spellCheck={false}
        value={value} onChange={e => setValue(e.currentTarget.value.trim())} />
    </label>
    {value && !valid && <Fault>{t.codeError}</Fault>}
    <p className="cw-muted">{t.applyHint}</p>
    <div><Action primary disabled={!valid} onClick={async () => {
      const invitation_code = value;
      setValue("");
      if (await run({ kind: "snapshot.apply", target: {}, condition: null, input: { invitation_code } })) refresh();
    }}>{t.apply}</Action></div>
  </section>;
}

type Code = z.infer<typeof issuedCode> & { expires_at: string };
export function Requests({ application, invitation, compose }: {
  application?: string; invitation?: string; compose?: (application: string) => void;
}) {
  const { client, run, t, locale } = useShare();
  const mine = useLocated("/snapshot-applications", applications, application, (row, id) => row.application_ref === id);
  const sent = useLocated("/snapshot-invitations", invitations, invitation, (row, id) => row.invitation_id === id);
  const [code, setCode] = useState<Code | null>(null);
  const issued = code && sent.data?.items.find(row => row.invitation_id === code.invitation_id);
  const states = { issued: t.issuedState, pending: t.pending, created: t.created, closed: t.closed, expired: t.expired };
  return <>
    <div className="grid min-w-0 gap-4 lg:grid-cols-2">
      {client.can("snapshot.issue") && <Issue hide={() => setCode(null)}
        code={sent.failed || (issued && issued.state !== "issued") ? null : code}
        onIssued={value => { setCode(value); sent.reload(); }} />}
      {client.can("snapshot.apply") && <Apply refresh={mine.reload} />}
    </div>
    <section className="cw-stack">
      <h3>{t.applications}</h3>
      <ReadState query={mine} empty={t.noApplications} />
      {mine.data?.items.map(item => <article className="cw-inset cw-stack" key={item.application_ref + "/" + item.Y}>
        <div className="cw-row cw-between">
          {item.applicant && <PersonName person={item.applicant} />}<span className="cw-badge">{states[item.state]}</span>
        </div>
        <bdi className="cw-code">{item.application_ref}</bdi>
        <Deadline locale={locale} stamp={item.expires_at} />
        {item.state === "pending" && item.allowed.includes("snapshot.withdraw") && client.can("snapshot.withdraw") &&
          <Confirm label={t.withdrawRequest} details={<p>{t.closeImpact}</p>} disabled={mine.checking} onConfirm={async () => {
            const result = await run({ kind: "snapshot.withdraw", target: { application_ref: item.application_ref },
              condition: item.Y, input: {} });
            if (result) mine.reload();
            return result;
          }} />}
      </article>)}
      <Pager page={mine} />
    </section>
    <section className="cw-stack">
      <h3>{t.invitations}</h3>
      <ReadState query={sent} empty={t.noInvites} />
      {sent.data?.items.map(item => <article className="cw-inset cw-stack" key={item.invitation_id + "/" + item.Y}>
        <div className="cw-row cw-between">
          <bdi className="cw-code">{item.invitation_id}</bdi><span className="cw-badge">{states[item.state]}</span>
        </div>
        {item.applicant && <PersonName person={item.applicant} />}
        <Deadline locale={locale} stamp={item.expires_at} />
        <div className="cw-row">
          {compose && item.application_ref && item.state === "pending" && item.allowed.includes("snapshot.preview")
            && readable(item.expires_at) && <Action primary onClick={() => compose(item.application_ref!)}>{t.sendExcerpt}</Action>}
          {item.allowed.includes("snapshot.close") && client.can("snapshot.close") &&
            <Confirm label={t.closeInvitation} details={<p>{t.closeImpact}</p>} disabled={sent.checking} onConfirm={async () => {
              const result = await run({ kind: "snapshot.close", target: { invitation_id: item.invitation_id },
                condition: item.Y, input: {} });
              if (result) {
                if (item.invitation_id === code?.invitation_id) setCode(null);
                sent.reload();
              }
              return result;
            }} />}
        </div>
      </article>)}
      <Pager page={sent} />
    </section>
  </>;
}
