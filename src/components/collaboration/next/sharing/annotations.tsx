import { useState } from "react";
import { Deliveries, ID, ItemsPage } from "@/lib/collaboration/contract";
import { Action, Confirm, Fault, Pager, part, ReadState, usePage, useResource, useShare, withCursor } from "./shared";
import { locate, type Location, type Versions } from "./annotation-contract";
import { Passage, Selection } from "./selection";
import type { Range } from "./coordinates";

function ItemPicker({ open }: { open: (item: string) => void }) {
  const { t } = useShare();
  const page = usePage("/items?view=mine", ItemsPage, true);
  const rows = page.data?.items.flatMap(item => "title" in item && !item.frozen ? [item] : []);
  return <>
    <h3>{t.tier}</h3>
    <ReadState query={page} />
    {rows && !rows.length && <p className="cw-muted">{t.noItems}</p>}
    {rows?.map(row => <div key={row.item_id} className="cw-strip cw-row cw-between">
      <bdi>{row.title}</bdi>
      <Action onClick={() => open(row.item_id)}>{row.item_code}</Action>
    </div>)}
    <Pager page={page} />
  </>;
}

function IdentityActions({ item, location, reload, checking }: {
  item: string; location: Location; reload: () => void; checking: boolean;
}) {
  const { run, t, busy } = useShare();
  const { row, same, source, target } = location;
  const choices = same ? row.acting.anchor : row.acting.place;
  const [actingRef, choose] = useState(choices.length === 1 ? choices[0].acting_ref : "");
  const [selected, select] = useState<Range | null>(null);
  const [conflict, setConflict] = useState(false);
  const actor = choices.find(identity => identity.acting_ref === actingRef);
  const blocked = !actor || checking;
  async function write(disposition: "placed" | "removed" | "unresolved") {
    const selection = disposition === "placed" && selected
      ? { field: "evidence", criterion_id: row.criterion_id, ...selected } : null;
    if (!actor || blocked || (!selection && disposition === "placed")) return null;
    const input = { acting_ref: actor.acting_ref, selection };
    const subject = { item_id: item, delivery_id: row.delivery_id };
    const result = await run(same ? {
      kind: "annotation.anchor", condition: row.C, target: { ...subject, comment_id: row.comment_id }, input,
    } : {
      kind: "annotation.place", condition: row.C, target: { ...subject, anchor_id: row.anchor_id! },
      input: { ...input, mapping_revision: row.mapping_revision, disposition },
    });
    setConflict(!result);
    select(null);
    if (choices.length > 1) choose("");
    reload();
    return result;
  }
  return <fieldset className="cw-stack min-w-0" disabled={busy}>
    <Selection text={same ? source : target} label={same ? t.sourceEvidence : t.targetEvidence}
      selected={selected} choose={select} />
    {choices.length > 1 ? <label className="cw-field">{t.actingAs}
      <select value={actingRef} onChange={e => choose(e.currentTarget.value)}>
        <option value="">{t.choose}</option>
        {choices.map(identity => <option key={identity.acting_ref} value={identity.acting_ref}>{t[identity.role]}</option>)}
      </select>
    </label> : actor && <p>{t.actingAs} · <strong>{t[actor.role]}</strong></p>}
    <p className="cw-muted">{same ? t.anchorHint : t.noDecision}</p>
    {conflict && <Fault>{t.changed}</Fault>}
    <div className="cw-row">
      <Action primary disabled={blocked || !selected} onClick={() => write("placed")}>{same ? t.anchor : t.save}</Action>
      {!same && <>
        <Confirm key={"removed/" + actingRef} label={t.removeLocation} disabled={blocked}
          details={<p>{t.noDecision}</p>} onConfirm={() => write("removed")} />
        <Confirm key={"unresolved/" + actingRef} label={t.clearLocation} disabled={blocked}
          details={<p>{t.noDecision}</p>} onConfirm={() => write("unresolved")} />
      </>}
    </div>
  </fieldset>;
}

function Annotation({ item, location, checking, reload }: {
  item: string; location: Location; checking: boolean; reload: () => void;
}) {
  const { t, client } = useShare();
  const { row, same, source, target } = location;
  const edit = same ? row.acting.anchor.length > 0 && client.can("annotation.anchor")
    : row.acting.place.length > 0 && client.can("annotation.place");
  return <article className="cw-panel cw-stack">
    <div className="cw-row cw-between">
      <h4 dir="auto" className="cw-plain">{location.criterion}</h4>
      <span className="cw-badge">{t[row.disposition]}</span>
    </div>
    <blockquote className="cw-plain" dir="auto">{location.text}</blockquote>
    {(!same || !edit) && <div className="cw-inset cw-stack">
      <strong>{t.sourceEvidence} · {row.source_revision}</strong>
      <Passage text={source} selected={row.source_selection} />
    </div>}
    {!same && (row.selection || !edit) && <div className="cw-inset cw-stack">
      <strong>{t.targetEvidence} · {row.target_revision}</strong>
      <Passage text={target} selected={row.selection} />
    </div>}
    {edit && <IdentityActions item={item} location={location} checking={checking} reload={reload} />}
  </article>;
}

function Locations({ path, versions }: { path: string; versions: Versions }) {
  const { t, client } = useShare();
  const { source, delivery, item } = versions;
  const [cursors, move] = useState<string[]>([]);
  const url = withCursor(path + "/" + part(delivery) + "/annotations"
    + (source === delivery ? "" : "?source_delivery_id=" + part(source)), cursors.at(-1));
  const page = useResource(url, signal => locate(client, signal, versions, path, url));
  const next = page.data?.next_cursor;
  return <>
    <ReadState query={page} empty={t.noComments} />
    {page.data && page.data.items.length > 0 && <h3>{source === delivery
      ? t.version + " " + page.data.to
      : t.sourceVersion + " " + page.data.from + " → " + t.targetVersion + " " + page.data.to}</h3>}
    {page.data?.items.map(location => <Annotation key={JSON.stringify(location.row)} item={item}
      location={location} checking={page.checking} reload={page.reload} />)}
    <Pager page={{
      previous: cursors.length ? () => move(cursors.slice(0, -1)) : null,
      next: next && !cursors.includes(next) ? () => move([...cursors, next]) : null,
    }} />
  </>;
}

function VersionsPicker({ item, initial }: { item: string; initial: Record<string, string> }) {
  const { t } = useShare();
  const path = "/items/" + part(item) + "/deliveries";
  const history = usePage(path, Deliveries, true);
  const [delivery, chooseTarget] = useState(initial.delivery_id ?? "");
  const [earlier, chooseSource] = useState(initial.source_delivery_id ?? "");
  const [chosenVersion, setVersion] = useState(0);
  const editions = history.data?.items.filter(row => !row.item_id || row.item_id === item) ?? [];
  const target = editions.find(row => row.delivery_id === delivery);
  const number = target?.version ?? chosenVersion;
  const source = earlier || delivery;
  return <>
    <ReadState query={history} empty={t.noVersions} />
    {history.data && <div className="grid min-w-0 gap-3 sm:grid-cols-2">
      <label className="cw-field">{t.targetVersion}
        <select value={delivery} onChange={e => {
          const next = e.currentTarget.value;
          chooseTarget(next); chooseSource("");
          setVersion(editions.find(row => row.delivery_id === next)?.version ?? 0);
        }}>
          <option value="">{t.choose}</option>
          {delivery && !target && <option value={delivery}>{number || delivery}</option>}
          {editions.map(row => <option key={row.delivery_id} value={row.delivery_id}>{t.version} {row.version}</option>)}
        </select>
      </label>
      <label className="cw-field">{t.sourceVersion}
        <select value={earlier} disabled={!delivery} onChange={e => chooseSource(e.currentTarget.value)}>
          <option value="">{t.sameVersion}</option>
          {earlier && !editions.some(row => row.delivery_id === earlier) && <option value={earlier}>{earlier}</option>}
          {editions.filter(row => row.delivery_id !== delivery && (!number || row.version < number)).map(row =>
            <option key={row.delivery_id} value={row.delivery_id}>{t.version} {row.version}</option>)}
        </select>
      </label>
    </div>}
    <Pager page={history} />
    {delivery && <Locations key={delivery + "/" + source} path={path} versions={{ item, delivery, source }} />}
  </>;
}

export function Annotations({ target }: { target: Record<string, string> }) {
  const { t } = useShare();
  const [item, open] = useState<string | null>(null);
  const id = item ?? target.item_id;
  if (!id) return <ItemPicker open={open} />;
  if ([id, target.delivery_id, target.source_delivery_id].some(value => value && !ID.safeParse(value).success)) return <Fault />;
  return <>
    <div className="cw-row">
      <Action onClick={() => open("")}>{t.back}</Action>
      <bdi className="cw-code">{id}</bdi>
    </div>
    <VersionsPicker key={id} item={id} initial={item ? {} : target} />
  </>;
}
