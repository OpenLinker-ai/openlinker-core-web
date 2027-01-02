"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { toast } from "sonner";

import { RunEventStream } from "@/components/run/run-event-stream";
import { RunWaitingNotice } from "@/components/run/run-waiting-notice";
import { BrowserHumanControl } from "@/components/run/browser-human-control";
import { ConversationBrowserObservation } from "@/components/run/conversation-browser-observation";
import { TaskCallbackSection } from "@/components/run/task-callback-section";
import { AgentMarkdown } from "@/components/ui/agent-markdown";
import { Icon } from "@/components/ui/icon";
import { useApi } from "@/hooks/use-api";
import {
  runWaitNotice,
  type RunEventWaitPhase,
  type RunWaitNoticeKind,
} from "@/lib/agent-presence.mjs";
import { watchRunStatus } from "@/lib/watch-run-status.mjs";
import { localizedErrorMessage } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import {
  artifactVisibilityLabel,
  coverageStatusLabel,
  localizedBackendText,
  runCancelStateLabel,
  runDispatchStateLabel,
  runErrorMessage,
  runStatusLabel,
} from "@/lib/i18n-labels";
import {
  acquireRunReplayIntent,
  completeRunReplayIntent,
} from "@/lib/run-idempotency";
import { maskAttachmentLinks } from "@/lib/attachment-link-display.mjs";
import { runReplayPlaygroundHref } from "@/lib/run-replay.mjs";
import { runDetailMessages } from "@/messages/run";

export type RunDetailData = {
  run_id: string;
  agent_id?: string;
  agent_slug?: string;
  agent_name?: string;
  agent_connection_mode?: string;
  status: string;
  dispatch_state?: string;
  waiting_reason?: string;
  attempt_count?: number;
  max_attempts?: number;
  next_attempt_at?: string | null;
  active_attempt_id?: string | null;
  latest_attempt_id?: string | null;
  cancel_state?: string | null;
  cancel_requested_at?: string | null;
  cancel_acknowledged_at?: string | null;
  cancel_reason?: string | null;
  dead_lettered_at?: string | null;
  can_replay?: boolean;
  replay_of_run_id?: string | null;
  runtime_contract_id?: string;
  runtime_transport?: string;
  runtime_transport_reason?: string;
  runtime_transport_changed_at?: string | null;
  browser_interaction_policy?: string;
  browser_interaction_policy_generation?: number;
  browser_mutation_origins?: string[];
  browser_mutation_origins_sha256?: string;
  browser_contract_id?: string;
  input?: Record<string, unknown>;
  output?: Record<string, unknown>;
  error_code?: string;
  error_message?: string;
  cost_cents: number;
  duration_ms: number;
  parent_run_id?: string;
  caller_agent_id?: string;
  billing_mode?: string;
  requirement_evidence?: RunRequirementEvidenceData;
  evidence_summary?: RunEvidenceSummaryData;
  next_action?: RunNextAction;
};

export type RunEvidenceSummaryData = {
  status: string;
  coverage_status: string;
  matched_skill_count: number;
  missing_skill_count: number;
  used_mcp_tool_count: number;
  artifact_count: number;
  message_count: number;
  delivery_status?: string | null;
  public_safe: boolean;
  evidence_url: string;
};

export type RunRequirementEvidenceData = {
  run_id: string;
  task_id: string;
  agent_id: string;
  required_skill_ids: string[];
  required_mcp_tools: string[];
  agent_skill_ids: string[];
  matched_skill_ids: string[];
  missing_skill_ids: string[];
  used_mcp_tools: string[];
  missing_mcp_tools: string[];
  coverage_status: string;
  evidence_source: string;
  created_at: string;
};

export type RunArtifactData = {
  id: string;
  run_id: string;
  artifact_type: string;
  title: string;
  content: Record<string, unknown>;
  visibility: string;
  source_artifact_id?: string;
  mime_type?: string;
  file_uri?: string;
  file_name?: string;
  file_sha256?: string;
  file_size_bytes?: number | null;
  created_at: string;
};

export type RunMessageData = {
  id: string;
  run_id: string;
  event_sequence?: number | null;
  role: "user" | "agent" | "tool" | "platform" | string;
  content: string;
  payload: Record<string, unknown>;
  created_at: string;
};

type RunNextAction = {
  type: string;
  label: string;
  hint: string;
  href?: string;
  method?: string;
  requires_human?: boolean;
  resource_type?: string;
  resource_id?: string;
  source?: string;
};

type ViewRun = {
  id: string;
  agentId?: string;
  agentSlug?: string;
  agentName?: string;
  agentConnectionMode?: string;
  status: string;
  dispatchState?: string;
  waitingReason?: string;
  attemptCount: number;
  maxAttempts: number;
  nextAttemptAt?: string;
  activeAttemptId?: string;
  latestAttemptId?: string;
  cancelState?: string;
  cancelRequestedAt?: string;
  cancelAcknowledgedAt?: string;
  cancelReason?: string;
  deadLetteredAt?: string;
  canReplay: boolean;
  replayOfRunId?: string;
  runtimeContractId?: string;
  runtimeTransport?: string;
  runtimeTransportReason?: string;
  runtimeTransportChangedAt?: string;
  browserInteractionPolicy?: string;
  browserInteractionPolicyGeneration?: number;
  browserMutationOrigins: string[];
  browserMutationOriginsSHA256?: string;
  browserContractId?: string;
  input: Record<string, unknown>;
  costCents: number;
  durationMs: number;
  output: Record<string, unknown>;
  errorCode?: string;
  error?: string;
  parentRunId?: string;
  callerAgentId?: string;
  billingMode?: string;
  requirementEvidence?: RunRequirementEvidenceData;
  evidenceSummary?: RunEvidenceSummaryData;
  nextAction?: RunNextAction;
};

function normalizeRun(run: RunDetailData, locale: Locale): ViewRun {
  return {
    id: run.run_id,
    agentId: run.agent_id,
    agentSlug: run.agent_slug,
    agentName: run.agent_name,
    agentConnectionMode: run.agent_connection_mode,
    status: run.status,
    dispatchState: run.dispatch_state,
    waitingReason: run.waiting_reason,
    attemptCount: Math.max(0, run.attempt_count ?? 0),
    maxAttempts: Math.max(1, run.max_attempts ?? 1),
    nextAttemptAt: run.next_attempt_at ?? undefined,
    activeAttemptId: run.active_attempt_id ?? undefined,
    latestAttemptId: run.latest_attempt_id ?? undefined,
    cancelState: run.cancel_state ?? undefined,
    cancelRequestedAt: run.cancel_requested_at ?? undefined,
    cancelAcknowledgedAt: run.cancel_acknowledged_at ?? undefined,
    cancelReason: run.cancel_reason ?? undefined,
    deadLetteredAt: run.dead_lettered_at ?? undefined,
    canReplay: run.can_replay === true,
    replayOfRunId: run.replay_of_run_id ?? undefined,
    runtimeContractId: run.runtime_contract_id,
    runtimeTransport: run.runtime_transport,
    runtimeTransportReason: run.runtime_transport_reason,
    runtimeTransportChangedAt: run.runtime_transport_changed_at ?? undefined,
    browserInteractionPolicy: run.browser_interaction_policy,
    browserInteractionPolicyGeneration: run.browser_interaction_policy_generation,
    browserMutationOrigins: run.browser_mutation_origins ?? [],
    browserMutationOriginsSHA256: run.browser_mutation_origins_sha256,
    browserContractId: run.browser_contract_id,
    input: run.input ?? {},
    costCents: run.cost_cents,
    durationMs: run.duration_ms,
    output: run.output ?? {},
    errorCode: run.error_code,
    error: runErrorMessage(run.error_code, run.error_message, locale),
    parentRunId: run.parent_run_id,
    callerAgentId: run.caller_agent_id,
    billingMode: run.billing_mode,
    requirementEvidence: run.requirement_evidence,
    evidenceSummary: run.evidence_summary,
    nextAction: run.next_action,
  };
}

function fmtMs(ms: number): string {
  if (!ms) return "—";
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(2)}s`;
}

function fmtPriceField(cents: number, locale: Locale): string {
  return cents > 0
    ? locale === "zh" ? `外部费用记录 USD ${(cents / 100).toFixed(2)}` : `External cost recorded: USD ${(cents / 100).toFixed(2)}`
    : locale === "zh" ? "未记录外部费用" : "No external cost recorded";
}

function statusChip(status: string, locale: Locale): { tone: string; label: string } {
  if (status === "success") return { tone: "ol-chip ol-chip-green", label: runStatusLabel(status, locale) };
  if (status === "failed" || status === "timeout") return { tone: "ol-chip ol-chip-amber", label: runStatusLabel(status, locale) };
  if (status === "canceled") return { tone: "ol-chip", label: runStatusLabel(status, locale) };
  if (status === "running") return { tone: "ol-chip ol-chip-mint", label: runStatusLabel(status, locale) };
  return { tone: "ol-chip ol-chip-mint", label: runStatusLabel(status, locale) };
}

export function RunDetail({
  locale,
  run,
  artifacts = [],
  messages = [],
  presenceEnabled = false,
  sharingEnabled = false,
}: {
  locale: Locale;
  run: RunDetailData | null;
  artifacts?: RunArtifactData[];
  messages?: RunMessageData[];
  presenceEnabled?: boolean;
  sharingEnabled?: boolean;
}) {
  const copy = runDetailMessages[locale];
  const [copied, setCopied] = useState(false);
  const [eventWaitPhase, setEventWaitPhase] = useState<RunEventWaitPhase>("queued");
  const liveState = useMemo(
    () => run && (run.dispatch_state === "executing" || presenceEnabled || sharingEnabled || eventWaitPhase === "host_lock")
      ? {
          dispatch_state: run.dispatch_state,
          cancel_state: run.cancel_state ?? undefined,
          attempt_count: run.attempt_count ?? undefined,
          active_attempt_id: run.active_attempt_id ?? undefined,
        }
      : undefined,
    [eventWaitPhase, presenceEnabled, sharingEnabled, run],
  );
  if (!run) {
    return (
      <div className="ol-panel ol-panel-pad text-[13px] font-semibold text-[color:var(--ol-muted)]">
        {copy.loadFailed}
      </div>
    );
  }
  const view = normalizeRun(run, locale);
  const uploadedLabel = locale === "zh" ? "已上传文件" : "Uploaded file";
  const displayView = { ...view, input: maskAttachmentLinks(view.input, uploadedLabel), output: maskAttachmentLinks(view.output, uploadedLabel), error: maskAttachmentLinks(view.error, uploadedLabel) };
  const displayMessages = maskAttachmentLinks(messages, uploadedLabel);
  const success = view.status === "success";
  const delegated = view.billingMode === "free_delegation";
  const hasBrowserWorkspace = Boolean(view.browserInteractionPolicy);
  const chip = statusChip(view.status, locale);
  const waitNotice = runWaitNotice({
    enabled: presenceEnabled,
    sharingEnabled,
    waitingReason: view.waitingReason,
    dispatchState: view.dispatchState,
    status: view.status,
    cancelState: view.cancelState,
    eventPhase: eventWaitPhase,
    attemptCount: view.attemptCount,
  });
  // Delivery targets belong to the caller account, not to the Agent creator.
  const deliverySettingsHref = `/connect?tab=delivery&run_id=${encodeURIComponent(view.id)}`;
  const externalDeliveryStatus = delegated
    ? copy.deliveryNoSeparate
    : copy.deliveryReview;
  const externalDeliveryTone = delegated
    ? "mint"
    : "amber";

  const copyId = async () => {
    try {
      await navigator.clipboard.writeText(view.id);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1200);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="space-y-5">
      {view.status === "running" ? (
        <RunDetailLiveUpdates
          runId={view.id}
          status={view.status}
          liveState={liveState}
        />
      ) : null}
      <section className="ol-panel overflow-hidden">
        <div className="grid items-center gap-4 p-4 sm:p-5 md:grid-cols-[minmax(0,1fr)_auto]">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-[23px] font-[900] leading-tight text-[color:var(--ol-ink)]">
                {copy.kicker}
              </h1>
              <span className={chip.tone}>{chip.label}</span>
            </div>
            <div className="mt-2 flex min-w-0 flex-wrap items-center gap-2">
              <span className="text-[11.5px] font-black uppercase tracking-[0.06em] text-[color:var(--ol-subtle)]">run_id</span>
              <code className="max-w-full truncate font-mono text-[11.5px] text-[color:var(--ol-muted)]" title={view.id}>{view.id}</code>
              <button
                type="button"
                onClick={copyId}
                className="inline-flex h-7 items-center gap-1 rounded-lg border border-[color:var(--ol-line)] bg-white px-2 text-[11.5px] font-[800] text-[color:var(--ol-muted)] hover:border-[color:var(--ol-primary)]/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--ol-primary)]/35"
              >
                <Icon name={copied ? "check" : "clipboard"} size="sm" />
                {copied ? copy.copied : copy.copyId}
              </button>
            </div>
          </div>
          <div className="flex flex-wrap gap-2 md:justify-end">
            <Link
              href={runReplayPlaygroundHref({
                agentSlug: view.agentSlug,
                runId: view.id,
                input: view.input,
                fallbackHref: "/registry",
              })}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[color:var(--ol-line)] bg-white px-3.5 text-[12.5px] font-[900] text-[color:var(--ol-ink)] hover:border-[color:var(--ol-primary)]/40"
            >
              {copy.rerun}
            </Link>
            {view.status === "running" && !view.cancelState ? (
              <RunCancelButton locale={locale} runId={view.id} />
            ) : null}
            <Link
              href="/usage/records"
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[color:var(--ol-line)] bg-white px-3.5 text-[12.5px] font-[900] text-[color:var(--ol-ink)] hover:border-[color:var(--ol-primary)]/40"
            >
              {copy.back}
            </Link>
            <Link
              href={`/a2a?run_id=${encodeURIComponent(view.parentRunId ?? view.id)}`}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[color:var(--ol-line)] bg-white px-3.5 text-[12.5px] font-[900] text-[color:var(--ol-ink)] hover:border-[color:var(--ol-primary)]/40"
            >
              {copy.chain}
            </Link>
          </div>
        </div>
        <div className="grid gap-3 border-t border-[color:var(--ol-line)] bg-[color:var(--ol-soft)]/65 p-3 sm:grid-cols-2 lg:grid-cols-4 sm:px-5">
          <StatCell label={copy.cost} value={delegated ? copy.freeDelegation : fmtPriceField(view.costCents, locale)} divider={false} />
          <StatCell label={copy.duration} value={fmtMs(view.durationMs)} />
          <StatCell label={copy.status} value={runStatusLabel(view.status, locale)} />
          <StatCell label={copy.delivery} value={delegated ? copy.deliveryNoSeparate : copy.deliverySettings} />
        </div>
      </section>

      {hasBrowserWorkspace ? (
        <section data-browser-workspace className="grid items-start gap-5 xl:grid-cols-[minmax(0,3fr)_minmax(320px,2fr)]">
          <ConversationBrowserObservation
            anchorRunId={view.id}
            anchorStatus={view.status}
            anchorBrowserPolicy={view.browserInteractionPolicy}
            locale={locale}
          />
          <aside className="grid gap-4 xl:sticky xl:top-4">
            <RuntimeProgressPanel locale={locale} run={view} waitNotice={waitNotice} compact />
            {view.evidenceSummary ? <EvidenceSummaryPanel locale={locale} evidence={view.evidenceSummary} compact /> : null}
          </aside>
        </section>
      ) : (
        <>
          <RuntimeProgressPanel locale={locale} run={view} waitNotice={waitNotice} />
          {view.evidenceSummary ? <EvidenceSummaryPanel locale={locale} evidence={view.evidenceSummary} /> : null}
        </>
      )}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_330px]">
        <section className="min-w-0 space-y-5">
          <BrowserHumanControl
            runId={view.id}
            locale={locale}
            enabled={run !== null && view.status === "running"}
          />

          <RunEventStream
            locale={locale}
            runId={view.id}
            enabled={run !== null}
            fallbackStatus={view.status}
            onWaitPhaseChange={setEventWaitPhase}
          />

          <RunMessagesPanel locale={locale} run={displayView} messages={displayMessages} />

          {!delegated ? (
            <TaskCallbackSection locale={locale} runId={view.id} enabled />
          ) : null}

          {view.status !== "running" ? <div className="ol-panel overflow-hidden">
            <div className="ol-panel-head">
              <strong>{success ? copy.output : copy.error}</strong>
              <span className={success ? "ol-chip ol-chip-green" : "ol-chip ol-chip-amber"}>
                {success ? copy.outputDelivered : copy.outputFailed}
              </span>
            </div>
            <div className="p-5">
              <div
                className="rounded-[14px] border p-5"
                style={{
                  background: success
                    ? "linear-gradient(135deg, #effbf8, #fff)"
                    : "linear-gradient(135deg, #fde7e7, #fff)",
                  borderColor: success
                    ? "rgba(15,145,135,0.18)"
                    : "rgba(217,59,59,0.18)",
                }}
              >
                <div
                  className="text-[11.5px] font-[900] uppercase tracking-[0.06em]"
                  style={{ color: success ? "var(--ol-primary-dark)" : "#7a1f1f" }}
                >
                  {success ? copy.structured : copy.errorDetail}
                </div>
                <pre className="mt-3 max-w-full overflow-x-auto whitespace-pre-wrap break-words rounded-[12px] bg-[#102033] p-4 text-[12.5px] leading-relaxed text-white">
                  <code>
                    {success
                      ? JSON.stringify(displayView.output, null, 2)
                      : JSON.stringify(
                          {
                            error_code: view.errorCode,
                            error: displayView.error ?? copy.unknownError,
                          },
                          null,
                          2,
                        )}
                  </code>
                </pre>
              </div>
            </div>
          </div> : null}

          {artifacts.length > 0 ? (
            <div className="ol-panel overflow-hidden">
              <div className="ol-panel-head">
                <strong>{copy.artifacts}</strong>
                <span className="ol-chip ol-chip-blue">
                  {artifacts.length} {copy.artifactsUnit}
                </span>
              </div>
              <div className="grid gap-3 p-5">
                {artifacts.map((artifact) => (
                  <article
                    key={artifact.id}
                    className="rounded-[14px] border border-[color:var(--ol-line)] bg-white p-4"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <strong className="text-[13px] font-[900] text-[color:var(--ol-ink)]">
                        {artifact.title}
                      </strong>
                      <span className="ol-chip ol-chip-mint">{artifact.artifact_type}</span>
                      <span className="ol-chip">{artifactVisibilityLabel(artifact.visibility, locale)}</span>
                      {artifact.mime_type ? <span className="ol-chip">{artifact.mime_type}</span> : null}
                      {artifact.source_artifact_id ? (
                        <span className="font-mono text-[11.5px] font-black text-[color:var(--ol-muted)]">
                          source:{artifact.source_artifact_id}
                        </span>
                      ) : null}
                    </div>
                    {artifact.file_uri ? (
                      <div className="mt-3 rounded-[12px] border border-[color:var(--ol-line)] bg-[#f8fbff] p-3 text-[12px] font-semibold text-[color:var(--ol-muted)]">
                        <div>
                          file:{" "}
                          <a
                            className="font-black text-[color:var(--ol-blue)] underline"
                            href={artifact.file_uri}
                            target="_blank"
                            rel="noreferrer"
                          >
                            {artifact.file_name || artifact.file_uri}
                          </a>
                        </div>
                        {artifact.file_sha256 ? (
                          <div className="mt-1 font-mono">sha256:{artifact.file_sha256}</div>
                        ) : null}
                        {typeof artifact.file_size_bytes === "number" ? (
                          <div className="mt-1">size:{artifact.file_size_bytes} bytes</div>
                        ) : null}
                      </div>
                    ) : null}
                    <pre className="mt-3 max-h-80 max-w-full overflow-auto whitespace-pre-wrap break-words rounded-[12px] bg-[#102033] p-4 text-[12px] leading-relaxed text-white">
                      <code>{JSON.stringify(artifact.content, null, 2)}</code>
                    </pre>
                  </article>
                ))}
              </div>
            </div>
          ) : null}

          {delegated ? (
            <div className="ol-panel ol-panel-pad text-[13px] font-semibold text-[color:var(--ol-muted)]">
              {copy.delegatedNote}
            </div>
          ) : null}
        </section>

        <aside className="min-w-0 grid content-start gap-3.5">
          <div className="ol-panel ol-panel-pad">
            <strong className="text-[14px] font-[900] text-[color:var(--ol-ink)]">{copy.meta}</strong>
            <div className="mt-3 grid gap-2 text-[12.5px]">
              <MetaRow label="Run ID" value={view.id} mono />
              <MetaRow label={copy.status} value={runStatusLabel(view.status, locale)} />
              <MetaRow label={copy.cost} value={delegated ? copy.freeDelegation : fmtPriceField(view.costCents, locale)} />
              <MetaRow label={copy.duration} value={fmtMs(view.durationMs)} mono />
              {view.parentRunId ? (
                <Link
                  href={`/run/${view.parentRunId}`}
                  className="mt-1 truncate text-[12.5px] font-black text-[color:var(--ol-primary-dark)] hover:underline"
                >
                  {copy.returnParent}
                </Link>
              ) : null}
            </div>
          </div>

          <RequirementEvidencePanel locale={locale} evidence={view.requirementEvidence} />

          <div id="delivery" className="ol-panel ol-panel-pad scroll-mt-24">
            <strong className="text-[14px] font-[900] text-[color:var(--ol-ink)]">{copy.deliveryStatus}</strong>
            <div className="mt-3 grid gap-2.5">
              <DeliveryRow
                label={copy.inbox}
                value={delegated ? copy.withParent : copy.queued}
                tone={delegated ? "mint" : "green"}
              />
              <DeliveryActionRow
                label={copy.externalDelivery}
                value={externalDeliveryStatus}
                tone={externalDeliveryTone}
                href={!delegated ? deliverySettingsHref : ""}
                actionLabel={copy.deliverySettings}
              />
              <DeliveryRow
                label={copy.costRecord}
                value={delegated ? copy.freeDelegation : fmtPriceField(view.costCents, locale)}
                tone={delegated ? "mint" : "green"}
              />
            </div>
            {!delegated ? (
              <Link
                href={deliverySettingsHref}
                className="ol-mini-btn mt-3 inline-flex w-full items-center justify-center bg-[color:var(--ol-soft)] text-[color:var(--ol-ink)] hover:bg-[color:var(--ol-line)]"
              >
                {copy.manageDelivery}
              </Link>
            ) : null}
          </div>

          <NextActionPanel locale={locale} action={view.nextAction} />
        </aside>
      </div>
    </div>
  );
}

function EvidenceSummaryPanel({
  locale,
  evidence,
  compact = false,
}: {
  locale: Locale;
  evidence: RunEvidenceSummaryData;
  compact?: boolean;
}) {
  const copy = runDetailMessages[locale];
  return (
    <details className="ol-panel overflow-hidden">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3.5 marker:hidden">
        <span className="min-w-0">
          <span className="ol-kicker">{copy.evidence}</span>
          <strong className="mt-1 block truncate text-[14px] font-black text-[color:var(--ol-ink)]">
            {coverageStatusLabel(evidence.coverage_status, locale)}
          </strong>
        </span>
        <span className={`ol-chip shrink-0 ${evidence.public_safe ? "ol-chip-green" : "ol-chip-mint"}`}>
          {evidence.public_safe ? copy.publicExample : copy.privateEvidence}
        </span>
      </summary>
      <div className={compact ? "grid gap-3 border-t border-[color:var(--ol-line)] bg-[color:var(--ol-soft)]/55 p-4 sm:grid-cols-2" : "grid gap-3 border-t border-[color:var(--ol-line)] bg-[color:var(--ol-soft)]/55 p-4 sm:grid-cols-2 lg:grid-cols-5"}>
        <EvidenceStat label={copy.coverage} value={coverageStatusLabel(evidence.coverage_status, locale)} />
        <EvidenceStat label={copy.matchedSkills} value={String(evidence.matched_skill_count)} />
        <EvidenceStat label={copy.missingItems} value={String(evidence.missing_skill_count)} />
        <EvidenceStat label={copy.usedMCP} value={String(evidence.used_mcp_tool_count)} />
        <EvidenceStat label={copy.artifactCount} value={`${evidence.artifact_count} / ${evidence.message_count} ${copy.messageCount}`} />
      </div>
    </details>
  );
}

function RuntimeProgressPanel({
  locale,
  run,
  waitNotice,
  compact = false,
}: {
  locale: Locale;
  run: ViewRun;
  waitNotice: RunWaitNoticeKind | null;
  compact?: boolean;
}) {
  const copy = runDetailMessages[locale];
  const state = run.dispatchState ?? "";
  const description =
    state === "pending"
      ? copy.progressPending
      : state === "offered"
        ? copy.progressOffered
        : state === "executing"
          ? copy.progressExecuting
          : state === "retry_wait"
            ? copy.progressRetry
            : state === "terminal"
              ? copy.progressTerminal
              : state === "dead_letter"
                ? copy.progressDeadLetter
                : copy.progressUnknown;
  const hasOperationsEvidence = Boolean(
    run.dispatchState ||
      run.cancelState ||
      run.activeAttemptId ||
      run.latestAttemptId ||
      run.agentConnectionMode ||
      run.runtimeContractId ||
      run.runtimeTransport ||
      run.browserInteractionPolicy ||
      run.replayOfRunId,
  );

  if (!hasOperationsEvidence) return null;

  const attemptValue =
    run.attemptCount > 0
      ? `${run.attemptCount} / ${run.maxAttempts}`
      : copy.noAttempt;
  const stateTone =
    state === "executing"
      ? "ol-chip-green"
      : state === "retry_wait"
        ? "ol-chip-blue"
        : state === "dead_letter"
          ? "ol-chip-amber"
          : "ol-chip-mint";

  return (
    <section className="ol-panel overflow-hidden">
      <div className="ol-panel-head">
        <strong>{copy.progress}</strong>
        <span
          className={`ol-chip ${stateTone} ${
            state === "retry_wait"
              ? "h-auto min-h-6 max-w-full min-w-0 whitespace-normal [overflow-wrap:anywhere] leading-4 py-1"
              : ""
          }`}
        >
          {runDispatchStateLabel(state, locale)}
        </span>
      </div>
      <div className={compact ? "grid gap-3 p-4" : "grid gap-4 p-5 lg:grid-cols-[minmax(0,1fr)_260px]"}>
        <div>
          <p className="text-[13.5px] font-semibold leading-relaxed text-[color:var(--ol-ink)]">
            {description}
          </p>
          <RunWaitingNotice kind={waitNotice} locale={locale} className="mt-4" />
          {state === "dead_letter" ? (
            <div className="mt-4 rounded-[14px] border border-amber-200 bg-amber-50 p-4">
              <strong className="text-[13px] font-black text-amber-950">{copy.deadLetterTitle}</strong>
              <p className="mt-1 text-[12.5px] leading-relaxed text-amber-900">{copy.deadLetterBody}</p>
              {run.canReplay && run.status === "failed" ? (
                <RunReplayButton locale={locale} sourceRunId={run.id} />
              ) : null}
            </div>
          ) : null}
          {run.cancelState ? (
            <div className="mt-4 rounded-[14px] border border-[color:var(--ol-line)] bg-[color:var(--ol-soft)] p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <strong className="text-[12.5px] font-black text-[color:var(--ol-ink)]">
                  {copy.cancelProgress}
                </strong>
                <span className="ol-chip ol-chip-amber">
                  {runCancelStateLabel(run.cancelState, locale)}
                </span>
              </div>
              {run.cancelReason ? (
                <p className="mt-2 text-[12px] text-[color:var(--ol-muted)]">
                  {copy.cancelReason}: {localizedBackendText(run.cancelReason, locale, copy.cancelReasonFallback)}
                </p>
              ) : null}
            </div>
          ) : null}
        </div>

        <div className="grid content-start gap-2.5">
          <EvidenceStat label={copy.attempts} value={attemptValue} />
          {run.browserInteractionPolicy ? (
            <EvidenceStat
              label={copy.browserPolicy}
              value={run.browserInteractionPolicy === "full" ? copy.browserPolicyFull : copy.browserPolicyRestricted}
            />
          ) : null}
          {run.nextAttemptAt ? (
            <EvidenceStat
              label={copy.nextRetry}
              value={<ClientRunTime value={run.nextAttemptAt} locale={locale} kind="runtime" />}
            />
          ) : null}
          {run.replayOfRunId ? (
            <Link
              href={`/run/${encodeURIComponent(run.replayOfRunId)}`}
              className="inline-flex min-h-10 items-center justify-between rounded-[12px] border border-[color:var(--ol-line)] bg-white px-3 text-[12px] font-black text-[color:var(--ol-primary-dark)] hover:border-[color:var(--ol-primary)]/40"
            >
              <span>{copy.openOriginal}</span>
              <span aria-hidden="true">→</span>
            </Link>
          ) : null}
        </div>
      </div>

      <details className="border-t border-[color:var(--ol-line)] bg-[#fbfcfe] px-5 py-3">
        <summary className="cursor-pointer text-[12px] font-black text-[color:var(--ol-muted)]">
          {copy.operations}
        </summary>
        <dl className="mt-3 grid gap-2 text-[12px] sm:grid-cols-2">
          <OperationsDatum label={copy.dispatchStateTechnical} value={run.dispatchState} />
          <OperationsDatum label={copy.activeAttempt} value={run.activeAttemptId} mono />
          <OperationsDatum label={copy.latestAttempt} value={run.latestAttemptId} mono />
          <OperationsDatum label={copy.connectionModeTechnical} value={run.agentConnectionMode} />
          <OperationsDatum label={copy.runtimeTransportTechnical} value={run.runtimeTransport} />
          <OperationsDatum label={copy.runtimeTransportReasonTechnical} value={run.runtimeTransportReason} />
          <OperationsDatum label={copy.runtimeTransportChangedTechnical} value={run.runtimeTransportChangedAt} mono />
          <OperationsDatum label={copy.browserPolicyTechnical} value={run.browserInteractionPolicy} />
          <OperationsDatum label={copy.browserPolicyGenerationTechnical} value={run.browserInteractionPolicyGeneration ? String(run.browserInteractionPolicyGeneration) : undefined} mono />
          <OperationsDatum label={copy.browserMutationOriginsTechnical} value={run.browserMutationOrigins.join(", ")} mono />
          <OperationsDatum label={copy.browserMutationOriginsDigestTechnical} value={run.browserMutationOriginsSHA256} mono />
          <OperationsDatum label={copy.browserContractTechnical} value={run.browserContractId} mono />
          <OperationsDatum label={copy.runtimeContract} value={run.runtimeContractId} mono />
          <OperationsDatum label={copy.cancelStateTechnical} value={run.cancelState} />
          <OperationsDatum label={copy.cancelRequestedTechnical} value={run.cancelRequestedAt} mono />
          <OperationsDatum label={copy.cancelAcknowledgedTechnical} value={run.cancelAcknowledgedAt} mono />
          <OperationsDatum label={copy.replaySource} value={run.replayOfRunId} mono />
        </dl>
      </details>
    </section>
  );
}

function RunReplayButton({ locale, sourceRunId }: { locale: Locale; sourceRunId: string }) {
  const copy = runDetailMessages[locale];
  const router = useRouter();
  const { fetch: apiFetch } = useApi();
  const [submitting, setSubmitting] = useState(false);

  const replay = async () => {
    if (submitting) return;
    setSubmitting(true);
    const idempotencyKey = acquireRunReplayIntent(sourceRunId);
    try {
      const created = await apiFetch<RunDetailData>(
        `/api/v1/runs/${encodeURIComponent(sourceRunId)}/replay`,
        {
          method: "POST",
          headers: { "Idempotency-Key": idempotencyKey },
        },
      );
      if (!created.run_id) throw new Error(copy.replayFailed);
      completeRunReplayIntent(sourceRunId, idempotencyKey);
      toast.success(copy.replayStarted);
      router.push(`/run/${encodeURIComponent(created.run_id)}`);
      router.refresh();
    } catch (error) {
      toast.error(localizedErrorMessage(error, locale, copy.replayFailed));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <button
      type="button"
      disabled={submitting}
      onClick={() => void replay()}
      className="mt-3 inline-flex h-9 items-center justify-center rounded-xl bg-amber-900 px-3 text-[12px] font-black text-white hover:bg-amber-950 disabled:cursor-wait disabled:opacity-60"
    >
      {submitting ? copy.replaying : copy.replayRun}
    </button>
  );
}

function RunCancelButton({ locale, runId }: { locale: Locale; runId: string }) {
  const copy = runDetailMessages[locale];
  const router = useRouter();
  const { fetch: apiFetch } = useApi();
  const [submitting, setSubmitting] = useState(false);

  const cancel = async () => {
    if (submitting) return;
    setSubmitting(true);
    try {
      await apiFetch(`/api/v1/runs/${encodeURIComponent(runId)}/cancel`, { method: "POST" });
      toast.success(copy.cancelStarted);
      router.refresh();
    } catch (error) {
      toast.error(localizedErrorMessage(error, locale, copy.cancelFailed));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <button
      type="button"
      disabled={submitting}
      onClick={() => void cancel()}
      className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 text-[12.5px] font-[900] text-rose-800 hover:bg-rose-100 disabled:cursor-wait disabled:opacity-60"
    >
      <Icon name="cancel" size="sm" />
      {submitting ? copy.canceling : copy.cancelRun}
    </button>
  );
}

function OperationsDatum({
  label,
  value,
  mono = false,
}: {
  label: string;
  value?: string;
  mono?: boolean;
}) {
  if (!value) return null;
  return (
    <div className="min-w-0 rounded-[10px] border border-[color:var(--ol-line)] bg-white px-3 py-2">
      <dt className="text-[10.5px] font-black uppercase tracking-[0.05em] text-[color:var(--ol-subtle)]">
        {label}
      </dt>
      <dd className={`mt-1 break-all text-[11.5px] font-bold text-[color:var(--ol-ink)] ${mono ? "font-mono" : ""}`}>
        {value}
      </dd>
    </div>
  );
}

function formatRuntimeTime(value: string, locale: Locale): string {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return "—";
  return new Intl.DateTimeFormat(locale === "zh" ? "zh-CN" : "en-US", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(parsed);
}

function RequirementEvidencePanel({ locale, evidence }: { locale: Locale; evidence?: RunRequirementEvidenceData }) {
  const copy =
    locale === "zh"
      ? {
          title: "任务要求证据",
          empty: "这次运行没有绑定任务 ID。调用方提供 `metadata.task_id` 时，这里会展示 Skill 与 MCP 要求的匹配情况。",
          requiredSkill: "要求 Skill",
          noDeclared: "未声明",
          matchedSkill: "命中 Skill",
          noMatch: "未命中",
          missingSkill: "缺失 Skill",
          noMissing: "无缺失",
          requiredMCP: "要求 MCP",
          usedMCP: "本次使用 MCP",
          noMCPRun: "未通过 MCP 工具运行",
          viewTask: "关联任务",
        }
      : {
          title: "Requirement evidence",
          empty: "This run is not linked to a task ID. When a caller supplies `metadata.task_id`, this panel shows how the run matched the Skill and MCP requirements.",
          requiredSkill: "Required Skills",
          noDeclared: "None declared",
          matchedSkill: "Matched Skills",
          noMatch: "No matches",
          missingSkill: "Missing Skills",
          noMissing: "None missing",
          requiredMCP: "Required MCP",
          usedMCP: "MCP used in this run",
          noMCPRun: "Not run through MCP tools",
          viewTask: "Linked task",
        };
  if (!evidence) {
    return (
      <div className="ol-panel ol-panel-pad">
        <strong className="text-[14px] font-[900] text-[color:var(--ol-ink)]">{copy.title}</strong>
        <p className="mt-2 text-[12.5px] leading-[1.55] text-[color:var(--ol-muted)]">
          {copy.empty}
        </p>
      </div>
    );
  }

  const chip = evidence.coverage_status === "covered" ? "ol-chip-green" : evidence.coverage_status === "partial" ? "ol-chip-blue" : "ol-chip-amber";

  return (
    <div className="ol-panel ol-panel-pad">
      <div className="flex items-start justify-between gap-3">
        <strong className="text-[14px] font-[900] text-[color:var(--ol-ink)]">{copy.title}</strong>
        <span className={`ol-chip ${chip}`}>{coverageStatusLabel(evidence.coverage_status, locale)}</span>
      </div>
      <div className="mt-3 grid gap-3">
        <EvidenceGroup title={copy.requiredSkill} items={evidence.required_skill_ids} empty={copy.noDeclared} />
        <EvidenceGroup title={copy.matchedSkill} items={evidence.matched_skill_ids} empty={copy.noMatch} tone="green" />
        <EvidenceGroup title={copy.missingSkill} items={evidence.missing_skill_ids} empty={copy.noMissing} tone="amber" />
        <EvidenceGroup title={copy.requiredMCP} items={evidence.required_mcp_tools} empty={copy.noDeclared} />
        <EvidenceGroup title={copy.usedMCP} items={evidence.used_mcp_tools} empty={copy.noMCPRun} tone="blue" />
        <div className="text-[12px] font-black text-[color:var(--ol-muted)]">
          {copy.viewTask}: <code>{evidence.task_id}</code>
        </div>
      </div>
    </div>
  );
}

function EvidenceStat({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="rounded-[12px] border border-[color:var(--ol-line)] bg-white p-3">
      <div className="text-[11px] font-black uppercase tracking-[0.06em] text-[color:var(--ol-subtle)]">
        {label}
      </div>
      <div className="mt-1 truncate text-[15px] font-black text-[color:var(--ol-ink)]">
        {value}
      </div>
    </div>
  );
}

function EvidenceGroup({
  title,
  items,
  empty,
  tone,
}: {
  title: string;
  items: string[];
  empty: string;
  tone?: "green" | "blue" | "amber";
}) {
  const toneClass = tone === "green" ? "ol-chip-green" : tone === "blue" ? "ol-chip-blue" : tone === "amber" ? "ol-chip-amber" : "";
  return (
    <div>
      <div className="text-[11px] font-black uppercase tracking-[0.06em] text-[color:var(--ol-subtle)]">
        {title}
      </div>
      <div className="mt-1.5 flex flex-wrap gap-1.5">
        {items.length > 0 ? (
          items.map((item) => (
            <span key={item} className={`ol-chip ${toneClass}`}>
              {item}
            </span>
          ))
        ) : (
          <span className="text-[12px] font-bold text-[color:var(--ol-muted)]">{empty}</span>
        )}
      </div>
    </div>
  );
}

type ReplayMessage = {
  id: string;
  role: string;
  content: string;
  payload: Record<string, unknown>;
  created_at?: string;
  event_sequence?: number | null;
  synthetic?: boolean;
};

function RunMessagesPanel({
  locale,
  run,
  messages,
}: {
  locale: Locale;
  run: ViewRun;
  messages: RunMessageData[];
}) {
  const copy =
    locale === "zh"
      ? {
          title: "消息回放",
          emptyMessage: "（空消息）",
          empty: "暂无可回放消息。",
          inputFallback: "请求输入",
          outputFallback: "最终输出",
          errorFallback: "运行错误",
          structured: "结构化内容",
          synthetic: "详情补全",
          messagesUnit: "条消息",
        }
      : {
          title: "Message replay",
          emptyMessage: "(empty message)",
          empty: "No replayable messages yet.",
          inputFallback: "Request input",
          outputFallback: "Final output",
          errorFallback: "Run error",
          structured: "Structured content",
          synthetic: "Added from run details",
          messagesUnit: "messages",
        };
  const replayMessages = buildReplayMessages(run, messages, locale, {
    input: copy.inputFallback,
    output: copy.outputFallback,
    error: copy.errorFallback,
  });
  return (
    <div className="ol-panel overflow-hidden">
      <div className="ol-panel-head">
        <strong>{copy.title}</strong>
        <span className="ol-chip ol-chip-blue">
          {replayMessages.length} {copy.messagesUnit}
        </span>
      </div>
      {replayMessages.length > 0 ? (
        <div className="grid gap-3 p-5">
          {replayMessages.map((message) => {
            const hasPayload = hasObjectContent(message.payload);
            return (
              <article
                key={message.id}
                className="rounded-[14px] border border-[color:var(--ol-line)] bg-white p-4"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className={messageRoleChip(message.role)}>{messageRoleLabel(message.role, locale)}</span>
                  {message.event_sequence ? (
                    <span className="font-mono text-[11.5px] font-black text-[color:var(--ol-muted)]">
                      #{message.event_sequence}
                    </span>
                  ) : null}
                  <span className="text-[11.5px] font-bold text-[color:var(--ol-subtle)]">
                    <ClientRunTime
                      value={message.created_at ?? ""}
                      locale={locale}
                      kind="message"
                    />
                  </span>
                  {message.synthetic ? <span className="ol-chip">{copy.synthetic}</span> : null}
                </div>
                <AgentMarkdown className="mt-3">
                  {message.content || copy.emptyMessage}
                </AgentMarkdown>
                {hasPayload ? (
                  <details className="mt-3 rounded-[12px] border border-[color:var(--ol-line)] bg-[color:var(--ol-soft)] p-3">
                    <summary className="cursor-pointer text-[11.5px] font-black text-[color:var(--ol-muted)]">
                      {copy.structured}
                    </summary>
                    <pre className="mt-2 max-h-80 max-w-full overflow-auto whitespace-pre-wrap break-words rounded-[10px] bg-[#102033] p-3 text-[11.5px] leading-relaxed text-white">
                      <code>{JSON.stringify(message.payload, null, 2)}</code>
                    </pre>
                  </details>
                ) : null}
              </article>
            );
          })}
        </div>
      ) : (
        <div className="p-5 text-[13px] font-semibold text-[color:var(--ol-muted)]">
          {copy.empty}
        </div>
      )}
    </div>
  );
}

function buildReplayMessages(
  run: ViewRun,
  messages: RunMessageData[],
  locale: Locale,
  fallback: { input: string; output: string; error: string },
): ReplayMessage[] {
  const items: ReplayMessage[] = messages.map((message) => ({
    ...message,
    payload: message.payload ?? {},
  }));
  const hasUserMessage = items.some((message) => message.role === "user");
  if (!hasUserMessage && hasObjectContent(run.input)) {
    items.unshift({
      id: `${run.id}:input`,
      role: "user",
      content: payloadText(run.input, fallback.input, locale),
      payload: run.input,
      synthetic: true,
    });
  }
  if (run.status === "success" && hasObjectContent(run.output)) {
    items.push({
      id: `${run.id}:output`,
      role: "result",
      content: payloadText(run.output, fallback.output, locale),
      payload: run.output,
      synthetic: true,
    });
  }
  if (["failed", "timeout", "canceled"].includes(run.status) && run.error) {
    items.push({
      id: `${run.id}:error`,
      role: "error",
      content: run.error || fallback.error,
      payload: {
        error: run.error,
        status: run.status,
      },
      synthetic: true,
    });
  }
  return items;
}

function hasObjectContent(value?: Record<string, unknown>): boolean {
  return !!value && Object.keys(value).length > 0;
}

function payloadText(payload: Record<string, unknown>, fallback: string, locale: Locale): string {
  for (const key of ["text", "content", "message", "summary", "result", "answer", "final", "response"]) {
    const raw = payload[key];
    if (typeof raw === "string" && raw.trim()) {
      return raw.trim();
    }
  }
  return locale === "zh"
    ? `${fallback}已生成，展开查看完整 JSON。`
    : `${fallback} is available. Expand to view the full JSON.`;
}

function messageRoleLabel(role: string, locale: Locale): string {
  if (role === "user") return locale === "zh" ? "用户" : "User";
  if (role === "agent") return "Agent";
  if (role === "tool") return "Tool";
  if (role === "platform") return locale === "zh" ? "系统" : "System";
  if (role === "result") return locale === "zh" ? "结果" : "Result";
  if (role === "error") return locale === "zh" ? "错误" : "Error";
  return role;
}

function messageRoleChip(role: string): string {
  if (role === "agent") return "ol-chip ol-chip-green";
  if (role === "user") return "ol-chip ol-chip-mint";
  if (role === "tool") return "ol-chip ol-chip-blue";
  if (role === "result") return "ol-chip ol-chip-green";
  if (role === "error") return "ol-chip ol-chip-amber";
  return "ol-chip";
}

function formatMessageTime(value: string, locale: Locale): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString(locale === "zh" ? "zh-CN" : "en-US", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function ClientRunTime({
  value,
  locale,
  kind,
}: {
  value: string;
  locale: Locale;
  kind: "runtime" | "message";
}) {
  const hydrated = useSyncExternalStore(subscribeHydration, clientHydrated, serverHydrated);
  const formatted = hydrated
    ? kind === "runtime"
      ? formatRuntimeTime(value, locale)
      : formatMessageTime(value, locale)
    : value
      ? "—"
      : "";
  return <time dateTime={value || undefined}>{formatted}</time>;
}

function subscribeHydration() {
  return () => {};
}

function clientHydrated() {
  return true;
}

function serverHydrated() {
  return false;
}

function StatCell({
  label,
  value,
  divider = true,
}: {
  label: string;
  value: string;
  divider?: boolean;
}) {
  return (
    <div
      className="grid"
      style={{
        borderLeft: divider ? "1px solid var(--ol-line)" : "0",
        paddingLeft: divider ? 22 : 0,
      }}
    >
      <span className="font-mono text-[24px] font-[950] leading-tight tracking-tight text-[color:var(--ol-ink)]">
        {value}
      </span>
      <span className="mt-1 text-[12px] font-[800] text-[color:var(--ol-muted)]">{label}</span>
    </div>
  );
}

function MetaRow({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="grid grid-cols-[68px_1fr] items-baseline gap-2">
      <span className="text-[11.5px] font-[800] text-[color:var(--ol-muted)]">{label}</span>
      <span
        className={`truncate text-[12.5px] font-[900] text-[color:var(--ol-ink)] ${mono ? "font-mono" : ""}`}
      >
        {value}
      </span>
    </div>
  );
}

function DeliveryRow({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone: "green" | "amber" | "mint";
}) {
  const chip =
    tone === "green" ? "ol-chip-green" : tone === "amber" ? "ol-chip-amber" : "ol-chip-mint";
  return (
    <div className="flex items-center justify-between gap-3 rounded-[12px] border border-[color:var(--ol-line)] bg-white px-3 py-2">
      <span className="text-[12.5px] font-bold text-[color:var(--ol-muted)]">{label}</span>
      <span className={`ol-chip ${chip}`}>{value}</span>
    </div>
  );
}

function DeliveryActionRow({
  label,
  value,
  tone,
  href,
  actionLabel,
}: {
  label: string;
  value: string;
  tone: "green" | "amber" | "mint";
  href: string;
  actionLabel: string;
}) {
  const chip =
    tone === "green" ? "ol-chip-green" : tone === "amber" ? "ol-chip-amber" : "ol-chip-mint";
  return (
    <div className="flex items-center justify-between gap-2 rounded-[12px] border border-[color:var(--ol-line)] bg-white px-3 py-2">
      <span className="min-w-0 text-[12.5px] font-bold text-[color:var(--ol-muted)]">{label}</span>
      <div className="flex shrink-0 items-center gap-1.5">
        <span className={`ol-chip ${chip}`}>{value}</span>
        {href ? (
          <Link
            href={href}
            className="inline-flex h-6 items-center justify-center rounded-lg border border-[color:var(--ol-line)] bg-[color:var(--ol-soft)] px-2 text-[11.5px] font-black text-[color:var(--ol-primary-dark)] hover:border-[color:var(--ol-primary)]/40"
          >
            {actionLabel}
          </Link>
        ) : null}
      </div>
    </div>
  );
}

function NextActionPanel({ locale, action }: { locale: Locale; action?: RunNextAction }) {
  const copy =
    locale === "zh"
      ? {
          fallbackLabel: "查看结果并决定下一步",
          fallbackHint: "运行详情会根据状态、Agent 输出和投递设置给出下一步动作。你也可以先查看输出，或返回任务调整需求。",
          title: "下一步建议",
          agent: "Agent 建议",
          platform: "系统建议",
          open: "打开下一步",
        }
      : {
          fallbackLabel: "Review the result and choose the next step",
          fallbackHint: "Run detail suggests a next step based on status, Agent output, and delivery settings. You can review output or return to the task loop first.",
          title: "Suggested next step",
          agent: "Agent suggestion",
          platform: "System suggestion",
          open: "Open next step",
        };
  const label = action?.label ?? copy.fallbackLabel;
  const hint =
    action?.hint ??
    copy.fallbackHint;
  const href = action?.href;
  const isHash = href?.startsWith("#");
  const isInternal = href?.startsWith("/");

  return (
    <div
      className="ol-panel ol-panel-pad"
      style={{ background: "linear-gradient(135deg, #effbf8, #fff)" }}
    >
      <div className="flex items-center justify-between gap-2">
        <strong className="text-[13px] font-[900] text-[color:var(--ol-primary-dark)]">
          {copy.title}
        </strong>
        {action?.source ? (
          <span className="ol-chip ol-chip-mint">{action.source === "agent" ? copy.agent : copy.platform}</span>
        ) : null}
      </div>
      <div className="mt-2 text-[14px] font-black text-[color:var(--ol-ink)]">{label}</div>
      <p className="mt-1.5 text-[12.5px] leading-[1.55] text-[color:var(--ol-muted)]">
        {hint}
      </p>
      {href ? (
        isInternal || isHash ? (
          <Link
            href={href}
            className="mt-3 inline-flex items-center gap-1 text-[12.5px] font-[900] text-[color:var(--ol-primary-dark)] hover:underline"
          >
            {copy.open} <Icon name="arrow-up-right" size="sm" />
          </Link>
        ) : (
          <a
            href={href}
            target="_blank"
            rel="noreferrer"
            className="mt-3 inline-flex items-center gap-1 text-[12.5px] font-[900] text-[color:var(--ol-primary-dark)] hover:underline"
          >
            {copy.open} <Icon name="arrow-up-right" size="sm" />
          </a>
        )
      ) : null}
    </div>
  );
}

function RunDetailLiveUpdates({
  runId,
  status,
  liveState,
}: {
  runId: string;
  status: string;
  liveState?: {
    dispatch_state?: string;
    cancel_state?: string;
    attempt_count?: number;
    active_attempt_id?: string;
  };
}) {
  const router = useRouter();
  const { fetch: apiFetch, isAuthenticated } = useApi();
  useEffect(() => {
    if (!isAuthenticated) return;
    const controller = new AbortController();
    void watchRunStatus({
      runId,
      status,
      liveState,
      signal: controller.signal,
      fetchRun: (path, options) => apiFetch(path, options),
      onChange: () => router.refresh(),
    });
    return () => controller.abort();
  }, [apiFetch, isAuthenticated, liveState, router, runId, status]);
  return null;
}
