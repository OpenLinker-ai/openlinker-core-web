import assert from "node:assert/strict";
import { json } from "./collaboration-harness.mjs";
import { mounted, waitFor } from "./collaboration-next-dom.mjs";
import { capability, deskPage, prefix } from "./collaboration-next-fixtures.mjs";

export const root = "/api/v1/collaboration";
export const actions = prefix + "/desk/actions/";
export const notices = prefix + "/desk/notices";
export const firstPage = prefix + "/desk?lane=mine&limit=20";
export const discover = prefix + "/capabilities?schema=2";
export const listOf = host => host.querySelector('[aria-label="Action groups"],[aria-label="待办分组"]');
export const detailsOf = host => host.querySelector('[aria-label="Action details"],[aria-label="待办详情"]');
export const links = host => [...host.querySelectorAll("a[href]")].map(link => link.getAttribute("href"));
export const locationFor = (search = {}) => async () => {
  const { default: page } = await import("@/app/my/workbench/page");
  return page({ searchParams: Promise.resolve(search) });
};

export async function workspace(search, reply, assertions, options = {}) {
  await mounted(locationFor(search), call => {
    if (call.path === discover) return json(options.caps ?? capability(), options.discoveryStatus ?? 200);
    const result = reply(call, new URL(call.path, location.href));
    if (result) return result;
    if (call.path === firstPage) return json(deskPage());
    return json({}, 404);
  }, async ({ host, calls, render }) => {
    if (!options.discoveryStatus) {
      await waitFor(() => host.querySelector('[aria-label="Workbench sections"],[aria-label="工作台栏目"]'));
      assert.equal(host.querySelectorAll("h1").length, 1);
    }
    await assertions({ host, calls, render });
  }, options);
}
