import { notFound, redirect } from "next/navigation";

import { RunRequests } from "@/components/collaboration/requests";
import { Topbar } from "@/components/layout/topbar";
import { MyWorkspaceSwitcher } from "@/components/my/workspace-switcher";
import {
  RunDetail,
  type RunArtifactData,
  type RunDetailData,
  type RunMessageData,
} from "@/components/run/run-detail";
import { ApiError, apiFetchAuthed } from "@/lib/api";
import { auth } from "@/lib/auth";
import { getLocale } from "@/lib/i18n-server";
import { getPlatformFeatures } from "@/lib/platform-features-server";

export async function generateMetadata() {
  const locale = await getLocale();
  return locale === "zh"
    ? { title: "运行详情", description: "OpenLinker 运行详情" }
    : { title: "Run Detail", description: "OpenLinker run detail" };
}

export default async function RunDetailAliasPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;

  const session = await auth();
  const locale = await getLocale();
  if (!session) redirect(`/login?callbackUrl=/run/${encodeURIComponent(id)}`);

  const encodedID = encodeURIComponent(id);
  const featuresPromise = getPlatformFeatures();
  let run: RunDetailData;
  let artifacts: RunArtifactData[] = [];
  let messages: RunMessageData[] = [];
  try {
    const runPromise = apiFetchAuthed<RunDetailData>(`/api/v1/runs/${encodedID}`);
    const artifactDataPromise = apiFetchAuthed<{ items: RunArtifactData[] }>(
      `/api/v1/runs/${encodedID}/artifacts`,
    ).catch(() => ({ items: [] }));
    const messageDataPromise = apiFetchAuthed<{ items: RunMessageData[] }>(
      `/api/v1/runs/${encodedID}/messages`,
    ).catch(() => ({ items: [] }));

    const [runData, artifactData, messageData] = await Promise.all([
      runPromise,
      artifactDataPromise,
      messageDataPromise,
    ]);
    run = runData;
    artifacts = artifactData.items ?? [];
    messages = messageData.items ?? [];
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) notFound();
    throw error;
  }
  const features = await featuresPromise;

  return (
    <>
      <Topbar />
      <main className="mx-auto max-w-7xl px-6 pb-16 pt-8">
        <MyWorkspaceSwitcher locale={locale} />
        <div className="mt-6">
          <RunDetail
            locale={locale}
            run={run}
            artifacts={artifacts}
            messages={messages}
            presenceEnabled={features.agentPresence}
            sharingEnabled={Boolean(features.agentSharing)}
          />
          {features.agentInteractions && <RunRequests locale={locale} runId={run.run_id}/>}
        </div>
      </main>
    </>
  );
}
