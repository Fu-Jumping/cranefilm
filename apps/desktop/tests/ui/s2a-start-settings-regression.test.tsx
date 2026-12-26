// @vitest-environment jsdom
// 阶段 S2A 专项回归测试：
// 1. 开始页产品定位语、失效最近项目一键清理（不删盘）与新建弹窗平铺外部编辑器 + 目录/按钮文案对齐；
// 2. 应用设置通用分组标题 + 单行语言下拉、移除重复项目配置入口、画布绑定迁移指引跳转 #/project-config?tab=canvas、关于页首屏导出与折叠；
// 3. 项目配置 4 页签平衡结构、ReadonlyBanner、画布绑定（即梦绑定/外链确认/只读守卫 + LibTV 画布 ID）、统一底栏与外部 AI 协作默认折叠；
// 4. 零真实外呼与零模型额度消耗。
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { CollabStatusView } from "../../src/ui/lib/collab-client.js";
import type { ProjectConfigView } from "../../src/ui/lib/project-config-client.js";
import { forgetRecentProjects, getRecentProjects, rememberRecentProject } from "../../src/ui/lib/recent-projects.js";
import { setOpenSummary } from "../../src/ui/lib/session-store.js";
import type { AboutInfoView, AppSettingsView } from "../../src/ui/lib/types.js";
import { OpenProjectPage } from "../../src/ui/pages/open-project-page.js";
import { ProjectConfigModal } from "../../src/ui/pages/project-config-modal.js";
import { SettingsPage } from "../../src/ui/pages/settings-page.js";
import { SUMMARY_FIXTURE, installDesktopStub, okBody, resetUiState, routingApiRequest } from "./helpers.js";
import { expectNoExternalCalls, installZeroExternalProbe, restoreZeroExternalProbe } from "./zero-external.js";

function makeProjectConfig(overrides: Partial<ProjectConfigView> = {}): ProjectConfigView {
  return {
    ide: "codex",
    aspectRatio: "16:9",
    fps: 24,
    researchStepEnabled: false,
    enhancedFlowEnabled: true,
    roughCutEnabled: false,
    workflowProfile: "standard",
    keyframeMode: "on_demand",
    imageModel: "lib-image-2.6-s",
    videoModel: "star-video2.5",
    imageSettings: {},
    videoSettings: {},
    styleMode: "text",
    turnaroundKeepWhiteBg: true,
    imageAvoidWords: "水印",
    videoStyleLimit: "写实电影光影",
    videoNoMusic: true,
    videoNoSubtitle: true,
    videoKeepAmbient: true,
    videoIncludeSegDuration: false,
    pricingUpdatedAt: "2026-12-25",
    overrides: {
      totalShots: 4,
      imageModelOverrides: 0,
      videoModelOverrides: 0,
      imageAvoidOverrides: 0,
      videoStyleOverrides: 0,
    },
    ...overrides,
  };
}

function makeSettings(overrides: Partial<AppSettingsView> = {}): AppSettingsView {
  return {
    writeMode: {
      value: "approval",
      source: "settings",
      envVar: "AVW_DESKTOP_WRITE_MODE",
      envValue: null,
      note: "审批档",
    },
    themeMode: "dark",
    localeMode: "zh-CN",
    externalFfmpegPath: null,
    defaultWorkspaceDir: null,
    savedAt: null,
    storage: { persistent: true },
    notes: [],
    generationExtension: {
      enabled: true,
      provider: "dreamina",
      dreaminaCliPath: null,
      dreaminaProfile: "default",
      libtvAccountBaseUrl: "https://api2.liblib.art",
      libtvCanvasBaseUrl: "https://api.liblib.tv",
      libtvCanvasId: "canvas-existing-1",
      libtvAllowInsecureLocalHttp: false,
      libtvCredentialsConfigured: true,
    },
    ...overrides,
  };
}

function makeAbout(): AboutInfoView {
  return {
    appName: "CraneFilm",
    version: "0.2.0",
    ffmpegNotice: "This software uses libraries from the FFmpeg project under the LGPLv2.1.",
    ffmpegNoticeZh: "本软件依据 LGPLv2.1 开源协议使用 FFmpeg 项目共享库。",
    isolationLayers: [
      { id: "app", title: "程序", locationNote: "安装目录", description: "仅含程序" },
      { id: "settings", title: "应用数据", locationNote: "数据目录", description: "保留设置" },
      { id: "project", title: "项目目录", locationNote: "自选文件夹", description: "不触碰项目" },
    ],
    ffmpeg: {
      mode: "bundled-lgpl",
      available: true,
      source: "bundled",
      configuredPath: null,
      activeLabel: "bundled",
      fontsAvailable: false,
      message: "ok",
    },
    licenses: [
      {
        fileName: "LGPL-2.1.txt",
        title: "GNU LGPL v2.1",
        component: "FFmpeg",
        licenseName: "LGPL-2.1-or-later",
        summary: "GNU LGPL v2.1",
        content: "GNU LESSER GENERAL PUBLIC LICENSE Version 2.1",
        available: true,
      },
    ],
  };
}

function makeCollabStatus(): CollabStatusView {
  return {
    project: {
      projectName: "演示短片",
      projectRoot: "E:\\works\\demo",
      pack: "official-ai-video",
      primaryIde: "codex",
      workflowProfile: "standard",
      keyframeMode: "on_demand",
      researchStepEnabled: false,
      aspectRatio: "16:9",
      fps: 24,
      imageModel: "lib-image-2.6-s",
      videoModel: "star-video2.5",
      maxShotSeconds: 10,
    },
    ideSync: {
      primaryIde: "codex",
      sharedWorkspaceReady: true,
      agentsMdExists: true,
      agentSkillsReady: true,
      extraHostPointersReady: true,
      ides: [
        { ide: "codex", label: "Codex", isPrimary: true, synced: true, missingRelPaths: [], presentCount: 4, requiredCount: 4 },
        { ide: "cursor", label: "Cursor", isPrimary: false, synced: false, missingRelPaths: [".cursor/rules/cranefilm.mdc"], presentCount: 2, requiredCount: 3 },
      ],
    },
    mcp: {
      launcher: {
        bundled: { available: true, execPath: "app.exe", entryPath: "mcp-entry.mjs", env: { ELECTRON_RUN_AS_NODE: "1" } },
        globalCli: { available: false, command: "cranefilm", resolvedPath: null, source: "unavailable" },
        recommendedMode: "bundled",
      },
      clients: [
        {
          client: "codex",
          label: "Codex",
          tier: "primary",
          ideSyncId: "codex",
          bundled: {
            mode: "bundled",
            available: true,
            format: "toml",
            label: "随包免安装",
            configPathHint: "~/.codex/config.toml",
            snippet: '[mcp_servers.cranefilm]\ncommand = "app.exe"',
          },
          globalCli: {
            mode: "global-cli",
            available: false,
            format: "toml",
            label: "全局命令行",
            configPathHint: "~/.codex/config.toml",
            snippet: '[mcp_servers.cranefilm]\ncommand = "cranefilm"',
          },
        },
      ],
    },
    overview: {
      openAnnotationCount: 0,
      pendingBatchCount: 0,
      unpushedFileCount: 0,
      lockedShotCount: 0,
      baselineStatus: "ready",
    },
  };
}

let clipboardWriteSpy: ReturnType<typeof vi.fn>;

beforeEach(() => {
  resetUiState();
  installZeroExternalProbe();
  clipboardWriteSpy = vi.fn(async () => undefined);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: clipboardWriteSpy } });
});

afterEach(() => {
  try {
    expectNoExternalCalls();
  } finally {
    restoreZeroExternalProbe();
    cleanup();
    resetUiState();
  }
});

describe("S2A · 开始页与新建项目弹窗", () => {
  it("展示产品定位语，支持一键清理失效最近项目（保留可用项且不发删文件请求）", async () => {
    const valid = { projectName: "正常项目", projectRoot: "E:/works/valid" };
    const missing = { projectName: "失踪项目", projectRoot: "E:/works/missing" };
    act(() => {
      rememberRecentProject(valid);
      rememberRecentProject(missing);
    });
    const api = routingApiRequest([
      {
        method: "POST",
        path: "/api/project/check-recent",
        respond: () =>
          okBody({
            items: [
              { path: valid.projectRoot, status: "ok", projectName: valid.projectName },
              { path: missing.projectRoot, status: "project-not-found", projectName: missing.projectName },
            ],
          }),
      },
    ]);
    installDesktopStub({ apiRequest: api });
    render(<OpenProjectPage />);

    expect(screen.getByTestId("start-tagline")).toHaveTextContent("本地优先的 AI 视频剧本、设定、分镜与成片工作台");
    const cleanupBtn = await screen.findByTestId("recent-cleanup-missing");
    expect(cleanupBtn).toHaveTextContent("清理失效记录（1）");

    fireEvent.click(cleanupBtn);
    expect(screen.getByTestId("recent-cleanup-notice")).toHaveTextContent("已移除 1 条失效记录，磁盘文件未受影响");
    expect(getRecentProjects().map((item) => item.projectRoot)).toEqual([valid.projectRoot]);
    expect(screen.queryByTestId("recent-cleanup-missing")).toBeNull();

    // forgetRecentProjects 空数组保护
    expect(forgetRecentProjects([])).toHaveLength(1);
  });

  it("新建项目弹窗平铺外部编辑器、统一关键帧用语，并根据是否填写目录切换提交按钮文案", async () => {
    installDesktopStub();
    render(<OpenProjectPage />);

    fireEvent.click(screen.getByTestId("open-create-modal"));
    const dialog = screen.getByTestId("create-project-dialog");
    expect(within(dialog).getByTestId("create-primary-ide")).toBeVisible();
    expect(within(dialog).getByText("仅配合外部 AI 编辑器时需改选")).toBeInTheDocument();

    const kfGroup = within(dialog).getByTestId("create-keyframe-mode");
    expect(within(kfGroup).getByRole("radio", { name: "按需出图" })).toBeInTheDocument();
    expect(within(kfGroup).getByRole("radio", { name: "跳过直出" })).toBeInTheDocument();
    expect(within(kfGroup).getByRole("radio", { name: "逐镜关键帧" })).toBeInTheDocument();

    const submit = within(dialog).getByTestId("create-project-button");
    expect(submit).toHaveTextContent("选择目录并创建");
    fireEvent.change(within(dialog).getByTestId("create-project-parent-dir"), { target: { value: "E:/works/new-film" } });
    expect(submit).toHaveTextContent("创建");
  });
});

describe("S2A · 应用设置重构与画布迁移指引", () => {
  it("通用页展示小节标题与单行语言下拉；生成扩展留迁移链接跳转画布页签；关于页默认折叠高级项并支持复制诊断信息", async () => {
    vi.stubGlobal("__AVW_BUILD_TIME__", "2026-12-26T08:00:00.000Z");
    vi.stubGlobal("__AVW_GIT_SHA__", "f8420f16");
    try {
      setOpenSummary(SUMMARY_FIXTURE);
      window.location.hash = "#/overview";
      const api = routingApiRequest([
        { method: "GET", path: "/api/settings", respond: () => okBody(makeSettings()) },
        { method: "GET", path: "/api/settings/about", respond: () => okBody(makeAbout()) },
        { method: "GET", path: "/api/extensions/generation/dreamina/auth", respond: () => okBody({ installed: true, cliAvailable: true, cliVersion: "1.0.0", version: "1.0.0", loggedIn: true, authenticated: true, authRequired: false, accountLabel: "测试号", accountIdMasked: "u***1", membership: null, credits: 50, message: "ok" }) },
        { method: "GET", path: "/api/diagnostics/preview", respond: () => okBody({ ok: true, fileName: "diag.zip", generatedAt: "2026-12-26T08:00:00.000Z", entries: [{ name: "log.jsonl", sizeBytes: 10, preview: "{}" }], checks: [] }) },
      ]);
      installDesktopStub({ apiRequest: api });
      render(<SettingsPage onClose={vi.fn()} />);

      await screen.findByTestId("settings-group-safety");
      expect(screen.getByTestId("settings-group-appearance")).toBeInTheDocument();
      expect(screen.getByTestId("settings-default-workspace")).toBeInTheDocument();
      expect(screen.getByTestId("settings-locale-mode").tagName).toBe("SELECT");
      expect(screen.queryByTestId("settings-goto-project-config")).toBeNull();

      // 关于与诊断页：导出诊断包与复制诊断信息直接可见，FFmpeg/许可/构建明细默认折叠
      fireEvent.click(screen.getByTestId("settings-tab-diagnostics"));
      expect(await screen.findByTestId("diagnostics-export")).toHaveTextContent("导出诊断包");
      expect(screen.getByTestId("about-ffmpeg-advanced")).not.toHaveAttribute("open");
      expect(screen.getByTestId("about-licenses")).not.toHaveAttribute("open");
      expect(screen.getByTestId("about-build-details")).not.toHaveAttribute("open");
      fireEvent.click(screen.getByTestId("diagnostics-copy-info"));
      await waitFor(() => expect(clipboardWriteSpy).toHaveBeenCalledTimes(1));
      expect(clipboardWriteSpy.mock.calls[0]?.[0]).toContain("Commit f8420f16");

      // 生成扩展页：画布绑定迁移指引可跳转 #/project-config?tab=canvas
      fireEvent.click(screen.getByTestId("settings-tab-generation"));
      const moveLink = await screen.findByTestId("settings-goto-project-canvas");
      fireEvent.click(moveLink);
      await waitFor(() => expect(window.location.hash).toBe("#/project-config?tab=canvas"));
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("S2A · 项目配置 4 页签、画布绑定迁移与协作默认折叠", () => {
  it("规格与模型展示统一关键帧与价格更新说明；画布页签支持即梦外链二次确认与 LibTV 画布 ID 保存；协作页签默认折叠工程明细与代码", async () => {
    setOpenSummary(SUMMARY_FIXTURE);
    const openExternalUrl = vi.fn(async () => true);
    let settings = makeSettings();
    const savedPatches: Array<Record<string, unknown>> = [];
    const api = routingApiRequest([
      { method: "GET", path: "/api/project/config", respond: () => okBody(makeProjectConfig()) },
      { method: "GET", path: "/api/settings", respond: () => okBody(settings) },
      {
        method: "PUT",
        path: "/api/settings",
        respond: (_m, _p, body) => {
          const patch = body as Record<string, unknown>;
          savedPatches.push(patch);
          const extPatch = patch.generationExtension as Record<string, unknown> | undefined;
          if (extPatch && settings.generationExtension) {
            settings = {
              ...settings,
              generationExtension: {
                ...settings.generationExtension,
                ...(extPatch.libtvCanvasId !== undefined ? { libtvCanvasId: extPatch.libtvCanvasId as string | null } : {}),
              },
            };
          }
          return okBody(settings);
        },
      },
      {
        method: "GET",
        path: /^\/api\/extensions\/generation\/dreamina\/canvas/u,
        respond: () =>
          okBody({
            projectOpen: true,
            canvas: { projectId: "cvs-1", title: "主画布", webUrl: "https://dreamina.example.invalid/canvas/cvs-1" },
            items: [{ projectId: "cvs-1", title: "主画布", webUrl: "https://dreamina.example.invalid/canvas/cvs-1" }],
            listOk: true,
          }),
      },
      { method: "GET", path: "/api/project/collab/status", respond: () => okBody(makeCollabStatus()) },
      {
        method: "GET",
        path: /^\/api\/project\/collab\/handoff/u,
        respond: () =>
          okBody({
            target: "onboarding",
            title: "交接",
            summary: "摘要",
            promptText: "完整交接指令",
            openAnnotationIds: [],
            lockedShotIds: [],
            baselineMissing: false,
          }),
      },
    ]);
    installDesktopStub({ apiRequest: api, openExternalUrl });
    render(<ProjectConfigModal onClose={vi.fn()} />);

    expect(await screen.findByTestId("project-config-pricing-updated")).toHaveTextContent("模型价格参考更新于 2026-12-25");
    expect(screen.getByTestId("project-config-tab-canvas")).toBeInTheDocument();

    // 画布页签 · 即梦：点击打开画布弹出外链二次确认
    fireEvent.click(screen.getByTestId("project-config-tab-canvas"));
    const openCanvasBtn = await screen.findByTestId("project-canvas-dreamina-open");
    fireEvent.click(openCanvasBtn);
    expect(openExternalUrl).not.toHaveBeenCalled();
    expect(await screen.findByTestId("project-canvas-external-link-dialog")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("project-canvas-external-cancel"));

    // 切为 LibTV 后可保存画布 ID
    settings = {
      ...settings,
      generationExtension: { ...settings.generationExtension!, provider: "libtv" },
    };
    act(() => {
      window.dispatchEvent(new CustomEvent("avw-settings-updated", { detail: settings }));
    });
    const libtvInput = await screen.findByTestId("project-canvas-libtv-id");
    expect(libtvInput).toHaveValue("canvas-existing-1");
    fireEvent.change(libtvInput, { target: { value: "canvas-new-9" } });
    fireEvent.click(screen.getByTestId("project-canvas-libtv-save"));
    await waitFor(() => expect(screen.getByTestId("project-canvas-libtv-feedback")).toHaveTextContent("已保存画布 ID"));
    expect(savedPatches.at(-1)).toMatchObject({ generationExtension: { libtvCanvasId: "canvas-new-9" } });

    // 外部 AI 协作：编辑器卡片平铺可见，工程规则明细、MCP 代码与交接预览默认折叠
    fireEvent.click(screen.getByTestId("project-config-tab-collab"));
    expect(await screen.findByTestId("collab-intro-hint")).toHaveTextContent("配合外部 AI 编程工具改稿时使用；只在本软件内创作可跳过。");
    expect(screen.getByTestId("collab-ide-grid")).toBeVisible();
    expect(screen.getByTestId("collab-engineering-details")).not.toHaveAttribute("open");
    expect(screen.getByTestId("collab-mcp-code-details")).not.toHaveAttribute("open");
    expect(await screen.findByTestId("collab-handoff-code-details")).not.toHaveAttribute("open");

    // 规则页签显示「以下开关写进视频生成提示词，不改后期剪辑」
    fireEvent.click(screen.getByTestId("project-config-tab-rules"));
    expect(screen.getByTestId("project-config-video-prompt-only-hint")).toHaveTextContent("以下开关写进视频生成提示词，不改后期剪辑");
  });

  it("未保存改动时在任意页签可点击「放弃改动」还原草稿，只读模式渲染统一 ReadonlyBanner", async () => {
    const api = routingApiRequest([
      { method: "GET", path: "/api/settings/write-mode", respond: () => okBody({ mode: "approval", source: "settings", envVar: "AVW_DESKTOP_WRITE_MODE" }) },
      { method: "GET", path: "/api/project/config", respond: () => okBody(makeProjectConfig()) },
      { method: "GET", path: "/api/project/collab/status", respond: () => okBody(makeCollabStatus()) },
      { method: "GET", path: /^\/api\/project\/collab\/handoff/u, respond: () => okBody({ target: "onboarding", title: "交接", summary: "摘要", promptText: "正文", openAnnotationIds: [], lockedShotIds: [], baselineMissing: false }) },
    ]);
    installDesktopStub({ apiRequest: api });
    render(<ProjectConfigModal onClose={vi.fn()} />);

    const ratio = (await screen.findByTestId("project-config-aspect-ratio")) as HTMLSelectElement;
    fireEvent.change(ratio, { target: { value: "9:16" } });
    fireEvent.click(screen.getByTestId("project-config-tab-collab"));
    expect(await screen.findByTestId("project-config-discard")).toBeEnabled();
    fireEvent.click(screen.getByTestId("project-config-discard"));
    fireEvent.click(screen.getByTestId("project-config-tab-specs"));
    expect(screen.getByTestId("project-config-aspect-ratio")).toHaveValue("16:9");

    act(() => {
      window.dispatchEvent(new CustomEvent("avw-settings-updated", { detail: { writeMode: { value: "readonly" } } }));
    });
    const banner = await screen.findByTestId("project-config-readonly-banner");
    expect(banner).toHaveClass("readonly-banner");
    expect(banner).toHaveAttribute("data-can-export", "false");
  });
});
