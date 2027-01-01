import type { Locale } from "@/lib/i18n";

type AgentOnboardingMessages = {
  defaultExampleTitle: string;
  capabilitySaved: string;
  capabilitySaveFailed: string;
  exampleInput: string;
  exampleOutput: string;
  exampleAdded: string;
  exampleAddFailed: string;
  exampleDeleted: string;
  exampleDeleteFailed: string;
  addExampleFirst: string;
  healthPass: string;
  healthFail: string;
  healthRunFailed: string;
  visibilitySaved: string;
  visibilityFailed: string;
  certSubmitted: string;
  certFailed: string;
  completion: string;
  endpoint: string;
  capability: string;
  examples: string;
  dryRun: string;
  pendingSave: string;
  countItems: (count: number) => string;
  summary: string;
  summaryPlaceholder: string;
  inputSchema: string;
  outputSchema: string;
  inputJSON: string;
  expectedOutputJSON: string;
  saving: string;
  saveCapability: string;
  examplesTitle: string;
  delete: string;
  exampleTitlePlaceholder: string;
  adding: string;
  addExample: string;
  tokenPolling: string;
  visibility: string;
  visibilityOptions: Record<"public" | "unlisted" | "private", string>;
  certification: string;
  submitting: string;
  requestCertification: string;
  skills: string;
  noSkills: string;
  editSkills: string;
  backHub: string;
  settings: string;
  publicDetail: string;
  playgroundUnavailable: string;
  healthTitle: string;
  lastChecked: string;
  failures: (count: number) => string;
  dryRunPassed: string;
  dryRunNotRun: string;
  checking: string;
  runHealth: string;
  repair: string;
  workbenchTitle: string;
};

export const agentOnboardingMessages = {
  zh: {
    defaultExampleTitle: "基础调用示例",
    capabilitySaved: "接口说明已保存",
    capabilitySaveFailed: "保存接口说明失败",
    exampleInput: "示例 input",
    exampleOutput: "示例 output",
    exampleAdded: "示例已添加",
    exampleAddFailed: "添加示例失败",
    exampleDeleted: "示例已删除",
    exampleDeleteFailed: "删除示例失败",
    addExampleFirst: "请先添加至少 1 条示例后再执行试运行",
    healthPass: "健康检查通过，已记录本次调用成功",
    healthFail: "健康检查失败",
    healthRunFailed: "健康检查执行失败",
    visibilitySaved: "可见性已更新",
    visibilityFailed: "更新可见性失败",
    certSubmitted: "实例认证申请已提交",
    certFailed: "提交实例认证申请失败",
    completion: "接入完成度",
    endpoint: "接入方式",
    capability: "接口与输入输出",
    examples: "示例",
    dryRun: "试运行",
    pendingSave: "待保存",
    countItems: (count: number) => `${count} 条`,
    summary: "摘要",
    summaryPlaceholder: "一句话说明这个 Agent 最擅长处理什么输入和输出",
    inputSchema: "输入 Schema",
    outputSchema: "输出 Schema",
    inputJSON: "输入 JSON",
    expectedOutputJSON: "预期输出 JSON",
    saving: "保存中…",
    saveCapability: "保存接口说明",
    examplesTitle: "调用示例",
    delete: "删除",
    exampleTitlePlaceholder: "示例标题",
    adding: "添加中…",
    addExample: "添加示例",
    tokenPolling: "在 Go、TypeScript 或 Python SDK 中配置 Runtime Node 设备证书和绑定当前 Agent 的 Agent Token，再启动 Runtime Worker。它会自动选择 WebSocket 或长轮询，不需要当前实例访问你的私网地址。",
    visibility: "Agent 库展示",
    visibilityOptions: {
      public: "公开：在 Agent 库中展示",
      unlisted: "仅链接访问：不在 Agent 库中展示",
      private: "私有：仅 Agent 所有者管理",
    },
    certification: "实例认证状态",
    submitting: "提交中…",
    requestCertification: "申请实例认证",
    skills: "能力声明（用于发现与测评）",
    noSkills: "还没有声明 Skill。先声明 Skill，能力测评（Benchmark）才有可测的对象。",
    editSkills: "编辑能力声明",
    backHub: "返回中心",
    settings: "基础设置",
    publicDetail: "Agent 详情",
    playgroundUnavailable: "暂不可调用",
    healthTitle: "健康检查 / 试运行",
    lastChecked: "最近检查",
    failures: (count: number) => `连续失败 ${count} 次`,
    dryRunPassed: "最近一次试运行已通过。",
    dryRunNotRun: "尚未执行健康检查。",
    checking: "检查中…",
    runHealth: "执行健康检查",
    repair: "修复建议",
    workbenchTitle: "Runtime Worker 连接诊断",
  },
  en: {
    defaultExampleTitle: "Basic call example",
    capabilitySaved: "Interface details saved",
    capabilitySaveFailed: "Failed to save interface details",
    exampleInput: "Example input",
    exampleOutput: "Example output",
    exampleAdded: "Example added",
    exampleAddFailed: "Failed to add example",
    exampleDeleted: "Example deleted",
    exampleDeleteFailed: "Failed to delete example",
    addExampleFirst: "Add at least one example before running dry-run",
    healthPass: "Health check passed and this successful invocation was recorded.",
    healthFail: "Health check failed",
    healthRunFailed: "Failed to run health check",
    visibilitySaved: "Visibility updated",
    visibilityFailed: "Failed to update visibility",
    certSubmitted: "Instance certification request submitted",
    certFailed: "Failed to submit the instance certification request",
    completion: "Onboarding completion",
    endpoint: "Connection mode",
    capability: "Interface, input and output",
    examples: "Examples",
    dryRun: "Dry-run",
    pendingSave: "Pending save",
    countItems: (count: number) => `${count} items`,
    summary: "Summary",
    summaryPlaceholder: "One sentence describing what inputs and outputs this Agent handles best",
    inputSchema: "Input schema",
    outputSchema: "Output schema",
    inputJSON: "Input JSON",
    expectedOutputJSON: "Expected output JSON",
    saving: "Saving…",
    saveCapability: "Save interface details",
    examplesTitle: "Call examples",
    delete: "Delete",
    exampleTitlePlaceholder: "Example title",
    adding: "Adding…",
    addExample: "Add example",
    tokenPolling: "Configure the Runtime Node certificate and this Agent's Agent Token in the Go, TypeScript, or Python SDK, then start Runtime Worker. It selects WebSocket or long polling without exposing your private-network address.",
    visibility: "Registry visibility",
    visibilityOptions: {
      public: "Public: listed in the Agent Registry",
      unlisted: "Unlisted: reachable by link only",
      private: "Private: Agent owner only",
    },
    certification: "Instance certification",
    submitting: "Submitting…",
    requestCertification: "Request instance certification",
    skills: "Capability declarations",
    noSkills: "No Skills declared yet. Declare one so Benchmark has something to test.",
    editSkills: "Edit capabilities",
    backHub: "Back to Hub",
    settings: "Settings",
    publicDetail: "Agent detail",
    playgroundUnavailable: "Not callable",
    healthTitle: "Health check / Dry-run",
    lastChecked: "Last checked",
    failures: (count: number) => `${count} consecutive failures`,
    dryRunPassed: "The latest dry-run passed.",
    dryRunNotRun: "Health check has not run yet.",
    checking: "Checking…",
    runHealth: "Run health check",
    repair: "Repair hints",
    workbenchTitle: "Runtime Worker diagnostics",
  },
} satisfies Record<Locale, AgentOnboardingMessages>;

type RuntimeDiagnosticMessages = {
  runtime_not_applicable: string;
  agent_disabled: string;
  runtime_session_offline: string;
  runtime_sessions_draining: string;
  runtime_backlog_without_capacity: string;
  recent_dispatch_timeout: string;
  recent_retry_exhausted: string;
  runtime_ready: string;
  runtime_isolation_not_reported: string;
};

export type RuntimeDiagnosticCode = keyof RuntimeDiagnosticMessages;

export const runtimeDiagnosticMessages = {
  zh: {
    runtime_not_applicable: "此 Agent 通过公网端点或 MCP 接入，请用健康检查确认可用性。",
    agent_disabled: "此 Agent 当前未启用，恢复前不会接收新运行。",
    runtime_session_offline: "当前没有在线 Runtime Worker 连接。请确认 Runtime Node 已登记、证书有效且进程已启动。",
    runtime_sessions_draining: "当前 Runtime Worker 正在停止接收新任务，只会完成正在执行的运行。",
    runtime_backlog_without_capacity: "有运行正在等待，但在线 Runtime Node 暂无可用容量。",
    recent_dispatch_timeout: "最近有运行在被 Runtime Worker 接收前超时。请检查连接、容量，以及 Worker 是否已停止接收新任务。",
    recent_retry_exhausted: "最近有运行已经耗尽自动重试。请查看运行详情，再决定是否使用相同输入重新运行。",
    runtime_ready: "Runtime Worker 连接和近期运行未发现异常。",
    runtime_isolation_not_reported: "在线的 Node 中至少有一个没有上报订单隔离。请升级 Agent Node，并让 SESSION_ISOLATION 保持开启；HTTP、命令和 A2A 接入没有这项能力。",
  },
  en: {
    runtime_not_applicable: "This Agent connects through a public endpoint or MCP. Use the health check to verify availability.",
    agent_disabled: "This Agent is disabled and will not receive new runs until it is restored.",
    runtime_session_offline: "No Runtime Worker connection is online. Confirm Runtime Node enrollment, certificate validity, and the running process.",
    runtime_sessions_draining: "Runtime Workers are stopping new work. They can finish runs already in progress but will not receive new ones.",
    runtime_backlog_without_capacity: "Runs are waiting, but the online Runtime Nodes have no available capacity.",
    recent_dispatch_timeout: "A recent run timed out before Runtime Worker accepted it. Check connectivity, capacity, and whether the Worker has stopped accepting new work.",
    recent_retry_exhausted: "A recent run exhausted automatic retries. Review Run detail before running it again with the same input.",
    runtime_ready: "No issues found with the Runtime Worker connection or recent runs.",
    runtime_isolation_not_reported: "At least one online Node does not report order isolation. Upgrade Agent Node and keep SESSION_ISOLATION on. HTTP, command and A2A services do not have this capability.",
  },
} as const satisfies Record<Locale, RuntimeDiagnosticMessages>;

type AutomationAccessMessages = {
  created: string;
  createFailed: string;
  loadFailed: string;
  approved: string;
  rejected: string;
  handleFailed: string;
  sessionLoading: string;
  sessionMissing: string;
  copiedPrompt: string;
  copiedToken: string;
  copyFailed: string;
  title: string;
  bodyPrefix: string;
  publish: string;
  bodySuffix: string;
  creating: string;
  create: string;
  secretOnce: string;
  copiedPromptButton: string;
  copyPromptButton: string;
  copiedTokenButton: string;
  copyTokenButton: string;
  preview: string;
  tokenBoundary: string;
  tokenBoundarySuffix: string;
  listTitle: string;
  userTokenNote: string;
  userTokenLink: string;
  boundAgent: string;
  unboundPending: (deadline: string) => string;
  unboundExpired: string;
  unbound: string;
  lastUsed: string;
  notUsed: string;
  createdAt: string;
  filterStatus: string;
  filterActive: string;
  filterAll: string;
  filterRevoked: string;
  filterExpired: string;
  searchLabel: string;
  searchPlaceholder: string;
  applyFilters: string;
  sortBy: string;
  sortDir: string;
  sortCreated: string;
  sortLastUsed: string;
  sortExpires: string;
  sortName: string;
  sortStatus: string;
  sortDesc: string;
  sortAsc: string;
  loading: string;
  pageSummary: (start: number, end: number, total: number) => string;
  previous: string;
  next: string;
  approvals: string;
  noApprovals: string;
  revokeToken: string;
  revokingToken: string;
  tokenRevoked: string;
  tokenRevokeFailed: string;
  reject: string;
  confirm: string;
};

export const automationAccessMessages = {
  zh: {
    created: "Agent Token 已生成，明文仅本次显示",
    createFailed: "生成失败",
    loadFailed: "读取 Agent Token 失败",
    approved: "审批已确认",
    rejected: "审批已拒绝",
    handleFailed: "处理失败",
    sessionLoading: "登录状态加载中，请稍后再试",
    sessionMissing: "登录状态不可用，请重新登录后再试",
    copiedPrompt: "已复制接入启动包",
    copiedToken: "已复制 Agent Token",
    copyFailed: "复制失败，请手动选中",
    title: "签发 Agent Token",
    bodyPrefix: "只有当本地脚本、CLI 或外部 Agent 需要在无人值守环境自行注册时，才需要签发 Agent Token。手动接入仍走",
    publish: "接入新 Agent",
    bodySuffix: "Agent Token 的首次注册窗口为 30 分钟；注册成功后，同一枚 Token 会绑定该 Agent，在连接和运行时继续标识它，直到撤销。",
    creating: "生成中…",
    create: "签发 Agent Token",
    secretOnce: "Agent Token 明文仅显示一次。建议直接复制启动包给 Agent；完整接入步骤请看 /skill/publish-agent。",
    copiedPromptButton: "已复制启动包",
    copyPromptButton: "复制给 Agent 的启动包",
    copiedTokenButton: "已复制 Agent Token",
    copyTokenButton: "只复制 Agent Token",
    preview: "查看将复制给 Agent 的启动包",
    tokenBoundary: "此 Agent Token 只能调用",
    tokenBoundarySuffix: "注册并运行 Agent；完整接入步骤请看",
    listTitle: "已签发的 Agent Token",
    userTokenNote: "Agent Token 只用于 Agent 注册、连接和运行。你自己的脚本、MCP 客户端或 API 调用请使用 User Token。",
    userTokenLink: "管理 User Token",
    boundAgent: "绑定 Agent",
    unboundPending: (deadline: string) => `尚未注册，${deadline} 前有效`,
    unboundExpired: "尚未注册，注册窗口已过期",
    unbound: "未绑定 Agent",
    lastUsed: "最近使用",
    notUsed: "未使用",
    createdAt: "创建于",
    filterStatus: "筛选状态",
    filterActive: "仅有效",
    filterAll: "全部",
    filterRevoked: "已撤销",
    filterExpired: "已过期",
    searchLabel: "按名称或 Token 前缀搜索",
    searchPlaceholder: "搜索名称或前缀",
    applyFilters: "筛选",
    sortBy: "排序",
    sortDir: "方向",
    sortCreated: "创建时间",
    sortLastUsed: "最近使用",
    sortExpires: "过期时间",
    sortName: "名称",
    sortStatus: "状态",
    sortDesc: "降序",
    sortAsc: "升序",
    loading: "加载中…",
    pageSummary: (start: number, end: number, total: number) => `第 ${start}-${end} 条，共 ${total} 条`,
    previous: "上一页",
    next: "下一页",
    approvals: "待处理审批",
    noApprovals: "暂无待处理的高风险动作请求。",
    revokeToken: "撤销",
    revokingToken: "撤销中…",
    tokenRevoked: "Agent Token 已撤销",
    tokenRevokeFailed: "撤销 Agent Token 失败",
    reject: "拒绝",
    confirm: "确认",
  },
  en: {
    created: "Agent Token created. Plaintext is shown only once.",
    createFailed: "Failed to create Agent Token",
    loadFailed: "Failed to load Agent Tokens",
    approved: "Approval confirmed",
    rejected: "Approval rejected",
    handleFailed: "Failed to process request",
    sessionLoading: "Sign-in session is still loading. Try again in a moment.",
    sessionMissing: "Sign-in session is unavailable. Sign in again and retry.",
    copiedPrompt: "Startup packet copied",
    copiedToken: "Agent Token copied",
    copyFailed: "Copy failed. Select it manually.",
    title: "Issue an Agent Token",
    bodyPrefix: "Use this only when a local script, CLI, or external Agent must register itself unattended. Manual setup still uses",
    publish: "Connect new Agent",
    bodySuffix: "The Agent Token has a 30-minute first-registration window. Once registered, the same Token identifies that Agent whenever it connects or runs, until revoked.",
    creating: "Creating…",
    create: "Issue Agent Token",
    secretOnce: "The Agent Token plaintext is shown only once. Copy the startup packet to the Agent; see /skill/publish-agent for the full onboarding steps.",
    copiedPromptButton: "Startup packet copied",
    copyPromptButton: "Copy startup packet",
    copiedTokenButton: "Agent Token copied",
    copyTokenButton: "Copy Agent Token only",
    preview: "Preview the startup packet",
    tokenBoundary: "This Agent Token can only call",
    tokenBoundarySuffix: "to register and run an Agent. For the full onboarding steps, see",
    listTitle: "Issued Agent Tokens",
    userTokenNote: "Agent Tokens are only for Agents to register, connect, and run. Use a User Token for your own scripts, MCP clients, or API calls.",
    userTokenLink: "Manage User Tokens",
    boundAgent: "Bound Agent",
    unboundPending: (deadline: string) => `Not registered yet; valid until ${deadline}`,
    unboundExpired: "Not registered; the registration window expired",
    unbound: "No Agent bound",
    lastUsed: "Last used",
    notUsed: "Never",
    createdAt: "Created",
    filterStatus: "Filter status",
    filterActive: "Active only",
    filterAll: "All",
    filterRevoked: "Revoked",
    filterExpired: "Expired",
    searchLabel: "Search by name or token prefix",
    searchPlaceholder: "Search name or prefix",
    applyFilters: "Filter",
    sortBy: "Sort",
    sortDir: "Direction",
    sortCreated: "Created",
    sortLastUsed: "Last used",
    sortExpires: "Expires",
    sortName: "Name",
    sortStatus: "Status",
    sortDesc: "Descending",
    sortAsc: "Ascending",
    loading: "Loading…",
    pageSummary: (start: number, end: number, total: number) => `${start}-${end} of ${total}`,
    previous: "Previous",
    next: "Next",
    approvals: "Pending approvals",
    noApprovals: "No pending high-risk action requests.",
    revokeToken: "Revoke",
    revokingToken: "Revoking…",
    tokenRevoked: "Agent Token revoked",
    tokenRevokeFailed: "Failed to revoke Agent Token",
    reject: "Reject",
    confirm: "Confirm",
  },
} satisfies Record<Locale, AutomationAccessMessages>;
