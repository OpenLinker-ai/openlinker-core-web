import { useRef, useState } from "react";
import { z } from "zod";
import { useRead } from "@/components/collaboration/context";
import { FrozenItem, Item, Review, Round, type Audience, type Disclosure } from "@/lib/collaboration/contract";
import { deliveryPath } from "@/lib/collaboration/extensions/files";
import { Comments, normalized, type Comment } from "@/lib/collaboration/extensions/parts";
import { Check, DateStamp, ReadNotice, useExtension, usePages } from "./shared";

const Detail = z.union([Item, FrozenItem]);
const Body = z.union([Review, Round]);
type Props = { itemId: string; deliveryId: string; disclosure: Disclosure; item?: Item; audience?: Audience };
type Participant = Audience[number];
type Board = Props & { audience: Audience; present: Participant[]; mine: Participant[] };

function CommentsBoard({ itemId, deliveryId, disclosure, audience, present, mine }: Board) {
  const { t, allowed, active, busy, run } = useExtension();
  const base = deliveryPath(itemId, deliveryId);
  const pages = usePages(base + "/comments");
  const view = useRead(pages.url, Comments);
  const [actor, setActor] = useState(mine[0]?.term_id);
  const [criterion, setCriterion] = useState(disclosure.brief.criteria[0].id);
  const [reply, setReply] = useState<Comment | null>(null);
  const [text, setText] = useState("");
  const [mentions, setMentions] = useState<string[]>([]);
  const editor = useRef<HTMLTextAreaElement>(null);
  const writer = mine.find(row => row.term_id === actor);
  const mayWrite = writer && active("parts") && allowed("comment.create");
  const mayResolve = allowed("comment.resolve");
  const available = present.filter(row => !mine.some(self => self.person_ref === row.person_ref));
  const target = { item_id: itemId, delivery_id: deliveryId };
  const rows = view.data?.items ?? [];
  const criteria = disclosure.brief.criteria;
  const root = rows.find(row => row.comment_id === reply?.comment_id && !row.reply_to);
  const changed = reply && (root?.version !== reply.version || root.criterion_id !== reply.criterion_id || root.resolved);
  const message = normalized(text);
  const references = available.filter(row => mentions.includes(row.term_id)).map(row => row.term_id);
  const ready = !busy && !changed && message && mayWrite && references.length === mentions.length;
  function name(row: Participant) {
    return (disclosure.display?.[row.person_ref] || row.person_ref) + " · " + row.slot;
  }
  function reset() {
    setText("");
    setReply(null);
    setMentions([]);
  }
  async function send() {
    if (!ready) return;
    const result = await run({
      kind: "comment.create", target, condition: "C" + (reply?.version ?? 0),
      input: {
        actor_term: actor, criterion_id: reply?.criterion_id ?? criterion,
        reply_to: reply?.comment_id ?? null, text: message, mentions: references,
      },
    });
    if (result) reset();
  }
  function entry(row: Comment) {
    const author = audience.find(person => person.term_id === row.author_term);
    const resolveAs = mine.find(person => person.term_id === row.author_term) ?? mine.find(person => person.slot === "L");
    const open = !row.reply_to && !row.resolved;
    const parent = rows.find(other => other.comment_id === row.reply_to);
    const context = row.criterion_id + " · " + (author ? name(author) : t.unknownName) + " · " + row.comment_id;
    return <article className="cw-strip cw-stack" key={row.comment_id} aria-label={context}>
      <header className="cw-row">
        <strong>{row.criterion_id} · {criteria.find(c => c.id === row.criterion_id)?.text}</strong>
        <span>{author ? name(author) : t.unknownName}</span>
        <span className="cw-muted"><DateStamp value={row.created_at} /></span>
        {row.resolved && <span className="cw-badge">{t.resolved}</span>}
      </header>
      {row.reply_to && <span className="cw-muted">{parent ? t.reply : t.replyFrom}
        {!parent && <> · <span className="cw-code">{row.reply_to}</span></>}
      </span>}
      <p className="cw-plain">{row.text}</p>
      <div className="cw-row">
        {present.filter(person => row.mentions.includes(person.term_id)).map(person =>
          <span className="cw-badge" key={person.term_id}>@{name(person)}</span>)}
        {open && mayWrite && <button type="button" aria-label={t.reply + " · " + context} className="cw-link" disabled={busy} onClick={() => {
          setReply(row);
          editor.current?.focus();
        }}>{t.reply}</button>}
        {open && mayResolve && row.can_resolve && resolveAs && <button type="button" aria-label={t.resolve + " · " + context} className="cw-button" disabled={busy}
          onClick={() => void run({
            kind: "comment.resolve", target: { ...target, comment_id: row.comment_id },
            condition: "C" + row.version, input: { actor_term: resolveAs.term_id },
          })}>{t.resolve}</button>}
      </div>
    </article>;
  }
  const invalid = rows.some(row => !criteria.some(c => c.id === row.criterion_id)
    || !audience.some(person => person.term_id === row.author_term)
    || rows.some(parent => parent.comment_id === row.reply_to && (parent.reply_to || parent.criterion_id !== row.criterion_id)));
  const byThread = rows.filter(row => !rows.some(parent => parent.comment_id === row.reply_to))
    .flatMap(row => [row, ...rows.filter(child => child.reply_to === row.comment_id)]);
  return <section className="cw-stack cw-inset" aria-label={t.discussion}>
    <div className="cw-row cw-between">
      <h3>{t.discussion}</h3>
      <button type="button" className="cw-link" onClick={view.reload}>{t.refresh}</button>
    </div>
    {!view.data || invalid ? <><ReadNotice view={view} changed={invalid} />{pages.navigation()}</> : <>
      {byThread.length ? byThread.map(entry) : <p className="cw-muted">{t.noComments}</p>}
      {pages.navigation(view.data.next_cursor)}
      {mayWrite ? <fieldset disabled={busy}>
        <legend>{reply ? t.replyTo : t.addComment}</legend>
        {mine.length > 1 && <label className="cw-field">{t.actor}
          <select value={actor} onChange={e => setActor(e.target.value)}>
            {mine.map(row => <option key={row.term_id} value={row.term_id}>{name(row)}</option>)}
          </select>
        </label>}
        {reply ? <div className="cw-row">
          <strong>{reply.criterion_id}</strong><span className="cw-plain cw-grow">{reply.text}</span>
          <button type="button" className="cw-button" onClick={() => setReply(null)}>{t.cancelReply}</button>
        </div> : <label className="cw-field">{t.criterion}
          <select value={criterion} onChange={e => setCriterion(e.target.value)}>
            {criteria.map(row => <option key={row.id} value={row.id}>{row.id} · {row.text}</option>)}
          </select>
        </label>}
        <label className="cw-field">{t.comment}
          <textarea rows={3} ref={editor} value={text} onChange={e => setText(e.target.value)}
            aria-invalid={Boolean(text) && !message} />
        </label>
        {text && !message && <p className="cw-alert" role="alert">{t.tooLong}</p>}
        {changed && <p role="alert" className="cw-alert">{t.changed}</p>}
        <div className="cw-row">
          {available.map(row => <Check key={row.term_id} checked={mentions.includes(row.term_id)} onChange={checked =>
            setMentions(list => checked ? [...list, row.term_id] : list.filter(id => id !== row.term_id))}>
            {t.mention} {name(row)}
          </Check>)}
        </div>
        <div><button className="cw-primary" type="button" disabled={!ready} onClick={send}>{reply ? t.sendReply : t.post}</button></div>
      </fieldset> : <p className="cw-muted">{t.historyOnly}</p>}
    </>}
  </section>;
}

export function Discussion(props: Props) {
  const { itemId, deliveryId, item, audience } = props;
  const detail = useRead(item ? null : "/items/" + encodeURIComponent(itemId), Detail);
  const body = useRead(audience ? null : deliveryPath(itemId, deliveryId) + "/body", Body);
  const current = item ?? detail.data;
  const original = audience ?? body.data?.audience;
  if (!current || current.item_id !== itemId) return <ReadNotice view={detail} changed={Boolean(current)} />;
  if (!original || (!audience && (body.data?.base.delivery_id !== deliveryId || body.data.item_id !== itemId))) {
    return <ReadNotice view={body} changed={Boolean(original)} />;
  }
  const match = (row: Participant) => current.terms?.find(term =>
    term.term_id === row.term_id && term.person_ref === row.person_ref && term.slot === row.slot);
  const present = original.filter(match);
  const mine = !current.frozen && !("closed_at" in current && current.closed_at) && ["working", "open", "review"].includes(current.state)
    ? present.filter(row => match(row)?.mine) : [];
  return <CommentsBoard key={JSON.stringify([itemId, deliveryId, present, mine])} {...props}
    audience={original} present={present} mine={mine} />;
}
