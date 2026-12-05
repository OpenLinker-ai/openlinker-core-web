import { Topbar } from "@/components/layout/topbar";
import { SkillsRegistry } from "@/components/skills/skills-registry";
import { getLocale } from "@/lib/i18n-server";
import { fetchSkills } from "@/lib/skills";
import { capabilityDirectoryMessages } from "@/messages/capability-directory";

export async function generateMetadata() {
  const locale = await getLocale();
  const copy = capabilityDirectoryMessages[locale];
  return { title: copy.title, description: copy.lead };
}

export default async function CapabilitiesPage() {
  const locale = await getLocale();
  const skills = await fetchSkills({ locale }).catch(() => []);
  const copy = capabilityDirectoryMessages[locale];
  return (
    <>
      <Topbar />
      <main className="mx-auto max-w-7xl px-4 pb-16 pt-8 sm:px-6 md:pt-10">
        <header className="mb-6">
          <h1 className="text-3xl font-black tracking-tight text-[color:var(--ol-ink)]">{copy.title}</h1>
          <p className="mt-2 max-w-3xl text-[15px] leading-relaxed text-[color:var(--ol-muted)]">{copy.lead}</p>
        </header>
        <SkillsRegistry locale={locale} skills={skills} />
      </main>
    </>
  );
}
