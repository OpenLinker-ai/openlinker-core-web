import { useId, useState } from "react";
import { useRead } from "@/components/collaboration/context";
import { Members, RosterEvent, Rosters, Statistics, Transitions, type Roster } from "@/lib/collaboration/extensions/automation/rosters";
import { clean, Uuid } from "@/lib/collaboration/extensions/automation/shared";
import { Button, Confirm, Field, Pager, Status, Time, useAutomation, usePage } from "./shared";

function CreateRoster({ close }: { close: () => void }) {
  const { copy, run } = useAutomation();
  const [name, setName] = useState("");
  const normalized = clean(name, 120);
  async function save() {
    if (normalized && await run({ kind: "roster.create", target: {}, condition: null, input: { name: normalized } })) close();
  }
  return <div className="cw-inset cw-stack">
    <Field required label={copy.rosterName} value={name} set={setName}
      invalid={name && !normalized ? copy.invalidText : undefined} />
    <div className="cw-row">
      <Button primary disabled={!normalized} onClick={save}>{copy.createRoster}</Button>
      <Button onClick={close}>{copy.cancel}</Button>
    </div>
  </div>;
}

function InvitePerson({ roster }: { roster: Roster }) {
  const { copy, run, caps } = useAutomation();
  const [open, setOpen] = useState(false);
  const [account, setAccount] = useState("");
  const id = account.trim();
  const valid = Uuid.safeParse(id).success && caps.account_ref !== id;
  function close() {
    setAccount("");
    setOpen(false);
  }
  async function send() {
    if (valid && await run({
      kind: "roster.invite", target: { roster_id: roster.roster_id }, input: { account_ref: id }, condition: roster.revision,
    })) close();
  }
  if (!open) return <div><Button primary onClick={() => setOpen(true)}>{copy.invitePerson}</Button></div>;
  return <div className="cw-inset cw-stack">
    <Field required label={copy.accountRef} value={account} set={setAccount}
      invalid={account && !valid ? copy.invalidAccountRef : undefined} />
    <div className="cw-row">
      <Button primary disabled={!valid} onClick={send}>{copy.sendInvitation}</Button>
      <Button onClick={close}>{copy.cancel}</Button>
    </div>
  </div>;
}

function MonthlyStats({ path }: { path: string }) {
  const { copy } = useAutomation();
  const query = useRead(path + "/stats", Statistics);
  const row = query.data;
  if (!row) return <Status query={query} />;
  return <div className="cw-inset cw-row cw-between">
    <span>{copy.gapBand} · {row.month}</span>
    <strong>{row.status === "published" ? row.gap_band : copy.insufficient}</strong>
  </div>;
}

type Change = (kind: string, id?: string) => Promise<unknown>;
function Directory({ roster, change }: { roster: Roster; change: Change }) {
  const { copy, can } = useAutomation();
  const path = "/rosters/" + encodeURIComponent(roster.roster_id);
  const members = usePage(path + "/members", Members);
  const manager = roster.role === "manager";
  const rows = members.data?.items.filter(row => manager || row.role !== "invited");
  return <div className="cw-stack">
    {manager && can("roster.invite") && <InvitePerson roster={roster} />}
    <div className="cw-row cw-between">
      <h4>{copy.rosterMembers}</h4>
      <Button onClick={members.reload}>{copy.refresh}</Button>
    </div>
    <Status query={members} empty={copy.empty} />
    {rows?.map(person => {
      const invited = person.role === "invited";
      const name = person.display_name || person.account_ref;
      const target = person.membership_id;
      return <section key={target} className="cw-strip cw-stack">
        <div className="cw-row cw-between">
          <div>
            <strong><bdi>{name}</bdi></strong>
            {person.display_name && <div className="cw-code">{person.account_ref}</div>}
          </div>
          <span className="cw-badge">{copy[person.role]}</span>
        </div>
        {manager && target !== roster.membership_id && person.role !== "manager" && <div className="cw-row">
          {!invited && can("roster.transfer") && <Confirm label={copy.transfer} action={copy.confirmTransfer}
            onConfirm={() => change("roster.transfer", target)}>
            <strong><bdi>{name}</bdi> · {person.account_ref}</strong>
            <p>{copy.transferImpact}</p>
          </Confirm>}
          {can("roster.remove") && <Confirm danger label={invited ? copy.revokeRoster : copy.removePerson}
            action={invited ? copy.confirmRevokeRoster : copy.confirmRemove} onConfirm={() => change("roster.remove", target)}>
            <strong><bdi>{name}</bdi> · {person.account_ref}</strong>
            {!invited && <p>{copy.rosterScope}</p>}
          </Confirm>}
        </div>}
      </section>;
    })}
    <Pager query={members} />
    {manager && <MonthlyStats path={path} />}
    {manager && can("roster.close") && <Confirm danger label={copy.closeRoster} action={copy.confirmCloseRoster}
      onConfirm={() => change("roster.close")}>
      <strong><bdi>{roster.name}</bdi></strong><p>{copy.closeRosterImpact}</p>
    </Confirm>}
    {!manager && can("roster.leave") && <Confirm danger label={copy.leaveRoster} action={copy.leaveConfirm}
      onConfirm={() => change("roster.leave", roster.membership_id)}>
      <strong><bdi>{roster.name}</bdi></strong><p>{copy.rosterScope}</p>
    </Confirm>}
  </div>;
}

function RosterDetails({ roster, onChange }: { roster: Roster; onChange: (ref: string | null) => void }) {
  const { copy, run, can } = useAutomation();
  async function change(kind: string, membership?: string) {
    if (!can(kind)) return null;
    const target: Record<string, string> = { roster_id: roster.roster_id };
    if (membership) target.membership_id = membership;
    const result = await run({ kind, target, condition: roster.revision, input: {} });
    if (result) onChange(typeof result.event_ref === "string" ? result.event_ref : null);
    return result;
  }
  return roster.role === "invited" ? <div className="cw-row">
    {can("roster.accept") && <Button primary onClick={() => change("roster.accept", roster.membership_id)}>{copy.joinRoster}</Button>}
    {can("roster.leave") && <Confirm label={copy.declineRoster} action={copy.confirmDecline}
      onConfirm={() => change("roster.leave", roster.membership_id)}><strong><bdi>{roster.name}</bdi></strong></Confirm>}
  </div> : <Directory roster={roster} change={change} />;
}

function EventDetails({ reference }: { reference: string }) {
  const { copy } = useAutomation();
  const query = useRead("/roster-events/" + encodeURIComponent(reference), RosterEvent);
  const row = query.data;
  if (!row) return <Status query={query} />;
  if (row.event_ref !== reference) return <Status query={{ state: "retryable", reload: query.reload }} />;
  const event = {
    leave: copy.rosterLeft, remove: copy.rosterRemoved, close: copy.rosterClosed,
    disabled: copy.rosterDisabled, expired: copy.rosterExpired,
  };
  return <div className="cw-row" role="status">
    <strong>{event[row.kind]}</strong>
    <span className="cw-badge">{copy[row.status]}</span>
    <Time value={row.at} />
    <Button onClick={query.reload}>{copy.refresh}</Button>
  </div>;
}

function EventReference({ reference, at }: { reference: string; at?: string }) {
  const { copy } = useAutomation();
  const [open, setOpen] = useState(false);
  const id = useId();
  if (!Uuid.safeParse(reference).success) return <span className="cw-mark">{copy.unverified}</span>;
  return <div className="cw-stack">
    <div><Button label={copy.verifyRosterEvent + " · " + reference} expanded={open} controls={id}
      onClick={() => setOpen(!open)}><span className="cw-code">{reference}</span></Button></div>
    {!open && at && <Time value={at} />}
    <div id={id} hidden={!open}>{open && <EventDetails reference={reference} />}</div>
  </div>;
}

function EventLookup({ close }: { close: () => void }) {
  const { copy } = useAutomation();
  const [value, setValue] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const reference = value.trim().toLowerCase();
  const valid = Uuid.safeParse(reference).success;
  return <div className="cw-inset cw-stack">
    <Field required label={copy.rosterEvent} value={value} set={next => { setValue(next); setSubmitted(false); }}
      invalid={value && !valid ? copy.invalidRosterEvent : undefined} />
    <div className="cw-row">
      <Button primary disabled={!valid || submitted} onClick={() => setSubmitted(true)}>{copy.verifyRosterEvent}</Button>
      <Button onClick={close}>{copy.close}</Button>
    </div>
    {submitted && valid && <EventDetails reference={reference} />}
  </div>;
}

export function RosterPanel({ initialId }: { initialId?: string } = {}) {
  const { copy, caps, can } = useAutomation();
  const [selected, setSelected] = useState<string | null>(initialId ?? null);
  const [reference, setReference] = useState<string | null>(null);
  const query = usePage("/rosters?view=mine", Rosters);
  function changed(ref: string | null) {
    setReference(ref);
    setSelected(null);
  }
  return <div className="cw-stack">
    <div className="cw-row cw-between">
      <div>{copy.account}<div className="cw-code">{caps.account_ref}</div></div>
      <div className="cw-row">
        {can("roster.create") && selected !== "new" && <Button primary onClick={() => setSelected("new")}>{copy.newRoster}</Button>}
        {selected !== "find" && <Button onClick={() => setSelected("find")}>{copy.findRosterEvent}</Button>}
        <Button onClick={query.reload}>{copy.refresh}</Button>
      </div>
    </div>
    <p className="cw-muted">{copy.rosterScope}</p>
    {reference && <div className="cw-inset cw-stack">
      <div className="cw-row cw-between">
        <span role="status">{copy.rosterEvent}</span>
        <Button onClick={() => setReference(null)}>{copy.close}</Button>
      </div>
      <EventReference key={reference} reference={reference} />
    </div>}
    {selected === "find" && <EventLookup close={() => setSelected(null)} />}
    {selected === "new" && can("roster.create") && <CreateRoster close={() => setSelected(null)} />}
    <Status query={query} empty={copy.noRosters} />
    {query.data?.items.map(row => {
      const expanded = row.roster_id === selected;
      return <div className="cw-stack cw-strip" key={row.roster_id}>
        <div className="cw-row cw-between">
          <Button expanded={expanded} onClick={() => setSelected(expanded ? null : row.roster_id)}>{row.name}</Button>
          <span className="cw-badge">{copy[row.role]}</span>
        </div>
        {expanded && <RosterDetails key={row.membership_id + row.revision + row.role} roster={row} onChange={changed} />}
      </div>;
    })}
    <Pager query={query} />
  </div>;
}

const groups = ["needs_check", "holder_action", "valid", "ended"] as const;
export function TransitionPanel() {
  const { copy, has } = useAutomation();
  const query = usePage("/my/transition", Transitions);
  return <div className="cw-stack">
    <div className="cw-row cw-between">
      <p className="cw-muted">{copy.transitionHint}</p>
      <Button onClick={query.reload}>{copy.refresh}</Button>
    </div>
    <Status query={query} empty={copy.empty} />
    {groups.map(group => {
      const rows = query.data?.items.filter(row => row.status === group);
      if (!rows?.length) return null;
      return <section key={group} className="cw-inset cw-stack">
        <h4>{copy[group]}</h4>
        {rows.map(row => <div className="cw-strip cw-stack" key={row.category + ":" + row.reference}>
          <div className="cw-row cw-between">
            <strong>{copy[row.category]}</strong>
            <span>{copy.responsible} · {copy[row.responsible]}</span>
          </div>
          {row.category === "roster" && group === "ended" && has("rosters")
            ? <EventReference reference={row.reference} at={row.at} />
            : <><span className="cw-code">{row.reference}</span><Time value={row.at} /></>}
        </div>)}
      </section>;
    })}
    <Pager query={query} />
  </div>;
}
