import { useState } from "react";
import { HistoryNotice, useHistory, type History } from "@/components/collaboration/next/sharing/history";
import type { Scope } from "@/components/collaboration/next/sharing/session-contract";
import { messages } from "@/components/collaboration/next/sharing/messages";
import { InvitationCode, Invitations, type Member, type Session } from "@/lib/collaboration/extensions/automation/sessions";
import { Button, Check, Confirm, Field, Pager, Status, Time, statusName, useAutomation, useExpired, usePage } from "./shared";

function Application({ member }: { member: Extract<Member, { status: "applied" }> }) {
  const { copy, run, can } = useAutomation();
  const expired = useExpired(member.expires_at);
  return <div className="cw-strip cw-stack">
    <dl>
      <dt>{copy.role}</dt><dd>{copy[member.role]}</dd>
      <dt>{copy.reference}</dt><dd className="cw-code">{member.applicant_ref}</dd>
      {!expired && <><dt>{copy.checkCode}</dt><dd><strong>{member.check_code}</strong></dd></>}
      <dt>{copy.expires}</dt><dd>{expired ? copy.expired : <Time value={member.expires_at} />}</dd>
    </dl>
    {!expired && can("session.leave") && <Confirm label={copy.withdrawApplication} action={copy.confirmWithdrawal}
      onConfirm={() => run({ kind: "session.leave", condition: member.version, target: { member_id: member.member_id }, input: {} })}>
      <p>{member.applicant_ref} · {copy[member.role]}</p>
    </Confirm>}
  </div>;
}

export function Applications() {
  const { copy, run, can } = useAutomation();
  const query = usePage("/session-invitations", Invitations);
  const [token, setToken] = useState("");
  const value = token.trim().replace(/^#?(?:token=)?/, "");
  return <div className="cw-stack">
    {can("session.apply") && <div className="cw-row">
      <div className="cw-grow"><Field label={copy.joinToken} value={token} type="password" set={setToken}
        invalid={token && !InvitationCode.safeParse(value).success ? copy.untrustedCode : undefined} /></div>
      <Button disabled={!InvitationCode.safeParse(value).success}
        onClick={async () => {
          const result = await run({ kind: "session.apply", condition: null, target: {}, input: { token: value } });
          if (result) setToken("");
        }}>{copy.join}</Button>
    </div>}
    <Status query={query} />
    {Boolean(query.data?.items.length) && <div className="cw-inset cw-stack">
      <h3>{copy.applications}</h3>
      <p className="cw-muted">{copy.checkWithOwner}</p>
      {query.data?.items.map(m => <Application key={m.member_id} member={m} />)}
    </div>}
    <Pager query={query} />
  </div>;
}

export type FreshInvite = { memberId: string; previous: string; fragment: string };
type Membership = { session: Session; scope?: Scope; history: History };
function Invite({ session, onCode, scope, history }: Membership & { onCode: (code: FreshInvite) => void }) {
  const { copy, run, locale } = useAutomation();
  const [open, setOpen] = useState(false);
  const [consent, setConsent] = useState(false);
  const [role, setRole] = useState("observer");
  function close() {
    setOpen(false);
    setConsent(false);
  }
  if (!open) return <div><Button onClick={() => setOpen(true)}>{copy.inviteMember}</Button></div>;
  return <fieldset className="cw-inset">
    <legend>{copy.inviteMember}</legend>
    <label className="cw-field">{copy.role}
      <select value={role} onChange={e => { setRole(e.target.value); setConsent(false); }}>
        <option value="observer">{copy.observer}</option>
        <option value="proposer">{copy.proposer}</option>
      </select>
    </label>
    <HistoryNotice fixed={Boolean(scope)} history={history} />
    <Check value={consent} set={setConsent} label={scope ? messages[locale].consentBlank : copy.shareConsent} />
    <div className="cw-row">
      <Button primary disabled={!consent || (!scope && !history)} onClick={async () => {
        const result = await run({
          kind: "session.invite", target: { session_id: session.session_id }, condition: session.revision,
          input: { role, share_history: true },
        });
        if (typeof result?.member_id === "string") {
          onCode({ memberId: result.member_id, previous: session.revision, fragment: typeof result.fragment === "string" ? result.fragment : "" });
          close();
        }
      }}>{copy.issueInvite}</Button>
      <Button onClick={close}>{copy.cancel}</Button>
    </div>
  </fieldset>;
}

function MemberRow({ member, session, scope, history }: Membership & { member: Member }) {
  const { copy, can, run, locale } = useAutomation();
  const [verified, setVerified] = useState(false);
  const expired = useExpired(member.expires_at);
  const inactive = member.status !== "active" && expired;
  const target = { session_id: session.session_id, member_id: member.member_id };
  const condition = member.version;
  return <div className="cw-strip cw-stack">
    <div className="cw-row">
      <strong>{member.applicant_ref ?? copy.invited}</strong>
      <span className="cw-badge">{copy[member.role]}</span>
      <span className="cw-muted">{inactive ? copy.expired : statusName(copy, member.status)}</span>
      {member.expires_at && <span className="cw-muted">{copy.expires} <Time value={member.expires_at} /></span>}
    </div>
    {member.status === "applied" && !expired && session.state === "active" && can("session.confirm")
      && (!scope || (scope.state === "gathering" && scope.allowed.includes("session.confirm"))) && <>
      <dl>
        <dt>{copy.reference}</dt><dd>{member.applicant_ref}</dd>
        <dt>{copy.checkCode}</dt><dd><strong>{member.check_code}</strong></dd>
      </dl>
      <HistoryNotice fixed={Boolean(scope)} history={history} />
      <Check label={scope ? messages[locale].verifyBlank : copy.verified} value={verified} set={setVerified} />
      <div><Button primary disabled={!verified || (!scope && !history)} onClick={() => run({
        kind: "session.confirm", target, condition,
        input: { applicant_ref: member.applicant_ref, check_code: member.check_code, share_history: true },
      })}>{copy.confirmMember}</Button></div>
    </>}
    {!inactive && can("session.remove") && (!scope || scope.allowed.includes("session.remove")) && <Confirm danger
      label={member.status === "active" ? copy.removeMember : member.status === "applied" ? copy.decline : copy.revokeInvite}
      action={copy.confirmRemove} onConfirm={() => run({ kind: "session.remove", target, condition, input: {} })}>
      <strong>{member.applicant_ref ?? copy[member.role]}</strong>
      {member.status === "active" && <p>{copy.removeImpact}</p>}
    </Confirm>}
  </div>;
}

export function SessionMembers({ session, onCode, leave, scope }: {
  session: Session; onCode: (code: FreshInvite) => void; leave: () => void; scope?: Scope;
}) {
  const { copy, run, can } = useAutomation();
  const history = useHistory(session, !scope && session.role === "owner" && session.shareable && session.state === "active"
    && (can("session.invite") || can("session.confirm")));
  const basis = [session.revision, history?.turns, history?.files].join("/");
  if (session.member_id) {
    const memberId = session.member_id;
    return can("session.leave") && (!scope || scope.allowed.includes("session.leave"))
      ? <Confirm danger label={copy.leaveSession} action={copy.leaveConfirm} onConfirm={async () => {
      const result = await run({ kind: "session.leave", target: { member_id: memberId }, condition: "G3", input: {} });
      if (result) leave();
      return result;
    }}>{copy.leaveImpact}</Confirm> : null;
  }
  if (session.role !== "owner") return null;
  return <section className="cw-stack">
    <h3>{copy.members}</h3>
    {session.shareable ? session.state === "active" && can("session.invite")
      && (!scope || (scope.state === "gathering" && scope.allowed.includes("session.invite")))
      && <Invite key={basis} session={session} onCode={onCode} scope={scope} history={history} />
      : <p className="cw-muted">{copy.noLegacyShare}</p>}
    {session.members.map(member => <MemberRow key={member.member_id + member.version + basis}
      member={member} session={session} scope={scope} history={history} />)}
  </section>;
}
