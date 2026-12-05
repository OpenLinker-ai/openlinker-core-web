import Link from "next/link";
import { ArrowLeft, Package } from "lucide-react";
import { SkillQuickInstall } from "@/components/skills/skill-quick-install";
import { skillInstallMessages } from "@/messages/skill-install";
import { ResourceNavigation, ResourceNextStep } from "@/components/resources/resource-navigation";
import { ResourceAnchorRedirect } from "@/components/resources/resource-anchor-redirect";
import { skillSectionHref, type SkillSection } from "@/lib/resource-journey";
import { resourceJourneyMessages } from "@/messages/resource-journey";
import { ResourceMetadataCard } from "@/components/resources/resource-metadata";
import { notFound, redirect } from "next/navigation";
import { Topbar } from "@/components/layout/topbar";
import { PublicSkillActions } from "@/components/skills/public-skill-actions";
import { PublicSkillFiles } from "@/components/skills/public-skill-files";
import { apiFetch, ApiError } from "@/lib/api";
import { getLocale } from "@/lib/i18n-server";
import {
  skillVersionPath,
  resourceReturnPath,
  withResourceReturn,
} from "@/lib/resource-sharing.mjs";
import type {
  SkillPackage,
  SkillPackageVersion,
  SkillPackageContents,
} from "@/lib/skill-packages";
import { resourceSharingMessages } from "@/messages/resource-sharing";
import { resourceUseMessages } from "@/messages/resource-use";
import { capabilityPath } from "@/lib/extension-directory.mjs";
type Version = SkillPackageVersion & {
  contents: Omit<SkillPackageContents, "files"> & { files?: Record<string, string> };
  local_install_compatible?: boolean;
  visibility: string;
};
async function load<T>(path: string): Promise<T> {
  try {
    return await apiFetch<T>(path, { cache: "no-store" });
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) notFound();
    throw e;
  }
}
export async function PublicSkillPage({
  packageId,
  versionId,
  returnTo,
  section = "overview",
}: {
  packageId: string;
  versionId?: string;
  returnTo?: unknown;
  section?: SkillSection;
}) {
  const locale = await getLocale();
  const c = resourceSharingMessages[locale];
  const u = resourceUseMessages[locale];
  const install = skillInstallMessages[locale];
  const directory = resourceReturnPath(returnTo);
  const j = resourceJourneyMessages[locale];
  const href = (view: SkillSection, id = versionId!) => skillSectionHref(packageId, id, view, directory);
  const item = await load<SkillPackage>(
    `/api/v1/skill-packages/${encodeURIComponent(packageId)}`,
  );
  if (!versionId) {
    if (!item.versions.length) notFound();
    redirect(
      withResourceReturn(
        skillVersionPath(item.id, item.versions[0].id),
        directory,
      ),
    );
  }
  const version = await load<Version>(
    `/api/v1/skill-packages/${encodeURIComponent(packageId)}/versions/${encodeURIComponent(versionId)}${section === "files" ? "" : "/metadata"}`,
  );
  const content = version.contents;
  const compatible = version.local_install_compatible === true;
  // Only explicit metadata crosses a client component boundary outside /files.
  const actionVersion: SkillPackageVersion = {
    id: version.id, version: version.version, digest: version.digest,
    providers: version.providers, capability_ids: version.capability_ids, created_at: version.created_at,
  };
  const quickInstall = <SkillQuickInstall key={version.id} repositoryUrl={version.publication_metadata?.repository_url} name={content.name} compatible={compatible} locale={locale} filesHref={href("files")} />;
  const published = version.published_at
    ? new Date(version.published_at)
    : null;
  const publishedDate =
    published && Number.isFinite(published.getTime())
      ? published.toISOString()
      : null;
  return (
    <>
      <Topbar />
      <main className="mx-auto max-w-7xl px-5 py-9 md:px-8">
        <Link href={directory} className="inline-flex items-center gap-1.5 text-sm font-semibold text-[color:var(--ol-muted)] hover:text-[color:var(--ol-ink)]">
          <ArrowLeft size={15} aria-hidden />
          {c.returnDirectory}
        </Link>
        <header className="mb-6 mt-5 flex max-w-4xl gap-4">
          <span className="grid size-12 shrink-0 place-items-center rounded-[14px] bg-[color:var(--ol-mint)] text-[color:var(--ol-primary)]">
            <Package size={22} aria-hidden />
          </span>
          <div className="min-w-0">
          <h1 className="break-words text-2xl font-black md:text-3xl">
            {content.name}
          </h1>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[color:var(--ol-muted)]">
            <code className="break-all">{version.version}</code>
            <span aria-hidden>·</span>
            <span>{item.visibility === "unlisted" ? c.unlisted : c.public}</span>
          </div>
          <p className="mt-3 text-sm leading-relaxed text-[color:var(--ol-muted)]">
            {content.description}
          </p>
          {item.versions.length > 1 && section !== "versions" && <details className="mt-4 text-sm">
            <summary className="cursor-pointer font-semibold">{c.versions} · {version.version}</summary>
            <div className="mt-3 flex flex-wrap gap-2">{item.versions.map(v => <Link key={v.id} href={href(section, v.id)} aria-current={v.id === version.id ? "page" : undefined} className="ol-chip">{v.version}</Link>)}</div>
          </details>}
          </div>
        </header>
        {section === "overview" && <ResourceAnchorRedirect targets={{
          "#use-version": href("use"), "#skill-files": href("files"), "#skill-versions": href("versions"),
        }} />}
        <ResourceNavigation locale={locale} links={([
          ["overview", j.overview], ["files", j.files], ["versions", j.versions], ["use", install.associate], ["install", install.title],
        ] as [SkillSection, string][]).map(([view, label]) => ({ href: href(view), label, current: section === view }))} />
        {section === "overview" && <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
          <aside
            id="skill-overview"
            aria-label={u.overview}
            className="ol-panel scroll-mt-32 space-y-4 p-5 lg:sticky lg:top-24 lg:order-2"
          >
            <Link className="ol-mini-btn ol-mini-btn-primary w-full justify-center" href={href("use")}>{install.associate}</Link>
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
              <dt className="text-[color:var(--ol-muted)]">{c.providers}</dt>
              <dd>{version.providers.join(" · ")}</dd>
              <dt className="text-[color:var(--ol-muted)]">{c.requirements}</dt>
              <dd className="break-words">{content.required_commands?.join(", ") || c.none}</dd>
            </dl>
              {version.capability_ids.length > 0 && (
                <>
                  <h3 className="text-sm text-[color:var(--ol-muted)]">{c.capabilities}</h3>
                  <div className="flex flex-wrap gap-2">
                    {version.capability_ids.map((id) => (
                      <Link
                        className="ol-chip"
                        key={id}
                        href={capabilityPath(id)}
                      >
                        {id}
                      </Link>
                    ))}
                  </div>
                </>
              )}
              {!compatible && (
                <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
                  {install.incompatible}
                </p>
              )}
          </aside>
          <div className="min-w-0 space-y-6 lg:order-1">
            {quickInstall}
            <ResourceMetadataCard
              metadata={version.publication_metadata}
              version={version.version}
              locale={locale}
            />
            <ResourceNextStep title={j.readFirst} hint={j.readHint} href={href("files")} label={j.files} />
          </div>
        </div>}
        <div className="max-w-4xl space-y-6">
          {section === "files" && <>
            <div id="skill-files" className="scroll-mt-32">
              <PublicSkillFiles
                key={version.id}
                files={content.files ?? {}}
                locale={locale}
              />
            </div>
            <ResourceNextStep title={j.nextUse} hint={j.nextHint} href={href("use")} label={install.associate} />
          </>}
          {section === "versions" && <section
              id="skill-versions"
              className="ol-panel scroll-mt-32 space-y-4 p-6"
            >
              <h2 className="text-lg font-bold">{u.sourceTitle}</h2>
              <p className="text-xs leading-relaxed text-[color:var(--ol-muted)]">
                {u.sourceNote}
              </p>
              {publishedDate && (
                <p className="text-sm">
                  {u.publishedAt}:{" "}
                  <time dateTime={publishedDate}>
                    {publishedDate.slice(0, 16).replace("T", " ")}
                  </time>
                </p>
              )}
              <h3 className="font-bold">{c.versions}</h3>
              <div className="flex flex-wrap gap-2">
                {item.versions.map((v) => (
                  <Link
                    className="ol-chip"
                    aria-current={v.id === version.id ? "page" : undefined}
                    href={href(section, v.id)}
                    key={v.id}
                  >
                    {v.version}
                  </Link>
                ))}
              </div>
              <h3 className="font-bold">{c.digest}</h3>
              <code className="block break-all text-xs">{version.digest}</code>
              <p className="text-xs text-[color:var(--ol-muted)]">
                {c.digestHint}
              </p>
            </section>}
          {section === "install" && quickInstall}
          {section === "use" && <>
            <section id="use-version" className="ol-panel p-6">
              <h2 className="mb-5 text-lg font-bold">{install.associate}</h2>
              <PublicSkillActions key={version.id} packageId={item.id} version={actionVersion} locale={locale} associateOnly />
            </section>
            <ResourceNextStep title={install.title} hint={install.upstream} href={href("install")} label={install.title} />
          </>}
        </div>
      </main>
    </>
  );
}
