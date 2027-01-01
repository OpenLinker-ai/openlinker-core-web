import test from "node:test";
import assert from "node:assert/strict";
import { event, h, mounted } from "./collaboration-next-dom.mjs";
import { loadSources } from "./collaboration-harness.mjs";

loadSources({
  "next-auth/react": "export const useSession=()=>globalThis.nextSession;export const SessionProvider=({children})=>children;",
  "@/components/auth/session-expiry-guard": "export const SessionExpiryGuard=()=>null;",
  "@/components/layout/route-transition-feedback": "export const RouteTransitionFeedback=()=>null;",
  "@/components/collaboration/next/devices/login-guard": 'export const DeviceLoginGuard=()=>"guard-on";',
});

test("H07 V15 global providers mount login preparation and clear local work on a site-wide logout, outside the workspace", async () => {
  const { Providers } = await import("@/app/providers");
  await mounted(() => h(Providers, null, "outside-workspace"), () => { throw Error(); }, async ({ host }) => {
    assert.match(host.textContent, /guard-on/);
    assert.match(host.textContent, /outside-workspace/);
    sessionStorage.setItem("ol:work:pending:other", "[]");
    sessionStorage.setItem("ol:work:next:pending:other", "[]");
    await event("openlinker:logout");
    assert.equal(sessionStorage.length, 0);
  });
});
