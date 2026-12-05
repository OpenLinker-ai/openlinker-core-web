import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";
import { JSDOM } from "jsdom";
import ts from "typescript";
const sourceRoot = new URL("../src/", import.meta.url);
const mocks = {
  "@/lib/auth": 'export const auth=async()=>globalThis.resourceTestSession===null?null:{jwt:"synthetic",user:{id:"owner"}};',
  "@/components/playground/runner": 'import React from "react"; export const PlaygroundRunner=p=>{globalThis.resourceTestRunnerProps=p;return React.createElement("div", {"data-testid":"runner"});};',
  "@/hooks/use-api":
    "const fetch=(...a)=>globalThis.resourceTestFetch(...a);export const useApi=()=>({isAuthenticated:globalThis.resourceTestAuthenticated!==false,fetch:globalThis.resourceTestFetchOverride??fetch});",
  "@tanstack/react-query":
    "export const useQueryClient=()=>({invalidateQueries:async()=>{}});",
  "next/navigation":
    'export const notFound=()=>{throw new Error("NOT_FOUND")}; export const redirect=url=>{throw new Error("REDIRECT:"+url)}; export const usePathname=()=>window.location.pathname;export const useSearchParams=()=>new URLSearchParams(window.location.search);export const useRouter=()=>({push:(url)=>{globalThis.resourceTestDestination=url;},replace:(url)=>{globalThis.resourceTestDestination=url;}});',
  "next/link":
    'import React from "react"; export default function Link(p){return React.createElement("a",p,p.children);}',
  "@/components/auth/auth-link":
    'import React from "react"; export const AuthLink=(p)=>React.createElement("a",p,p.children);',
  "@/lib/api":
    "export const apiFetch=(...a)=>globalThis.resourceTestPublicFetch(...a); export class ApiError extends Error {constructor(status){super();this.status=status;}}; export const localizedErrorMessage=(e,l,f)=>f;",
  "@/lib/i18n-server": 'export const getLocale=async()=>"en";',
  "@/components/layout/topbar": "export const Topbar=()=>null;",
  sonner: "export const toast={success:()=>{}};",
};
registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL?.startsWith("data:") && specifier === "react")
      return next(specifier, { ...context, parentURL: import.meta.url });
    if (Object.hasOwn(mocks, specifier))
      return {
        url: "data:text/javascript," + encodeURIComponent(mocks[specifier]),
        shortCircuit: true,
      };
    if (
      specifier.startsWith(".") &&
      context.parentURL?.startsWith(sourceRoot.href)
    ) {
      const path = fileURLToPath(new URL(specifier, context.parentURL));
      const found = [path, path + ".ts", path + ".tsx"].find(existsSync);
      if (found) return next(pathToFileURL(found).href, context);
    }
    if (specifier.startsWith("@/")) {
      const p = fileURLToPath(new URL(specifier.slice(2), sourceRoot));
      const found = [p, p + ".ts", p + ".tsx"].find(existsSync);
      assert.ok(found, p);
      return next(pathToFileURL(found).href, context);
    }
    return next(specifier, context);
  },
  load(url, context, next) {
    if (url.startsWith(sourceRoot.href) && url.endsWith(".json"))
      return {
        format: "module",
        shortCircuit: true,
        source: "export default " + readFileSync(new URL(url), "utf8"),
      };
    if (url.startsWith(sourceRoot.href) && /\.tsx?$/.test(url))
      return {
        format: "module",
        shortCircuit: true,
        source: ts.transpileModule(readFileSync(new URL(url), "utf8"), {
          compilerOptions: {
            module: ts.ModuleKind.ESNext,
            jsx: ts.JsxEmit.ReactJSX,
            target: ts.ScriptTarget.ES2022,
          },
        }).outputText,
      };
    return next(url, context);
  },
});
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://web.example.test/skills",
  pretendToBeVisual: true,
});
for (const key of [
  "window",
  "self",
  "document",
  "navigator",
  "HTMLElement",
  "Element",
  "MouseEvent",
  "Event",
  "PopStateEvent",
])
  Object.defineProperty(globalThis, key, {
    configurable: true,
    value: dom.window[key],
  });
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const { act, createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { SkillPublicationControls, PublicSkillActions } = await import(
  "../src/components/skills/public-skill-actions.tsx"
);
const { PublicSkillFiles } = await import(
  "../src/components/skills/public-skill-files.tsx"
);
const { RouteTransitionFeedback } = await import(
  "../src/components/layout/route-transition-feedback.tsx"
);
const { CopyContent } = await import(
  "../src/components/resources/copy-content.tsx"
);
const item = {
  id: "00000000-0000-4000-8000-000000000001",
  visibility: "private",
  name: "fixture",
  versions: [],
};
const version = {
  id: "00000000-0000-4000-8000-000000000002",
  version: "1.0.0",
  digest: "a".repeat(64),
  providers: ["claude"],
  capability_ids: [],
};
const contents = {
  name: "fixture",
  description: "Synthetic content",
  files: { "SKILL.md": "# Instructions", "notes.txt": "notes" },
  required_commands: [],
};
async function mount(component, props, check) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(createElement(component, props)));
    await check(container, root);
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
}
test("publishing uses the reviewed selected version and cannot silently publish on page load", async () => {
  const calls = [];
  globalThis.resourceTestFetch = async (path, options) => {
    calls.push({ path, ...options });
    return {};
  };
  await mount(
    SkillPublicationControls,
    { item, version, contents, locale: "en" },
    async (container) => {
      assert.equal(calls.length, 0);
      const publish = [...container.querySelectorAll("button")].find(
        (b) => b.textContent === "Publish selected version",
      );
      assert.equal(publish.disabled, true);
      await act(async () =>
        container.querySelector('input[type="checkbox"]').click(),
      );
      assert.equal(publish.disabled, false);
      await act(async () => publish.click());
      assert.deepEqual(calls, [
        {
          path: `/api/v1/creator/skill-packages/${item.id}/versions/${version.id}/publication`,
          method: "PUT",
          body: {},
        },
      ]);
      assert.equal(
        container.querySelector('input[type="checkbox"]').checked,
        false,
      );
    },
  );
});
test("public detail imports a digest-pinned private copy and returns to its management page", async () => {
  const calls = [];
  globalThis.resourceTestFetch = async (path, options) => {
    calls.push({ path, ...options });
    return { id: "new-private-copy", version_id: version.id };
  };
  await mount(
    PublicSkillActions,
    { packageId: item.id, version, locale: "en" },
    async (container) => {
      const button = [...container.querySelectorAll("button")].find(
        (b) => b.textContent === "Import only",
      );
      await act(async () => button.click());
      assert.deepEqual(calls[0], {
        path: "/api/v1/creator/skill-packages/imports",
        method: "POST",
        body: {
          source_package_id: item.id,
          source_version_id: version.id,
          expected_digest: version.digest,
        },
      });
      assert.equal(
        globalThis.resourceTestDestination,
        `/hub/skills/new-private-copy?version=${version.id}`,
      );
    },
  );
});
test("untrusted skill Markdown stays inert and is nested under the detail heading", async () => {
  await mount(
    PublicSkillFiles,
    {
      locale: "en",
      files: {
        "SKILL.md":
          "---\nname: demo\n---\n# Document heading\n<script>window.secret=true</script>\n![remote](https://example.test/tracker.png)\n[bad](javascript:alert(1))",
      },
    },
    async (container) => {
      assert.equal(container.querySelectorAll("script,img,h1").length, 0);
      assert.equal(
        container.querySelector("h3")?.textContent,
        "Document heading",
      );
      assert.equal(container.querySelector('a[href^="javascript:"]'), null);
    },
  );
});
test("copy failure exposes a manual fallback even for compact link controls", async () => {
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: {
      writeText: async () => {
        throw new Error("denied");
      },
    },
  });
  await mount(
    CopyContent,
    {
      locale: "en",
      label: "Copy link",
      value: "https://example.test/fixed",
      compact: true,
    },
    async (container) => {
      assert.equal(container.querySelector("pre"), null);
      await act(async () => container.querySelector("button").click());
      assert.match(container.textContent, /Copy failed/);
      assert.equal(
        container.querySelector("pre").textContent,
        "https://example.test/fixed",
      );
    },
  );
});

test("in-page use/configuration anchors do not leave global navigation feedback spinning", async () => {
  await mount(RouteTransitionFeedback, { locale: "en" }, async (container) => {
    await act(async () => {
      window.history.pushState(null, "", "#mcp-connection");
      window.dispatchEvent(new PopStateEvent("popstate"));
      await new Promise((resolve) => setTimeout(resolve, 180));
    });
    assert.equal(container.querySelector('[role="status"]'), null);
  });
});

test("skill downloads do not trigger global navigation feedback", async () => {
  await mount(RouteTransitionFeedback, { locale: "en" }, async (feedback) => {
    await mount(
      PublicSkillActions,
      { packageId: item.id, version, locale: "en", mode: "local" },
      async (container) => {
        const links = [...container.querySelectorAll("a[download]")];
        assert.equal(links.length, 2);
        assert.ok(links.some((a) => a.href.endsWith("/archive.zip")));
        assert.ok(links.some((a) => a.href.endsWith("/bundle.json")));
        for (const link of links) {
          // Prevent JSDOM navigation after the production click listener runs.
          document.addEventListener(
            "click",
            (event) => event.preventDefault(),
            { once: true },
          );
          await act(async () => {
            link.click();
            await new Promise((resolve) => setTimeout(resolve, 180));
          });
          assert.equal(feedback.querySelector('[role="status"]'), null);
        }
      },
    );
  });
});

const { SchemaOverview } = await import(
  "../src/components/resources/schema-overview.tsx"
);
const { McpConnection } = await import(
  "../src/components/resources/mcp-connection.tsx"
);
const { McpDetailPage } = await import(
  "../src/components/resources/mcp-detail-page.tsx"
);
const { PublicSkillPage } = await import(
  "../src/components/skills/public-skill-page.tsx"
);
const { ResourceDirectory } = await import(
  "../src/components/resources/resource-directory.tsx"
);

test("anonymous viewing separates platform import from inert local reading", async () => {
  globalThis.resourceTestAuthenticated = false;
  let calls = 0, copied = "";
  globalThis.resourceTestFetch = async () => { calls++; };
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async v => { copied = v; } } });
  try {
    await mount(PublicSkillActions, { packageId:item.id, version, locale:"en" }, async host => {
      assert.ok([...host.querySelectorAll("a")].some(a=>a.textContent==="Sign in to import"));
      assert.ok(![...host.querySelectorAll("button")].some(b=>b.textContent==="Import only"));
      assert.equal(host.querySelector('a[download]'),null);
    });
    await mount(PublicSkillActions, { packageId:item.id, version, locale:"en",mode:"local" }, async host => {
      assert.ok(![...host.querySelectorAll("a")].some(a=>a.textContent==="Sign in to import"));
      await act(async()=>[...host.querySelectorAll("button")].find(b=>b.textContent==="Copy reading instructions").click());
      assert.match(copied,new RegExp(version.id+"/bundle.json"));
      assert.ok(copied.includes(version.digest)); assert.match(copied,/does not authorize/); assert.equal(calls,0);
    });
  } finally { globalThis.resourceTestAuthenticated = true; }
});

test("switching versions changes every actionable target and clears old copy status", async () => {
  let copied = "";
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: {
      writeText: async (value) => {
        copied = value;
      },
    },
  });
  await mount(
    PublicSkillActions,
    { packageId: item.id, version, locale: "en", mode: "local" },
    async (container, root) => {
      const click = (label) =>
        act(async () =>
          [...container.querySelectorAll("button")]
            .find((b) => b.textContent === label)
            .click(),
        );
      await click("Copy pinned reference");
      assert.ok(copied.endsWith(version.digest));
      const next = {
        ...version,
        id: "00000000-0000-4000-8000-000000000003",
        digest: "b".repeat(64),
      };
      await act(async () =>
        root.render(
          createElement(PublicSkillActions, {
            packageId: item.id,
            version: next,
            mode: "local",
            locale: "en",
          }),
        ),
      );
      assert.ok(
        [...container.querySelectorAll('[role="status"]')].every(
          (el) => !el.textContent,
        ),
      );
      await click("Copy pinned reference");
      assert.ok(copied.includes(next.id));
      assert.ok(copied.endsWith(next.digest));
      assert.ok(!copied.includes("returnTo"));
      await click("Copy reading instructions");
      assert.ok(copied.includes(next.id + "/bundle.json"));
      assert.ok(copied.includes(next.digest));
      assert.ok(!copied.includes(version.digest));
      for (const a of container.querySelectorAll("a[download]"))
        assert.ok(a.href.includes(next.id));
    },
  );
});

test("schema overview renders untrusted descriptions/defaults as text and preserves complex schema", async () => {
  const schema = {
    type: "object",
    properties: {
      query: {
        type: ["string", "null"],
        description: "<img src=x onerror=alert(1)>",
        default: { html: "<script>x</script>" },
      },
      choice: { $ref: "#/definitions/choice" },
    },
    required: ["query"],
    oneOf: [{ required: ["choice"] }],
  };
  await mount(
    SchemaOverview,
    { locale: "en", title: "Inputs", schema },
    async (container) => {
      assert.equal(container.querySelectorAll("script,img").length, 0);
      assert.equal(container.querySelectorAll("tbody tr").length, 2);
      assert.match(
        container.querySelector("tbody").textContent,
        /string \| null/,
      );
      assert.match(container.querySelector("tbody").textContent, /Yes/);
      assert.deepEqual(
        JSON.parse(container.querySelector("pre").textContent),
        schema,
      );
      assert.match(container.textContent, /conditions, nested structures/);
    },
  );
});

test("MCP configuration distinguishes page/protocol links, keeps tokens as placeholders and has scoped tool requirements", async () => {
  await mount(
    McpConnection,
    { locale: "en", agentId: item.id, slug: "demo" },
    async (container) => {
      const protocol = container.querySelector("#call-protocol");
      assert.equal(protocol.open, false);
      assert.equal(protocol.querySelectorAll('section[id^="tool-"]').length, 6);
      assert.ok(!container.querySelector("#tool-search_agents"));
      assert.equal(
        container.querySelector("#tool-run_agent dd").textContent,
        "input, idempotency_key",
      );
      const config = JSON.parse(
        [...container.querySelectorAll("pre")].find((p) =>
          p.textContent.includes('"mcpServers"'),
        ).textContent,
      );
      assert.equal(
        Object.values(config.mcpServers)[0].headers.Authorization,
        "Bearer ${OPENLINKER_USER_TOKEN}",
      );
      assert.ok(!container.querySelector('a[href*="autorun"]'));
    },
  );
  await mount(McpConnection, { locale: "en" }, async (container) => {
    assert.equal(container.querySelectorAll('section[id^="tool-"]').length, 9);
    assert.match(
      container.querySelector("#tool-run_agent dd").textContent,
      /agent_id/,
    );
  });
});

test("platform MCP keeps the developer guide available in both products", async () => {
  globalThis.resourceTestPublicFetch = async () => {
    throw new Error("platform help must not fetch an Agent");
  };
  const element = await McpDetailPage({});
  await mount(
    () => element,
    {},
    async (container) => {
      const guide = container.querySelector('a[href="/connect?tab=mcp"]');
      assert.equal(guide?.textContent, "Developer guide");
      assert.equal(container.querySelector('a[href="/market"]'), null);
      assert.equal(
        container.querySelectorAll('section[id^="tool-"]').length,
        0,
      );
    },
  );
});

test("MCP overview and call reference are independent and retain directory context", async () => {
  const calls=[];
  globalThis.resourceTestPublicFetch=async(path)=>{
    calls.push(path); return {id:item.id,slug:"demo",name:"Demo MCP",description:"Read docs",connection_mode:"mcp_server",mcp_tool_name:"search_docs",creator:{display_name:"Demo"},readiness:{callable:true},capability:{input_schema:{type:"object",properties:{query:{type:"string",enum:["docs"]}},required:["query"]},output_schema:{type:"object"}},examples:[{id:"valid",title:"Read",input_json:{query:"docs"}},{id:"invalid",title:"Old",input_json:{query:"old"}}]};
  };
  const props={slug:"demo",returnTo:"/mcps?q=docs&page=2"};
  await mount(()=>null,{},async(host,root)=>{
    await act(async()=>root.render(await McpDetailPage(props)));
    assert.equal(host.querySelector("#business-capability"),null);
    const trial=host.querySelector('a[href*="/try?"]'); assert.equal(new URL(trial.href).pathname,"/mcps/services/demo/try");
    assert.ok(host.querySelector('a[href="/mcps?q=docs&page=2"]'));
    assert.deepEqual(calls,["/api/v1/agents/demo","/api/v1/mcp-services/demo/metadata"]);
    await act(async()=>root.render(await McpDetailPage({...props,section:"reference"})));
    assert.match(host.querySelector("#business-capability").textContent,/search_docs/);
    assert.match(host.querySelector("tbody").textContent,/Allowed values.*docs/);
    const examples=[...host.querySelectorAll("#call-examples a")]; assert.equal(examples.length,1);
    assert.equal(new URL(examples[0].href).searchParams.get("example"),"valid");
    assert.equal(new URL(examples[0].href).searchParams.get("returnTo"),props.returnTo);
    assert.match(host.textContent,/does not match/); assert.equal(host.querySelector('[data-testid="runner"]'),null);
  });
});

test("Skill detail preserves directory context through version links while only reading public APIs", async () => {
  const published = {
    ...item,
    visibility: "public",
    versions: [
      version,
      {
        ...version,
        id: "00000000-0000-4000-8000-000000000003",
        version: "1.1.0",
      },
    ],
  };
  const calls = [];
  globalThis.resourceTestPublicFetch = async (path) => {
    calls.push(path);
    return path.endsWith(version.id + "/metadata")
      ? {
          ...version,
          contents,
          visibility: "public",
          published_at: "2026-10-06T00:00:00Z",
          capability_ids: ["content/summarization"],
        }
      : published;
  };
  const back = "/skills?tab=packages&q=fixture&page=2";
  const element = await PublicSkillPage({
    packageId: item.id,
    versionId: version.id,
    returnTo: back,
    section: "versions",
  });
  await mount(
    () => element,
    {},
    async (container) => {
      assert.ok(
        container.querySelector("time").textContent.includes("2026-10-06"),
      );
      const links = [...container.querySelectorAll("#skill-versions a")];
      for (const a of links)
        assert.equal(new URL(a.href).searchParams.get("returnTo"), back);
      assert.equal(container.querySelector("#skill-overview"),null);
      assert.equal(container.querySelector("#skill-files"),null);
      assert.equal(container.querySelector("#use-version"),null);
      for(const a of links) assert.ok(new URL(a.href).pathname.endsWith("/versions"));
      assert.equal(calls.length, 2);
      assert.ok(calls.every((p) => !p.includes("creator")));
    },
  );
});

test("directory results retain query/page and distinguish a search miss from an empty catalog", async () => {
  let requested = "";
  globalThis.resourceTestPublicFetch = async (path) => {
    requested = path;
    return {
      items: [{ ...item, versions: [version], description: "fixture" }],
      total: 25,
      page: 2,
      size: 12,
    };
  };
  const element = await ResourceDirectory({
    locale: "en",
    query: "fixture",
    page: 2,
  });
  await mount(
    () => element,
    {},
    async (container) => {
      const detail = container.querySelector('a[href^="/skills/packages/"]');
      assert.equal(
        new URL(detail.href).searchParams.get("returnTo"),
        "/skills?tab=packages&q=fixture&page=2",
      );
      assert.ok(detail.textContent.includes(item.name), "the detail link names its package");
      assert.match(requested, /q=fixture&page=2/);
    },
  );
  globalThis.resourceTestPublicFetch = async () => ({
    items: [],
    total: 0,
    page: 1,
    size: 12,
  });
  const empty = await ResourceDirectory({ locale: "en", query: "no-match" });
  await mount(
    () => empty,
    {},
    async (container) => {
      assert.match(container.textContent, /No matching resources/);
      assert.doesNotMatch(
        container.textContent,
        /No public skill packages yet/,
      );
    },
  );
});

const { ResourceMetadataCard } = await import(
  "../src/components/resources/resource-metadata.tsx"
);
const { McpMetadataEditor } = await import(
  "../src/components/resources/mcp-metadata-editor.tsx"
);
function editValue(input, value) {
  Object.getOwnPropertyDescriptor(
    input.tagName === "TEXTAREA"
      ? window.HTMLTextAreaElement.prototype
      : window.HTMLInputElement.prototype,
    "value",
  ).set.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}
test("publisher claims stay inert, external links are bounded, and unavailable differs from absent", async () => {
  await mount(
    ResourceMetadataCard,
    {
      locale: "en",
      version: "1.2.0",
      metadata: {
        publisher_name: "<img src=x>",
        repository_url: "javascript:alert(1)",
        license: "MIT",
        release_notes: "<script>bad</script>",
      },
    },
    async (c) => {
      assert.equal(c.querySelectorAll("a,img,script").length, 0);
      assert.match(c.textContent, /not been verified/);
      assert.match(c.textContent, /1.2.0/);
      assert.match(c.textContent, /Not provided/);
    },
  );
  await mount(
    ResourceMetadataCard,
    { locale: "en", metadata: { repository_url: "https://example.com/repo" } },
    async (c) =>
      assert.equal(
        c.querySelector("a").rel,
        "noopener noreferrer nofollow ugc",
      ),
  );
  await mount(
    ResourceMetadataCard,
    { locale: "en", unavailable: true },
    async (c) => {
      assert.match(c.textContent, /temporarily unavailable/);
      assert.doesNotMatch(c.textContent, /Not provided/);
    },
  );
});
test("publishing snapshots explicit metadata only after confirming, frozen versions stay readonly", async () => {
  const calls = [];
  globalThis.resourceTestFetch = async (path, options) => {
    calls.push({ path, ...options });
    return {};
  };
  await mount(
    SkillPublicationControls,
    { item, version, contents, locale: "en" },
    async (c) => {
      const publisher = [...c.querySelectorAll("input")].find((x) =>
        x.id.endsWith("-publisher_name"),
      );
      await act(async () => editValue(publisher, "Synthetic publisher"));
      const publish = [...c.querySelectorAll("button")].find(
        (b) => b.textContent === "Publish selected version",
      );
      assert.equal(publish.disabled, true);
      await act(async () => c.querySelector('input[type="checkbox"]').click());
      await act(async () => publish.click());
      assert.deepEqual(calls[0].body, {
        metadata: { publisher_name: "Synthetic publisher" },
      });
    },
  );
  await mount(
    SkillPublicationControls,
    {
      item,
      version: {
        ...version,
        publication_metadata: { publisher_name: "Frozen" },
      },
      contents,
      locale: "en",
    },
    async (c) => {
      const field = [...c.querySelectorAll("input")].find((x) =>
        x.id.endsWith("-publisher_name"),
      );
      assert.equal(field.disabled, true);
      assert.equal(field.value, "Frozen");
    },
  );
});
test("MCP metadata requires successful owner read and preserves edits on CAS conflict", async () => {
  const calls = [];
  let revision = 2;
  globalThis.resourceTestFetch = async (path, options) => {
    calls.push({ path, ...options });
    if (options?.method === "PUT") {
      const error = new Error("conflict");
      error.status = 409;
      throw error;
    }
    return {
      metadata: { publisher_name: "Server publisher" },
      revision,
      updated_at: null,
    };
  };
  await mount(
    McpMetadataEditor,
    { agentId: "agent-id", locale: "en" },
    async (c, root) => {
      const field = [...c.querySelectorAll("input")].find((x) =>
        x.id.endsWith("-publisher_name"),
      );
      assert.ok(field);
      assert.equal(calls.length, 1);
      await act(async () => editValue(field, "My unsaved text"));
      globalThis.resourceTestFetchOverride = (...args) =>
        globalThis.resourceTestFetch(...args);
      await act(async () =>
        root.render(
          createElement(McpMetadataEditor, {
            agentId: "agent-id",
            locale: "en",
          }),
        ),
      );
      assert.equal(calls.length, 1, "token refresh must not trigger a GET");
      assert.equal(field.value, "My unsaved text");
      await act(async () =>
        c
          .querySelector("form")
          .dispatchEvent(
            new Event("submit", { bubbles: true, cancelable: true }),
          ),
      );
      assert.equal(calls[1].body.expected_revision, 2);
      assert.equal(field.value, "My unsaved text");
      assert.match(
        c.querySelector('[role="alert"]').textContent,
        /local edits are preserved/,
      );
      globalThis.resourceTestFetchOverride = (...args) =>
        globalThis.resourceTestFetch(...args);
      await act(async () =>
        root.render(
          createElement(McpMetadataEditor, {
            agentId: "agent-id",
            locale: "en",
          }),
        ),
      );
      assert.equal(calls.length, 2);
      assert.equal(field.value, "My unsaved text");
      assert.match(
        c.querySelector('[role="alert"]').textContent,
        /local edits are preserved/,
      );
      revision = 3;
      const reload = [...c.querySelectorAll("button")].find((b) =>
        b.textContent.startsWith("Reload"),
      );
      await act(async () => reload.click());
      assert.equal(
        [...c.querySelectorAll("input")].find((x) =>
          x.id.endsWith("-publisher_name"),
        ).value,
        "Server publisher",
      );
    },
  );
  delete globalThis.resourceTestFetchOverride;
  globalThis.resourceTestFetch = async () => {
    throw new Error("unavailable");
  };
  await mount(
    McpMetadataEditor,
    { agentId: "agent-id", locale: "en" },
    async (c) => {
      assert.equal(c.querySelectorAll("input").length, 0);
      assert.equal(
        [...c.querySelectorAll("button")].find(
          (b) => b.textContent === "Save information",
        ).disabled,
        true,
      );
    },
  );
});
test("directory passes filters to Core and preserves them through detail and pagination", async () => {
  let path;
  globalThis.resourceTestPublicFetch = async (p) => {
    path = p;
    return {
      items: [{ ...item, versions: [version] }],
      total: 25,
      page: 2,
      size: 12,
    };
  };
  const element = await ResourceDirectory({
    locale: "en",
    provider: "claude",
    capability: "data/analysis",
    sort: "name",
    page: 2,
  });
  const requested = new URL(path, "https://fixture.invalid");
  assert.equal(requested.searchParams.get("provider"), "claude");
  assert.equal(requested.searchParams.get("capability"), "data/analysis");
  await mount(
    () => element,
    {},
    async (c) => {
      assert.equal(c.querySelector('input[type="hidden"][name="provider"]').value, "claude");
      assert.equal(c.querySelector('a[data-provider="claude"]').getAttribute("aria-current"), "true");
      const detail = [...c.querySelectorAll("a")].find((a) =>
        a.href.includes("/skills/packages/"),
      );
      const back = new URL(
        new URL(detail.href).searchParams.get("returnTo"),
        "https://fixture.invalid",
      );
      assert.equal(back.searchParams.get("sort"), "name");
      assert.equal(back.searchParams.get("capability"), "data/analysis");
    },
  );
});

test("MCP detail survives an unavailable metadata endpoint without disguising it as empty", async () => {
  const { ApiError } = await import("@/lib/api");
  globalThis.resourceTestPublicFetch = async (path) => {
    if (path.includes("/metadata")) throw new ApiError(404);
    return {
      id: item.id,
      slug: "demo",
      name: "Visible service",
      description: "Example",
      connection_mode: "mcp_server",
      creator: { display_name: "Example" },
    };
  };
  const element = await McpDetailPage({ slug: "demo" });
  await mount(
    () => element,
    {},
    async (c) => {
      assert.equal(c.querySelector("h1").textContent, "Visible service");
      assert.match(c.textContent, /temporarily unavailable/);
      assert.equal(c.querySelector("#mcp-connection"),null);
      assert.ok(c.querySelector('a[href*="/connect?"]'));
    },
  );
});

test("token refresh during MCP save cannot roll back the saved revision", async () => {
  const calls = [];
  let finishSave;
  globalThis.resourceTestFetch = async (path, options) => {
    calls.push(options);
    if (options?.method === "PUT")
      return new Promise((resolve) => {
        finishSave = resolve;
      });
    return {
      metadata: { publisher_name: "Original" },
      revision: 1,
      updated_at: null,
    };
  };
  try {
    await mount(
      McpMetadataEditor,
      { agentId: "agent-id", locale: "en" },
      async (c, root) => {
        const submit = () =>
          c
            .querySelector("form")
            .dispatchEvent(
              new Event("submit", { bubbles: true, cancelable: true }),
            );
        await act(async () => submit());
        globalThis.resourceTestFetchOverride = (...args) =>
          globalThis.resourceTestFetch(...args);
        await act(async () =>
          root.render(
            createElement(McpMetadataEditor, {
              agentId: "agent-id",
              locale: "en",
            }),
          ),
        );
        assert.equal(calls.length, 2);
        await act(async () =>
          finishSave({
            metadata: { publisher_name: "Saved" },
            revision: 2,
            updated_at: null,
          }),
        );
        assert.match(c.textContent, /Information saved/);
        await act(async () => submit());
        assert.equal(calls[2].body.expected_revision, 2);
        await act(async () =>
          finishSave({
            metadata: { publisher_name: "Saved" },
            revision: 3,
            updated_at: null,
          }),
        );
      },
    );
  } finally {
    delete globalThis.resourceTestFetchOverride;
  }
});

test("invalid directory filters show a correctable error without fetching all resources", async () => {
  const { resourceDirectoryQuery } = await import(
    "../src/lib/resource-sharing.mjs"
  );
  let calls = 0;
  globalThis.resourceTestPublicFetch = async () => {
    calls++;
    throw new Error("must not fetch");
  };
  const element = await ResourceDirectory({
    locale: "en",
    ...resourceDirectoryQuery({ capability: "Data/Analysis" }),
  });
  await mount(
    () => element,
    {},
    async (c) => {
      assert.equal(calls, 0);
      assert.equal(
        c.querySelector('input[name="capability"]').value,
        "Data/Analysis",
      );
      assert.match(
        c.querySelector('[role="alert"]').textContent,
        /Invalid filters/,
      );
      assert.ok(
        [...c.querySelectorAll("a")].some(
          (a) => a.textContent === "Clear filters",
        ),
      );
    },
  );
});

test("repository links reject whitespace consistently with Core metadata validation", async () => {
  const { repositoryLink } = await import("../src/lib/resource-metadata.ts");
  for (const space of [
    " ",
    "\u00a0",
    "\u0085",
    "\u2003",
    "\ufeff",
    "\u200b",
    "\u009f",
  ])
    assert.equal(
      repositoryLink("https://example.com/a" + space + "b"),
      undefined,
    );
  assert.equal(
    repositoryLink("https://example.com/a%20b"),
    "https://example.com/a%20b",
  );
});

test('MCP trial sanitizes login callback, ignores autorun and preserves its resource context',async()=>{
 const fixture={id:item.id,slug:'demo',name:'MCP',description:'Read',creator:{display_name:'Demo'},connection_mode:'mcp_server',readiness:{callable:true},capability:{input_schema:{type:'object',properties:{run_id:{enum:['current']}},required:['run_id']}},examples:[{id:'good',input_json:{run_id:'current'}},{id:'old',input_json:{run_id:'old'}}]};
 globalThis.resourceTestPublicFetch=async()=>fixture;
 globalThis.resourceTestSession=null;
 try {await assert.rejects(()=>McpDetailPage({slug:'demo',section:'try',returnTo:'https://evil.test',example:'good',autorun:true}),e=>{
   const login=new URL(e.message.slice('REDIRECT:'.length),'https://web.test');const callback=new URL(login.searchParams.get('callbackUrl'),'https://web.test');
   assert.equal(callback.pathname,'/mcps/services/demo/try');assert.equal(callback.searchParams.get('example'),'good');assert.equal(callback.searchParams.get('returnTo'),'/mcps');assert.equal(callback.searchParams.has('autorun'),false);return true;
 });}finally{globalThis.resourceTestSession=undefined;}
 const page=await McpDetailPage({slug:'demo',section:'try',example:'good'});
 await mount(()=>page,{},async host=>{
  assert.ok(host.querySelector('[data-testid="runner"]'));assert.equal(globalThis.resourceTestRunnerProps.inputMode,'json');
  assert.deepEqual(globalThis.resourceTestRunnerProps.selectedExample,{run_id:'current'});assert.equal(globalThis.resourceTestRunnerProps.autorun,undefined);
  assert.equal(host.querySelector('a[href^="/market"]'),null);
 });
 for(const section of ['overview','reference','try','connect']){
  globalThis.resourceTestPublicFetch=async()=>({...fixture,connection_mode:'http'});
  await assert.rejects(()=>McpDetailPage({slug:'demo',section}),/NOT_FOUND/);
 }
});
test('connect drops stale examples and platform tool instructions live on their own page',async()=>{
 globalThis.resourceTestPublicFetch=async()=>({id:item.id,slug:'demo',name:'MCP',description:'',creator:{display_name:'Owner'},connection_mode:'mcp_server',examples:[{input_json:{run_id:'old'}}],capability:{input_schema:{properties:{run_id:{const:'current'}}}}});
 await mount(()=>null,{},async(host,root)=>{
  await act(async()=>root.render(await McpDetailPage({slug:'demo',section:'connect'})));
  assert.match(host.textContent,/No example matches/);assert.doesNotMatch(host.textContent,/"old"/);
  await act(async()=>root.render(await McpDetailPage({section:'connect'})));
  assert.equal(host.querySelectorAll('section[id^="tool-"]').length,9);
 });
});
test('legacy anchors redirect to specific child pages while digest fragments remain fixed',async()=>{
 const {ResourceAnchorRedirect}=await import('../src/components/resources/resource-anchor-redirect.tsx');
 for(const [hash,expected] of [['#use-version','/fixed/use'],['#mcp-connection','/mcp/connect'],['#sha256='+version.digest,undefined]]){
  window.history.replaceState(null,'','/skills'+hash);globalThis.resourceTestDestination=undefined;
  await mount(ResourceAnchorRedirect,{targets:{'#use-version':'/fixed/use','#mcp-connection':'/mcp/connect'}},async()=>assert.equal(globalThis.resourceTestDestination,expected));
 }
 window.history.replaceState(null,'','/skills');
});
test('resource route boundaries reject unknown child pages and child metadata does not duplicate overview indexing',async()=>{
 const {default:SkillRoute}=await import('../src/app/skills/packages/[packageId]/versions/[versionId]/[...section]/page.tsx');
 const {default:McpRoute,generateMetadata}=await import('../src/app/mcps/services/[slug]/[section]/page.tsx');
 const {default:PlatformRoute}=await import('../src/app/mcps/platform/[section]/page.tsx');
 for(const section of [['unknown'],['files','extra'],['overview']])await assert.rejects(()=>SkillRoute({params:Promise.resolve({packageId:item.id,versionId:version.id,section}),searchParams:Promise.resolve({})}),/NOT_FOUND/);
 for(const section of ['unknown','overview'])await assert.rejects(()=>McpRoute({params:Promise.resolve({slug:'demo',section}),searchParams:Promise.resolve({})}),/NOT_FOUND/);
 for(const section of ['try','reference','overview'])await assert.rejects(()=>PlatformRoute({params:Promise.resolve({section}),searchParams:Promise.resolve({})}),/NOT_FOUND/);
 globalThis.resourceTestPublicFetch=async()=>({name:'Demo',description:'Description',visibility:'public',connection_mode:'mcp_server'});
 assert.equal((await generateMetadata({params:Promise.resolve({slug:'demo',section:'reference'})})).robots.index,false);
});

const {SkillQuickInstall}=await import('../src/components/skills/skill-quick-install.tsx');
test('local install copies the upstream command without selection, network or execution',async()=>{
 let copied='',calls=0;Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async(value)=>{copied=value}}});
 globalThis.resourceTestFetch=async()=>{calls++;};
 const props={repositoryUrl:'https://github.com/wshobson/agents/tree/main/plugins/ui-design/skills/accessibility-compliance',name:'accessibility-compliance',compatible:true,locale:'en',filesHref:'/fixed/files'};
 await mount(SkillQuickInstall,props,async(host,root)=>{
  assert.equal(host.querySelectorAll('select').length,0);assert.equal(host.querySelectorAll('button').length,1);
  await act(async()=>host.querySelector('button').click());
  assert.equal(copied,'npx skills add https://github.com/wshobson/agents --skill accessibility-compliance');assert.equal(calls,0);
  assert.match(host.textContent,/not verified by OpenLinker/);assert.match(host.textContent,/current upstream contents/);
  assert.equal(host.querySelector('a[target="_blank"]').getAttribute('href'),props.repositoryUrl);
  assert.equal(host.querySelector('a[href="/fixed/files"]').textContent,'Read the fixed platform version');
  await act(async()=>root.render(createElement(SkillQuickInstall,{...props,repositoryUrl:'https://github.com/obra/superpowers/tree/main/skills/brainstorming',name:'brainstorming',filesHref:'/new/files'})));
  await act(async()=>host.querySelector('button').click());assert.equal(copied,'npx skills add https://github.com/obra/superpowers --skill brainstorming');assert.equal(calls,0);
 });
 for(const patch of [{repositoryUrl:'https://github.com/OpenLinker-ai/openlinker-core'},{compatible:false},{name:'different'}])await mount(SkillQuickInstall,{...props,...patch},async(host)=>{assert.equal(host.querySelector('button'),null);assert.match(host.textContent,patch.compatible===false?/does not meet local install requirements/:/no recognized GitHub Skill directory source/);});
});
test('public association has one action, imports a pinned private copy, and proceeds to owned association',async()=>{
 const calls=[];globalThis.resourceTestAuthenticated=true;globalThis.resourceTestDestination=undefined;
 globalThis.resourceTestFetch=async(path,options)=>{calls.push({path,...options});return {id:'owned-copy',version_id:'owned-version'};};
 await mount(PublicSkillActions,{packageId:item.id,version,locale:'en',associateOnly:true},async(host)=>{
  const associate=[...host.querySelectorAll('button')].filter(b=>b.textContent==='Associate Agent');assert.equal(associate.length,1);
  assert.equal([...host.querySelectorAll('button')].some(b=>b.textContent==='Import only'),false);
  const share=host.querySelector('details');assert.equal(share.open,false);assert.match(share.textContent,/fixed-version reference/);
  assert.match(host.textContent,/private copy of this fixed version/);assert.equal(calls.length,0);
  await act(async()=>associate[0].click());
  assert.deepEqual(calls,[{path:'/api/v1/creator/skill-packages/imports',method:'POST',body:{source_package_id:item.id,source_version_id:version.id,expected_digest:version.digest}}]);
  assert.equal(globalThis.resourceTestDestination,'/hub/skills/owned-copy/associate?version=owned-version');
 });
});
test('selected metadata source drives the public local install route without platform downloads or CLI tutorial',async()=>{
 let selected=version.id;const newer='00000000-0000-4000-8000-000000000004';
 globalThis.resourceTestPublicFetch=async(path)=>path.includes('/versions/')?{...version,id:selected,contents:{name:selected===version.id?'brainstorming':'find-skills',description:'selected',required_commands:[]},local_install_compatible:true,publication_metadata:{repository_url:selected===version.id?'https://github.com/obra/superpowers/tree/main/skills/brainstorming':'https://github.com/vercel-labs/skills/tree/main/skills/find-skills'}}:{...item,versions:[version,{...version,id:newer}]};
 for(selected of [version.id,newer]){
  const element=await PublicSkillPage({packageId:item.id,versionId:selected,section:'install',returnTo:'/skills?tab=packages&sort=name'});
  await mount(()=>element,{},async(host)=>{
   assert.equal(host.querySelector('pre').textContent,selected===version.id?'npx skills add https://github.com/obra/superpowers --skill brainstorming':'npx skills add https://github.com/vercel-labs/skills --skill find-skills');
   assert.equal(host.querySelector('a[download]'),null);assert.equal(host.querySelectorAll('select').length,0);assert.equal(host.querySelector('#use-version'),null);
   assert.doesNotMatch(host.textContent,/Use the OpenLinker CLI|reading prompt|Download ZIP/);
   assert.ok([...host.querySelectorAll('a')].filter(a=>a.textContent==='Associate Agent').every(a=>new URL(a.href).searchParams.get('returnTo')==='/skills?tab=packages&sort=name'));
  });
 }
});
test('public non-file pages load metadata and never pass full contents to client actions',async()=>{
 const calls=[];const fixture={...version,local_install_compatible:true,contents:{name:'fixed-title',description:'fixed-description',required_commands:[]},publication_metadata:{release_notes:'Public notes'},published_at:'2026-10-08T00:00:00Z'};
 globalThis.resourceTestPublicFetch=async(path)=>{calls.push(path);return path.includes('/versions/')?(path.endsWith('/metadata')?fixture:{...fixture,contents:{...fixture.contents,files:{'SKILL.md':'FULL-SENTINEL'}}}):{...item,visibility:'public',versions:[version]};};
 for(const section of ['overview','install','use','versions']){
  const element=await PublicSkillPage({packageId:item.id,versionId:version.id,section});
  const visit=node=>{if(!node||typeof node!=='object')return;if(node.type===PublicSkillActions){assert.equal(Object.hasOwn(node.props.version,'contents'),false);assert.equal(Object.hasOwn(node.props.version,'source_version_id'),false);}for(const child of [node.props?.children].flat(Infinity))visit(child);};visit(element);
  await mount(()=>element,{},async(host)=>{assert.match(host.textContent,/fixed-title/);assert.doesNotMatch(host.textContent,/FULL-SENTINEL/);});
  assert.ok(calls.at(-1).endsWith('/metadata'));
 }
 const element=await PublicSkillPage({packageId:item.id,versionId:version.id,section:'files'});await mount(()=>element,{},async(host)=>assert.match(host.textContent,/FULL-SENTINEL/));assert.ok(calls.at(-1).endsWith(version.id));
});
test("a copy whose source forbids redistribution can only stay private", async () => {
  const calls = [];
  globalThis.resourceTestFetch = async (path, options) => {
    calls.push({ path, ...options });
    return {};
  };
  const locked = {
    ...version,
    source: { kind: "registry", redistributable: false },
  };
  await mount(
    SkillPublicationControls,
    { item: { ...item, versions: [locked] }, version: locked, contents, locale: "en" },
    async (c) => {
      const options = [...c.querySelectorAll("select option")].map((o) => o.value);
      assert.deepEqual(options, ["private"]);
      const publish = [...c.querySelectorAll("button")].find(
        (b) => b.textContent === "Publish selected version",
      );
      await act(async () => c.querySelector('input[type="checkbox"]').click());
      assert.equal(publish.disabled, true);
      assert.match(c.textContent, /license does not allow redistribution/);
      assert.equal(calls.length, 0);
    },
  );
  const another = { ...version, id: "00000000-0000-4000-8000-000000000003" };
  await mount(
    SkillPublicationControls,
    { item: { ...item, versions: [another, locked] }, version: another, contents, locale: "zh" },
    async (c) => {
      const options = [...c.querySelectorAll("select option")].map((o) => o.value);
      assert.deepEqual(options, ["private"]);
    },
  );
});
test("a refused visibility change names the redistribution rule", async () => {
  globalThis.resourceTestFetch = async () => {
    const error = new Error("a version imported from a source whose license does not allow redistribution cannot be shared");
    error.status = 409;
    error.code = "SKILL_PACKAGE_SOURCE_NOT_REDISTRIBUTABLE";
    throw error;
  };
  await mount(
    SkillPublicationControls,
    { item, version, contents, locale: "zh" },
    async (c) => {
      const select = c.querySelector("select");
      await act(async () => {
        select.value = "public";
        select.dispatchEvent(new window.Event("change", { bubbles: true }));
      });
      await act(async () => c.querySelector('input[type="checkbox"]').click());
      const save = [...c.querySelectorAll("button")].find((b) => b.textContent === "保存可见范围");
      await act(async () => save.click());
      assert.match(c.textContent, /许可证不允许再分发/);
      assert.doesNotMatch(c.textContent, /当前状态已变化/);
    },
  );
});
test("catalog import and registration errors are shown in the page language", async () => {
  const { catalogErrorText } = await import("../src/lib/catalog-errors.ts");
  const coded = (code) => Object.assign(new Error("english detail from Core"), { status: 409, code });
  const codes = [
    "CATALOG_CONTENT_WITHHELD",
    "CATALOG_ENTRY_YANKED",
    "CATALOG_MCP_INACTIVE",
    "CATALOG_MCP_NO_REMOTE",
    "CATALOG_MCP_REMOTE_INVALID",
    "CATALOG_MCP_SELF_HOST_REQUIRED",
    "CATALOG_MCP_TEMPLATE_URL",
    "CATALOG_UNAVAILABLE",
    "SKILL_PACKAGE_DIGEST_MISMATCH",
    "SKILL_PACKAGE_IMPORT_CONFLICT",
    "SKILL_PACKAGE_INCOMPATIBLE",
    "SKILL_PACKAGE_REQUEST_INVALID",
    "SKILL_PACKAGE_SOURCE_CHANGED",
    "SKILL_PACKAGE_SOURCE_NOT_REDISTRIBUTABLE",
    "SKILL_PACKAGE_SOURCE_UNAVAILABLE",
    "SKILL_PACKAGE_SOURCE_YANKED",
  ];
  for (const locale of ["zh", "en"]) {
    const seen = new Set();
    for (const code of codes) {
      const text = catalogErrorText(coded(code), locale, "FALLBACK");
      assert.notEqual(text, "FALLBACK", `${locale} ${code}`);
      assert.doesNotMatch(text, /english detail/, `${locale} ${code}`);
      if (locale === "zh") assert.match(text, /\p{Script=Han}/u, code);
      seen.add(text);
    }
    assert.ok(seen.size >= codes.length - 2, locale);
  }
  assert.equal(catalogErrorText(coded("SOMETHING_ELSE"), "zh", "FALLBACK"), "FALLBACK");
  assert.match(catalogErrorText(coded("SKILL_PACKAGE_DIGEST_MISMATCH"), "zh", "FALLBACK"), /刷新目录/);
  assert.match(catalogErrorText(coded("SKILL_PACKAGE_SOURCE_NOT_REDISTRIBUTABLE"), "en", "FALLBACK"), /redistribution/);
});
test("a restricted package that is already shared can still be made private", async () => {
  const calls = [];
  globalThis.resourceTestFetch = async (path, options) => {
    calls.push({ path, ...options });
    return {};
  };
  const locked = { ...version, source: { kind: "registry", redistributable: null } };
  for (const shared of ["public", "unlisted"]) {
    calls.length = 0;
    await mount(
      SkillPublicationControls,
      { item: { ...item, visibility: shared, versions: [locked] }, version: locked, contents, locale: "en" },
      async (c) => {
        const select = c.querySelector("select");
        assert.deepEqual([...select.options].map((o) => o.value), ["private", shared]);
        assert.equal(select.value, shared);
        await act(async () => {
          select.value = "private";
          select.dispatchEvent(new window.Event("change", { bubbles: true }));
        });
        const save = [...c.querySelectorAll("button")].find((b) => b.textContent === "Save visibility");
        assert.equal(save.disabled, false);
        await act(async () => save.click());
        assert.deepEqual(calls, [
          { path: `/api/v1/creator/skill-packages/${item.id}`, method: "PATCH", body: { visibility: "private" } },
        ]);
      },
    );
  }
});

test("each MCP service card links to its client connection as the directory lead promises", async () => {
  const { resourceSharingMessages } = await import("../src/messages/resource-sharing.ts");
  globalThis.resourceTestPublicFetch = async () => ({
    items: [{ id: "svc-1", slug: "event-reader", name: "Event reader", description: "Reads events", connection_mode: "mcp_server", mcp_tool_name: "list_run_events" }],
    total: 1,
    page: 1,
    size: 12,
  });
  const element = await ResourceDirectory({ locale: "en", mcp: true, query: "event" });
  await mount(
    () => element,
    {},
    async (c) => {
      const connect = [...c.querySelectorAll("a")].find((a) => a.textContent.includes(resourceSharingMessages.en.mcpConnect));
      assert.ok(connect, "card offers the client connection");
      const target = new URL(connect.href, "https://fixture.invalid");
      assert.equal(target.pathname, "/mcps/services/event-reader/connect");
      const back = new URL(target.searchParams.get("returnTo"), "https://fixture.invalid");
      assert.equal(back.pathname, "/mcps");
      assert.equal(back.searchParams.get("q"), "event");
      const detail = [...c.querySelectorAll("a")].find((a) => new URL(a.href, "https://fixture.invalid").pathname === "/mcps/services/event-reader");
      assert.ok(detail, "card opens the service");
      assert.ok(detail.textContent.includes("Event reader"), "the detail link names its service");
      assert.ok(connect.textContent.includes("Event reader"), "the connection link names its service");
      assert.equal(c.querySelector("a a"), null, "links are not nested");
    },
  );
});

const { ExtensionShell } = await import(
  "../src/components/resources/extension-shell.tsx"
);

test("Skill and MCP live under one heading with type tabs and an optional catalog source", async () => {
  const hrefs = (c) => [...c.querySelectorAll("a")].map((a) => new URL(a.href, "https://fixture.invalid"));
  await mount(ExtensionShell, { locale: "en", type: "skill", source: "platform", catalogAvailable: false }, async (c) => {
    assert.equal(c.querySelector("h1").textContent, "Skills & MCP");
    const tabs = c.querySelector('nav[aria-label="Skill or MCP"]');
    const links = [...tabs.querySelectorAll("a")];
    assert.deepEqual(links.map((a) => new URL(a.href, "https://fixture.invalid").pathname), ["/skills", "/mcps"]);
    assert.equal(links[0].getAttribute("aria-current"), "page");
    assert.equal(links[1].getAttribute("aria-current"), null);
    assert.equal(c.querySelector('nav[aria-label="Source"]'), null);
    assert.ok(hrefs(c).some((u) => u.pathname === "/hub/skills"));
  });
  await mount(ExtensionShell, { locale: "en", type: "mcp", source: "catalog", catalogAvailable: true }, async (c) => {
    const tabs = [...c.querySelectorAll('nav[aria-label="Skill or MCP"] a')];
    assert.equal(tabs[1].getAttribute("aria-current"), "page");
    assert.equal(new URL(tabs[0].href, "https://fixture.invalid").search, "?tab=catalog");
    const sources = [...c.querySelectorAll('nav[aria-label="Source"] a')];
    assert.deepEqual(sources.map((a) => a.getAttribute("href")), ["/mcps", "/mcps?tab=catalog"]);
    assert.equal(sources[1].getAttribute("aria-current"), "page");
    assert.ok(hrefs(c).some((u) => u.pathname === "/publish"));
  });
});

test("Skill cards read as a catalog: no snapshot ids, no extra detail buttons, dated and attributed", async () => {
  globalThis.resourceTestPublicFetch = async () => ({
    items: [{
      ...item,
      description: "Pricing decisions",
      metadata: { publisher_name: "Community sample" },
      versions: [{ ...version, version: "snapshot-20261008-b9ba399dd88b", providers: ["claude", "codex"], created_at: "2026-10-08T10:23:34Z" }],
    }],
    total: 1,
    page: 1,
    size: 12,
  });
  const element = await ResourceDirectory({ locale: "en" });
  await mount(() => element, {}, async (c) => {
    assert.doesNotMatch(c.textContent, /snapshot-/);
    assert.doesNotMatch(c.textContent, /View details/);
    assert.doesNotMatch(c.textContent, /self-declared/);
    assert.match(c.textContent, /Community sample/);
    assert.match(c.textContent, /2026-10-08/);
    const card = c.querySelector('a[href^="/skills/packages/"]');
    assert.equal(card.textContent.trim().startsWith(item.name), true, "the package name is the card link");
    assert.equal(c.querySelector('input[name="capability"]'), null);
    assert.equal(c.querySelector('input[name="tag"]'), null);
    assert.deepEqual([...c.querySelectorAll('a[data-provider]')].map((a) => a.dataset.provider), ["", "claude", "codex"]);
  });
});

test("an active capability filter stays visible as a removable chip and survives a new search", async () => {
  globalThis.resourceTestPublicFetch = async () => ({ items: [], total: 0, page: 1, size: 12 });
  const element = await ResourceDirectory({ locale: "en", capability: "data/analysis", query: "sql" });
  await mount(() => element, {}, async (c) => {
    const hidden = c.querySelector('input[type="hidden"][name="capability"]');
    assert.equal(hidden.value, "data/analysis");
    const remove = [...c.querySelectorAll("a")].find((a) => a.textContent.includes("data/analysis"));
    const target = new URL(remove.href, "https://fixture.invalid");
    assert.equal(target.searchParams.get("capability"), null);
    assert.equal(target.searchParams.get("q"), "sql");
  });
});

test("the MCP directory opens with the platform MCP as its first card", async () => {
  globalThis.resourceTestPublicFetch = async () => ({
    items: [{ id: "svc-1", slug: "event-reader", name: "Event reader", description: "Reads events", connection_mode: "mcp_server", mcp_tool_name: "list_run_events" }],
    total: 1, page: 1, size: 12,
  });
  const first = await ResourceDirectory({ locale: "en", mcp: true });
  await mount(() => first, {}, async (c) => {
    const cards = [...c.querySelectorAll("[data-directory-card]")];
    assert.equal(cards.length, 2);
    const platform = cards[0].querySelector("a");
    assert.equal(new URL(platform.href, "https://fixture.invalid").pathname, "/mcps/platform");
    assert.match(cards[0].textContent, /OpenLinker platform MCP/);
    assert.match(cards[0].textContent, /Official/);
    assert.match(cards[1].textContent, /list_run_events/);
  });
  const searched = await ResourceDirectory({ locale: "en", mcp: true, query: "event" });
  await mount(() => searched, {}, async (c) => {
    assert.equal(c.querySelectorAll("[data-directory-card]").length, 1);
  });
});

test("directory pagination is numbered and keeps the current filters", async () => {
  globalThis.resourceTestPublicFetch = async () => ({
    items: [{ ...item, versions: [version], description: "fixture" }],
    total: 60, page: 3, size: 12,
  });
  const element = await ResourceDirectory({ locale: "en", page: 3, provider: "codex" });
  await mount(() => element, {}, async (c) => {
    const pager = c.querySelector('nav[aria-label="Browse skill packages"]');
    const pages = [...pager.querySelectorAll("a[data-page]")];
    assert.deepEqual(pages.map((a) => a.dataset.page), ["1", "2", "3", "4", "5"]);
    const current = pager.querySelector('[aria-current="page"]');
    assert.equal(current.dataset.page, "3");
    for (const a of pages) assert.equal(new URL(a.href, "https://fixture.invalid").searchParams.get("provider"), "codex");
  });
});

test("Skill detail keeps reading on the left and the use summary in one side panel", async () => {
  globalThis.resourceTestPublicFetch = async (path) =>
    path.endsWith("/metadata")
      ? { ...version, contents: { name: "fixture", description: "Reads things" }, visibility: "public", capability_ids: ["data/sql-query"] }
      : { ...item, visibility: "public", versions: [version] };
  const element = await PublicSkillPage({ packageId: item.id, versionId: version.id, returnTo: "/skills?tab=packages&q=x" });
  await mount(() => element, {}, async (c) => {
    const nav = c.querySelector('nav[aria-label="Detail navigation"]');
    assert.equal(nav.querySelector('[aria-current="page"]').textContent, "Overview");
    const summary = c.querySelector("aside#skill-overview");
    assert.ok(summary, "the overview summary is a side panel");
    const use = [...summary.querySelectorAll("a")].find((a) => a.textContent === "Associate Agent");
    assert.equal(new URL(use.href, "https://fixture.invalid").pathname.endsWith("/use"), true);
    assert.ok(summary.querySelector('a[href="/capabilities/data/sql-query"]'));
    assert.equal([...c.querySelectorAll("header a")].filter((a) => a.textContent === "Associate Agent").length, 0);
  });
});
