import { resourceDirectoryQuery } from "@/lib/resource-sharing.mjs";
import { Topbar } from "@/components/layout/topbar";
import { ResourceDirectory } from "@/components/resources/resource-directory";
import { ExtensionShell } from "@/components/resources/extension-shell";
import { CatalogBrowser } from "@/components/catalog/catalog-browser";
import { fetchCatalogRegistries } from "@/lib/catalog-server";
import { readCatalogQuery } from "@/lib/catalog.mjs";
import { getLocale } from "@/lib/i18n-server";
import { extensionDirectoryMessages } from "@/messages/extension-directory";
import { resourceSharingMessages } from "@/messages/resource-sharing";
export const dynamic = "force-dynamic";
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [locale, sp, registries] = await Promise.all([
    getLocale(),
    searchParams,
    fetchCatalogRegistries(),
  ]);
  const catalog = registries.length > 0;
  return (
    <>
      <Topbar />
      <ExtensionShell
        locale={locale}
        type="mcp"
      >
        {catalog ? (
          <CatalogBrowser
            locale={locale}
            kind="mcp"
            registries={registries}
            initial={readCatalogQuery(sp)}
          />
        ) : (
          <ResourceDirectory
            locale={locale}
            mcp
            {...resourceDirectoryQuery(sp, true)}
          />
        )}
      </ExtensionShell>
    </>
  );
}

export async function generateMetadata() {
  const locale = await getLocale();
  return {
    title: `${resourceSharingMessages[locale].mcpTitle} · ${extensionDirectoryMessages[locale].title}`,
    description: resourceSharingMessages[locale].mcpLead,
  };
}
