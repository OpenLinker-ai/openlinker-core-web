import { useEffect, useState } from "react";
import { Turns, type Session } from "@/lib/collaboration/extensions/automation/sessions";
import { useAutomation } from "@/components/collaboration/extensions/automation/shared";
import { asFailure } from "@/lib/collaboration/wire";
import { messages } from "./messages";

type Summary = { turns: number; files: number };

export function useHistory(session: Session, needed: boolean) {
  const { epoch, client, watch, identify } = useAutomation();
  const { turns, revision, session_id } = session;
  const [result, setResult] = useState<{ id: string; data: Summary | null } | null>(null);
  const id = [session_id, revision, epoch].join("/");
  const total = needed && turns.length >= 20;
  useEffect(() => {
    if (!total) return;
    const controller = new AbortController();
    const { signal } = controller;
    async function check() {
      const seen = new Set<string>();
      const cursors = new Set<string>();
      const path = "/sessions/" + encodeURIComponent(session_id) + "/turns";
      let cursor = "", files = 0;
      do {
        const page = await client.read(path + (cursor ? "?cursor=" + encodeURIComponent(cursor) : ""), Turns, signal);
        signal.throwIfAborted();
        for (const turn of page.items) {
          if (seen.has(turn.turn_id)) throw Error("duplicate_turn");
          files += turn.files.length;
          seen.add(turn.turn_id);
        }
        cursor = page.next_cursor ?? "";
        if (cursor && (!page.items.length || cursors.has(cursor))) throw Error("invalid_cursor");
        cursors.add(cursor);
      } while (cursor);
      if (seen.size < 20) throw Error("invalid_history");
      setResult({ id, data: { turns: seen.size, files } });
    }
    const loading = check().catch(error => {
      if (signal.aborted) return;
      identify?.(asFailure(error));
      setResult({ id, data: null });
    });
    const release = watch?.(loading);
    return () => { controller.abort(); release?.(); };
  }, [client, id, identify, session_id, total, watch]);
  if (!total) return { turns: turns.length, files: turns.reduce((sum, row) => sum + row.files.length, 0) };
  return result?.id === id ? result.data : undefined;
}

export type History = Summary | null | undefined;
export function HistoryNotice({ fixed, history }: { fixed: boolean; history: History }) {
  const { locale, copy } = useAutomation();
  const t = messages[locale];
  if (fixed) return <p>{t.memberScope}</p>;
  return <div className="cw-stack">
    <p>{copy.sessionScope}</p>
    {history ? <div className="cw-row">
      <span>{t.turns} · <strong>{history.turns}</strong></span>
      <span>{t.historyFiles} · <strong>{history.files}</strong></span>
    </div> : history === null ? <p className="cw-alert" role="alert">{t.historyChanged}</p> : <p role="status">{t.loading}</p>}
  </div>;
}
