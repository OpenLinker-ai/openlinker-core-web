import { useState } from "react";
import { z } from "zod";
import { ID, Stamp } from "@/lib/collaboration/contract";
import { sameValue } from "@/lib/collaboration/extensions/parts";
import { materialSchema, validMaterials } from "./bytes";
import { Audience } from "./audience";
import { Materials, readMaterial } from "./material-view";
import { SendReview } from "./send-review";
import { message, sender, sentTurn, validPreview, type Preview, type Scope } from "./session-contract";
import {
  Action, Confirm, Deadline, Fault, focusReturn, listSchema, Pager, part, PersonName, readable, ReadState,
  Screen, unique, useExpiredAt, usePage, useResource, useShare,
} from "./shared";

const allowed = z.array(z.enum(["proposal.withdraw", "proposal.decline", "proposal.preview", "proposal.adopt"]))
  .refine(kinds => unique(kinds, kind => kind));
const rowSchema = z.strictObject({
  session_id: z.uuid(), proposal_id: z.uuid(), member_id: z.uuid(), kind: z.literal("files"),
  revision: z.literal("Q1"), expires_at: Stamp, allowed,
});
const detailSchema = rowSchema.extend({
  text: message, purpose: z.literal("session_input"), audience_ref: ID,
  files: z.array(materialSchema).min(1).max(3).refine(validMaterials),
});
type Row = z.infer<typeof rowSchema>;
type Detail = z.infer<typeof detailSchema>;
const pageSchema = listSchema(rowSchema, row => row.proposal_id);

function authorOf(scope: Scope, item: Row) {
  if (item.session_id !== scope.session_id || !readable(item.expires_at) || (scope.role !== "owner"
    && (scope.role !== "proposer" || scope.member_id !== item.member_id))) return null;
  return scope.members.find(person => person.member_id === item.member_id && person.role === "proposer");
}

function disposition(scope: Scope, item: Row) {
  return scope.role === "owner" ? "proposal.decline" :
    scope.role === "proposer" && item.member_id === scope.member_id ? "proposal.withdraw" : null;
}

function CloseProposal({ scope, item, close, disabled }: {
  scope: Scope; item: Row; close: () => void; disabled?: boolean;
}) {
  const { client, run, t } = useShare();
  const kind = disposition(scope, item);
  if (!kind || !client.can(kind) || !item.allowed.includes(kind)) return null;
  return <Confirm disabled={disabled} label={kind === "proposal.withdraw" ? t.withdrawFiles : t.declineFiles}
    details={<p>{t.noRun}</p>} onConfirm={async () => {
      const result = await run({ kind, condition: item.revision, target: {
        session_id: scope.session_id, proposal_id: item.proposal_id,
      }, input: {} });
      if (result) close();
      return result;
    }} />;
}

function ProposalRow({ scope, item, open, reload }: {
  scope: Scope; item: Row; open: (id: string) => void; reload: () => void;
}) {
  const { t, locale } = useShare();
  const expired = useExpiredAt(item.expires_at);
  const author = authorOf(scope, item);
  if (!author || expired) return null;
  return <li className="cw-strip cw-stack">
    <div className="cw-row cw-between">
      <PersonName person={author} />
      <Deadline stamp={item.expires_at} locale={locale} />
    </div>
    <div className="cw-row">
      <Action onClick={() => open(item.proposal_id)}>{t.reviewFiles}</Action>
      <CloseProposal scope={scope} item={item} close={reload} />
    </div>
  </li>;
}

export function FileProposals({ scope, open }: { scope: Scope; open: (id: string) => void }) {
  const { t } = useShare();
  const query = usePage("/sessions/" + part(scope.session_id) + "/file-proposals", pageSchema);
  return <section className="cw-stack">
    <h3>{t.filesTitle}</h3>
    <ReadState query={query} empty={t.noProposals} />
    {query.data && <ul>{query.data.items.map(item => <ProposalRow key={item.proposal_id} item={item}
      scope={scope} open={open} reload={query.reload} />)}</ul>}
    <Pager page={query} />
  </section>;
}

type Review = { detail: Detail; revision: string; reply: Preview };
function ReviewProposal({ scope, item, back, confirmed, checking, reload, active }: {
  scope: Scope; item: Detail; back: () => void; confirmed: (id: string) => void;
  checking: boolean; reload: () => void; active: boolean;
}) {
  const { client, locale, run, t, busy } = useShare();
  const [review, setReview] = useState<Review | null>(null);
  const [failed, setFailed] = useState(false);
  const expired = useExpiredAt(item.expires_at);
  const fileExpired = useExpiredAt(item.files.map(file => file.expires_at).sort((a, b) => Date.parse(a) - Date.parse(b))[0]);
  const author = authorOf(scope, item);
  const target = { session_id: scope.session_id, proposal_id: item.proposal_id };
  const contents = useResource(expired || fileExpired || !author ? null : JSON.stringify(item.files), async signal => {
    const ordered = [];
    for (const file of item.files) {
      ordered.push(await readMaterial(client, scope.session_id, file.file_ref, signal, file));
    }
    if (!validMaterials(ordered.map(file => file.material))) throw Error("changed_file");
    return ordered;
  });
  const keys = contents.data?.map(file => file.material);
  const ready = Boolean(keys?.length && validMaterials(keys) && validMaterials(item.files));
  const allowed = active && scope.role === "owner" && scope.members.length > 0 && scope.state === "sealed" && scope.proposal_files
    && client.can("proposal.preview") && client.can("proposal.adopt")
    && item.allowed.includes("proposal.preview") && item.allowed.includes("proposal.adopt");
  const waiting = checking || contents.checking;
  async function preview() {
    if (!ready || !allowed || waiting || !author || !readable(item.expires_at)) return;
    setFailed(false);
    const response = await run({ kind: "proposal.preview", target, condition: item.revision, input: {} });
    const reply = sender.safeParse(response).data;
    if (reply && validPreview(scope, reply, item.text, item.files)) {
      setReview({ reply, detail: item, revision: scope.revision });
    } else { setFailed(true); reload(); }
  }
  if (!author || expired || fileExpired) return <div className="cw-stack">
    <Fault>{t.changed}</Fault><div><Action onClick={back}>{t.back}</Action></div>
  </div>;
  if (review) return <SendReview reply={review.reply} scope={scope} text={item.text} files={item.files}
    checking={waiting} current={allowed && ready && scope.revision === review.revision && sameValue(item, review.detail)}
    back={() => { setReview(null); focusReturn("adopt-preview"); }}
    submit={async () => {
      if (!readable(item.expires_at) || !ready) { setReview(null); setFailed(true); return; }
      const result = await run({ kind: "proposal.adopt", target, condition: item.revision, input: { preview_ref: review.reply.preview_ref } });
      const turn = sentTurn.safeParse(result).data;
      setReview(null);
      if (turn && turn.session_id === scope.session_id) confirmed(turn.turn_id);
      else { setFailed(true); reload(); }
    }}>
    <div className="cw-row">{t.proposer} <PersonName person={author} /></div>
    {contents.data && <Materials files={contents.data} />}
  </SendReview>;
  return <Screen title={t.reviewFiles} back={() => { if (!busy) back(); }}>
    <div className="cw-row cw-between">
      <PersonName person={author} />
      <Deadline locale={locale} stamp={item.expires_at} />
    </div>
    <p className="cw-inset cw-plain" dir="auto">{item.text}</p>
    <ReadState query={contents} />
    {contents.data && <Materials files={contents.data} />}
    <Audience scope={scope} />
    <p>{t.purpose} · {t.inputOnly}</p>
    <p className="cw-muted">{t.retention}</p>
    {failed && <Fault>{t.invalidPreview}</Fault>}
    <div className="cw-row">
      {allowed && <Action primary focusKey="adopt-preview" disabled={!ready || waiting} onClick={preview}>{t.previewAdopt}</Action>}
      <CloseProposal scope={scope} item={item} close={back} disabled={checking} />
      <Action onClick={back}>{t.back}</Action>
    </div>
  </Screen>;
}

export function FileProposal({ scope, id, back, confirmed, checking, active }: {
  scope: Scope; id: string; back: () => void; confirmed: (id: string) => void; checking: boolean; active: boolean;
}) {
  const { client, t } = useShare();
  const query = useResource(scope.session_id + "/" + id + "/" + scope.revision, async signal => {
    const item = detailSchema.parse(await client.read(
      "/sessions/" + part(scope.session_id) + "/file-proposals/" + part(id), signal));
    if (item.proposal_id !== id || item.audience_ref !== scope.audience_ref || !authorOf(scope, item)) throw Error("wrong_proposal");
    return item;
  });
  if (!query.data) return <>
    <ReadState query={query} />
    <div><Action onClick={back}>{t.back}</Action></div>
  </>;
  return <ReviewProposal item={query.data} scope={scope} back={back} confirmed={confirmed}
    checking={checking || query.checking} reload={query.reload} active={active} />;
}
