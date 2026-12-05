const CAPABILITY_ROOT = "/capabilities";
const CAPABILITY_PARAMS = ["category", "q", "sort", "page"];
const CAPABILITY_SORTS = new Set(["order", "category_asc", "name_asc", "category"]);

export function extensionTabs(type, source) {
  const suffix = source === "catalog" ? "?tab=catalog" : "";
  return [
    { type: "skill", href: "/skills" + suffix, current: type === "skill" },
    { type: "mcp", href: "/mcps" + suffix, current: type === "mcp" },
  ];
}

export function capabilityPath(id) {
  return `${CAPABILITY_ROOT}/${String(id).split("/").map(encodeURIComponent).join("/")}`;
}

export function legacyCapabilityTarget(segments) {
  if (!Array.isArray(segments) || segments.length === 0) return CAPABILITY_ROOT;
  return `${CAPABILITY_ROOT}/${segments.map(encodeURIComponent).join("/")}`;
}

export function legacySkillsTarget(searchParams = {}) {
  const tab = searchParams.tab;
  if (tab === "packages" || tab === "catalog") return null;
  const sort = typeof searchParams.sort === "string" ? searchParams.sort : "";
  const legacy =
    tab === "capabilities" ||
    searchParams.category !== undefined ||
    CAPABILITY_SORTS.has(sort);
  if (!legacy) return null;
  const params = new URLSearchParams();
  for (const key of CAPABILITY_PARAMS) {
    const value = searchParams[key];
    if (typeof value === "string" && value) params.set(key, value);
  }
  return params.size ? `${CAPABILITY_ROOT}?${params}` : CAPABILITY_ROOT;
}

export function directoryPageItems(current, totalPages) {
  if (!Number.isSafeInteger(totalPages) || totalPages <= 1) return [];
  if (totalPages <= 7) return Array.from({ length: totalPages }, (_, i) => i + 1);
  const page = Math.min(Math.max(current, 1), totalPages);
  const start = page <= 3 ? 2 : page >= totalPages - 2 ? totalPages - 2 : page - 1;
  const end = page <= 3 ? Math.max(page + 1, 3) : page >= totalPages - 2 ? totalPages - 1 : page + 1;
  const items = [1];
  if (start > 2) items.push("gap");
  for (let n = start; n <= end; n++) items.push(n);
  if (end < totalPages - 1) items.push("gap");
  items.push(totalPages);
  return items;
}

const READABLE_VERSION = /^v?\d+(?:\.\d+){0,2}(?:[-+][0-9A-Za-z.-]+)?$/;

export function packageVersionLabel(version) {
  return typeof version === "string" && READABLE_VERSION.test(version) ? version : null;
}
