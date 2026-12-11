import { permanentRedirect } from "next/navigation";
import { resourceDirectoryQuery } from "@/lib/resource-sharing.mjs";
import { legacySkillsTarget } from "@/lib/extension-directory.mjs";
import { ResourceDirectory } from "@/components/resources/resource-directory";
import { ExtensionShell } from "@/components/resources/extension-shell";
import { CatalogBrowser } from "@/components/catalog/catalog-browser";
import { fetchCatalogRegistries } from "@/lib/catalog-server";
import { readCatalogQuery } from "@/lib/catalog.mjs";
import { Topbar } from "@/components/layout/topbar";
import { getLocale } from "@/lib/i18n-server";
import { extensionDirectoryMessages } from "@/messages/extension-directory";
import { skillPackageMessages } from "@/messages/skill-package";

export async function generateMetadata() {
  const locale = await getLocale();
  return {
    title: extensionDirectoryMessages[locale].title,
    description: skillPackageMessages[locale].publicDescription,
  };
}

export default async function SkillsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const raw = await searchParams;
  const legacy = legacySkillsTarget(raw);
  if (legacy) permanentRedirect(legacy);
  const [locale, registries] = await Promise.all([
    getLocale(),
    fetchCatalogRegistries(),
  ]);
  const catalog = registries.length > 0;
  return (
    <>
      <Topbar />
      <ExtensionShell
        locale={locale}
        type="skill"
      >
        {catalog ? (
          <CatalogBrowser
            locale={locale}
            kind="skills"
            registries={registries}
            initial={readCatalogQuery(raw)}
          />
        ) : (
          <ResourceDirectory locale={locale} {...resourceDirectoryQuery(raw)} />
        )}
      </ExtensionShell>
    </>
  );
}
