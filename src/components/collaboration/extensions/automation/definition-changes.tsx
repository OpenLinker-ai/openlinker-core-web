import type { Stage } from "@/lib/collaboration/extensions/automation/flows";
import { Button, useAutomation } from "./shared";

export function DefinitionChanges({ stage }: { stage: Stage }) {
  const { copy, refresh } = useAutomation();
  const changes = stage.definition_changes;
  if (!changes) return <div className="cw-row" role="status">
    <span>{stage.current_version ? copy.versionRefresh : copy.versionMissing}</span>
    <Button onClick={() => refresh()}>{copy.refresh}</Button>
  </div>;
  const fields = {
    name: copy.versionName, description: copy.versionDescription, semantics: copy.versionSemantics, edges: copy.versionEdges,
    output_mapping: copy.versionOutput, type: copy.versionType, agent: copy.agent, title: copy.versionTitle,
    config: copy.versionConfig, position: copy.versionPosition,
  };
  const names = (list: (keyof typeof fields)[]) => list.map(key => fields[key]).join(" · ");
  const { added, removed, modified } = changes;
  const hasChanges = Boolean(changes.fields.length || added.length || removed.length || modified.length);
  return <div className="cw-stack">
    <strong className="cw-mark" role="status">{copy.versionChanged}</strong>
    <div className="cw-row">
      <span>{copy.versionTag.replace("{number}", String(stage.version))} → {copy.versionTag.replace("{number}", String(changes.current_version))}</span>
      <span className="cw-code">{copy.definition} · {changes.current_definition_id}</span>
    </div>
    {hasChanges ? <ul className="cw-plain">
      {changes.fields.length > 0 && <li>{copy.versionModified} · {names(changes.fields)}</li>}
      {added.map(key => <li key={key}>{copy.versionAdded} · <bdi>{key}</bdi></li>)}
      {removed.map(key => <li key={key}>{copy.versionRemoved} · <bdi>{key}</bdi></li>)}
      {modified.map(node => <li key={node.key}><bdi>{node.key}</bdi> · {names(node.fields)}</li>)}
    </ul> : <span>{copy.versionEquivalent}</span>}
  </div>;
}
