// @vitest-environment jsdom
// 阶段 S1 回归测试：视觉令牌/无障碍底座、双轴补字与 data-tip、Ctrl+K 命令面板、
// 总览纠错去重、外部交接复制反馈与统一只读横幅。
import "@testing-library/jest-dom/vitest";

import { existsSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import path from "node:path";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CommandPalette } from "../../src/ui/components/command-palette.js";
import { ExternalHandoffButton } from "../../src/ui/components/workspace/external-handoff-button.js";
import { ReadonlyBanner } from "../../src/ui/components/workspace/readonly-banner.js";
import { setOpenSummary } from "../../src/ui/lib/session-store.js";
import { OverviewPage } from "../../src/ui/pages/overview-page.js";
import { buildOverviewDashboard } from "../../src/service/project/overview-aggregator.js";
import { createProjectSession } from "../../src/service/project/session.js";
import { writePublishWorkspace } from "../../src/service/publish/store.js";
import { createEmptyPublishBundle } from "../../src/service/publish/types.js";
import { createHealthCheckFixture } from "../helpers/project-fixture.js";
import { installDesktopStub, okBody, resetUiState, routingApiRequest, SUMMARY_FIXTURE } from "./helpers.js";
import { expectNoExternalCalls, installZeroExternalProbe, restoreZeroExternalProbe } from "./zero-external.js";

function desktopFile(...parts: string[]): string {
  const candidates = [
    path.resolve(process.cwd(), ...parts),
    path.resolve(process.cwd(), "apps/desktop", ...parts),
  ];
  const hit = candidates.find((p) => existsSync(p));
  if (!hit) throw new Error(`Missing file: ${parts.join("/")}`);
  return hit;
}

function relativeLuminance(hex: string): number {
  const channels = hex.replace("#", "").match(/.{2}/g)!.map((pair) => {
    const v = Number.parseInt(pair, 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0]! + 0.7152 * channels[1]! + 0.0722 * channels[2]!;
}

function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

beforeEach(() => {
  resetUiState();
  installZeroExternalProbe();
  setOpenSummary(SUMMARY_FIXTURE);
  window.location.hash = "#/overview";
});

afterEach(() => {
  try {
    expectNoExternalCalls();
  } finally {
    cleanup();
    resetUiState();
    restoreZeroExternalProbe();
  }
});

describe("S1 · 设计令牌、对比度与无障碍静态护栏", () => {
  it("tokens.css / shell.css / components.css / views-hubs.css 满足 S1 底座规范", () => {
    const tokens = readFileSync(desktopFile("src/ui/design/tokens.css"), "utf8");
    const shell = readFileSync(desktopFile("src/ui/design/shell.css"), "utf8");
    const components = readFileSync(desktopFile("src/ui/design/v5/components.css"), "utf8");
    const hubs = readFileSync(desktopFile("src/ui/design/v5/views-hubs.css"), "utf8");

    expect(tokens).toContain("--gutter-gap: 8px;");
    expect(tokens).toContain("--wb-bg-dark: #07090d;");
    expect(tokens).toContain("--wb-panel-dark: #12151b;");
    expect(tokens).toContain("--wb-panel-2-dark: #1b2029;");
    expect(tokens).toContain("--wb-panel-3-dark: #262d3b;");
    expect(tokens).toContain("--z-dropdown: 55;");
    expect(tokens).toContain("--z-overlay: 60;");
    expect(tokens).toContain("--z-modal: 80;");
    expect(tokens).toContain("prefers-reduced-motion: reduce");
    expect(tokens).toContain("prefers-reduced-transparency: reduce");
    expect(tokens).toContain("prefers-contrast: more");
    expect(tokens).toContain("forced-colors: active");

    const ink3Dark = tokens.match(/--wb-ink-3-dark:\s*(#[0-9a-f]{6})/iu)?.[1];
    const inputBorderDark = tokens.match(/--wb-input-border-dark:\s*(#[0-9a-f]{6})/iu)?.[1];
    const inputBorderLight = tokens.match(/--wb-input-border-light:\s*(#[0-9a-f]{6})/iu)?.[1];
    expect(ink3Dark).toBeTruthy();
    expect(inputBorderDark).toBeTruthy();
    expect(inputBorderLight).toBeTruthy();
    expect(contrastRatio(ink3Dark!, "#262d3b")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(inputBorderDark!, "#262d3b")).toBeGreaterThanOrEqual(3);
    expect(contrastRatio(inputBorderLight!, "#e1e7f0")).toBeGreaterThanOrEqual(3);

    expect(shell).not.toMatch(/\.locale-picker__menu\s*\{[^}]*z-index:\s*120/u);
    expect(shell).toMatch(/\.locale-picker__menu\s*\{[^}]*z-index:\s*var\(--z-dropdown\)/u);
    expect(shell).not.toContain("font-size: 10.5px");
    expect(shell).toContain('.app-sidebar__link[data-tip]::after');
    expect(shell).toContain('.app-stepbar__link[data-tip]::before');
    expect(shell).toContain(".app-stepbar__label");

    expect(components).not.toContain("[data-demo-deadtext]");
    expect(components).toContain("--cc-label-w, 80px");
    expect(components).toMatch(/\.field-textarea\s*\{[^}]*border:\s*1px solid var\(--wb-input-border\)/u);

    expect(hubs).not.toContain("max-block-size: 120px");
  });
});

describe("S1 · Ctrl+K 全局命令面板、交接提示与统一只读横幅", () => {
  it("CommandPalette 支持 Ctrl+K 打开、IME 与弹窗守卫、筛选跳转及 Esc 归还焦点", async () => {
    const user = userEvent.setup();
    render(
      <div>
        <button type="button" data-testid="trigger-anchor">触发源</button>
        <CommandPalette />
      </div>,
    );

    const anchor = screen.getByTestId("trigger-anchor");
    anchor.focus();

    // IME 合成态下不误开
    fireEvent.keyDown(window, { key: "k", ctrlKey: true, isComposing: true });
    expect(screen.queryByTestId("command-palette")).toBeNull();

    // 正常 Ctrl+K 打开
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    const palette = await screen.findByTestId("command-palette");
    expect(palette).toBeInTheDocument();

    const input = screen.getByTestId("command-palette-input");
    await user.type(input, "发布物料");
    const targetOption = screen.getByTestId("command-palette-item-step:publish");
    expect(targetOption).toBeInTheDocument();
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(window.location.hash).toBe("#/publish"));
    expect(screen.queryByTestId("command-palette")).toBeNull();

    // 重新打开后 Esc 关闭并归还焦点
    anchor.focus();
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    await screen.findByTestId("command-palette");
    fireEvent.keyDown(screen.getByTestId("command-palette-input"), { key: "Escape" });
    await waitFor(() => expect(screen.queryByTestId("command-palette")).toBeNull());
    await waitFor(() => expect(anchor).toHaveFocus());

    // 已有打开的模态弹窗时不抢 Ctrl+K
    const otherModal = document.createElement("div");
    otherModal.setAttribute("role", "dialog");
    otherModal.setAttribute("aria-modal", "true");
    document.body.appendChild(otherModal);
    try {
      fireEvent.keyDown(window, { key: "k", ctrlKey: true });
      expect(screen.queryByTestId("command-palette")).toBeNull();
    } finally {
      otherModal.remove();
    }
  });

  it("ExternalHandoffButton 复制成功后显示轻量提示气泡，ReadonlyBanner 如实表达导出状态", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    installDesktopStub({
      apiRequest: routingApiRequest([
        {
          method: "GET",
          path: /^\/api\/project\/collab\/handoff/u,
          respond: () => okBody({ target: "overview", promptText: "请协助查看当前项目", copyReady: true }),
        },
      ]),
    });

    render(
      <div>
        <ExternalHandoffButton target="overview" testId="s1-handoff" />
        <ReadonlyBanner canExport={false} testId="s1-ro-no-export" />
        <ReadonlyBanner canExport={true} testId="s1-ro-can-export" />
      </div>,
    );

    await user.click(screen.getByTestId("s1-handoff"));
    await waitFor(() => expect(screen.getByTestId("s1-handoff")).toHaveTextContent("已复制"));
    const toast = screen.getByTestId("s1-handoff-toast");
    expect(toast).toHaveAttribute("role", "status");
    expect(toast).toHaveAttribute("aria-live", "polite");
    expect(toast).toHaveTextContent("已复制交接指令，请粘贴到外部 AI 对话");

    expect(screen.getByTestId("s1-ro-no-export")).toHaveTextContent("无法保存或导出");
    expect(screen.getByTestId("s1-ro-can-export")).toHaveTextContent("仍可预览并导出草稿");
    await user.click(screen.getByTestId("s1-ro-no-export-settings"));
    expect(window.location.hash).toBe("#/app-settings");
  });
});

describe("S1 · OverviewPage 纠错、状态统一与体检折叠", () => {
  it("有过期/提醒时左上微标不再误报绿灯正常；超过 3 条可折叠展开；只读态显示统一横幅", async () => {
    const user = userEvent.setup();
    installDesktopStub({
      apiRequest: routingApiRequest([
        { method: "GET", path: "/api/settings/write-mode", respond: () => okBody({ mode: "readonly" }) },
        {
          method: "POST",
          path: "/api/project/auto-health-check",
          respond: () =>
            okBody({
              checkedAt: "2026-12-26T00:00:00.000Z",
              writeMode: "readonly",
              autoFixedCount: 0,
              remainingIssueCount: 0,
              status: "ok",
              summaryText: "项目结构正常",
              details: { issues: [], autoFixedItems: [], warnings: [] },
            }),
        },
        {
          method: "GET",
          path: "/api/project/overview-dashboard",
          respond: () =>
            okBody({
              projectName: "测试短片",
              logline: "测试梗概",
              sceneCount: 1,
              shotCount: 3,
              totalDurationSec: 45,
              keyframes: { ready: 0, total: 3 },
              videos: { ready: 0, total: 3 },
              steps: [],
              nextAction: { route: "images", label: "生成关键帧画面" },
              todos: [],
              scenes: [
                { sceneId: "scene-001", number: 1, title: "早市", readyUnits: 0, totalUnits: 6, readyPct: 0, shots: [] },
              ],
              promptLintSummary: { errorCount: 0, warningCount: 0, items: [] },
              freshnessSummary: {
                staleCount: 4,
                items: [1, 2, 3, 4].map((idx) => ({
                  relPath: `06_执行计划/0${idx}_文件${idx}.md`,
                  upstreamRelPath: "05_视频生成/00_视频发片提示词总单.md",
                  reason: `落后于上游「第 5 步视频生成」（落后约 ${idx} 天）`,
                  targetLabel: `第 6 步成片制作与导出 · 文件${idx}`,
                  route: "production",
                })),
              },
            }),
        },
      ]),
    });

    render(<OverviewPage />);

    const badge = await screen.findByTestId("overview-health-badge");
    expect(badge).toHaveClass("is-attention");
    expect(badge).toHaveTextContent("4 项待核对");
    expect(badge).not.toHaveTextContent("项目结构正常");
    expect(screen.getByTestId("overview-next-cta")).toHaveTextContent("继续：生成关键帧画面");
    expect(await screen.findByTestId("overview-readonly-banner")).toBeInTheDocument();

    expect(screen.getAllByTestId("overview-diagnostic-freshness-item")).toHaveLength(3);
    const toggle = screen.getByTestId("overview-diagnostics-toggle");
    expect(toggle).toHaveTextContent("展开其余 1 项");
    await user.click(toggle);
    expect(screen.getAllByTestId("overview-diagnostic-freshness-item")).toHaveLength(4);
    expect(screen.getByTestId("overview-diagnostics-toggle")).toHaveTextContent("收起明细");
  });
});

describe("S1 · overview-aggregator 前期研究拆分、可读时长与第 7 步状态口径", () => {
  it("区分前期研究简报与第 1 步策划、将秒数转为可读时长，并在成片/视频未就绪时避免第 7 步标 done", async () => {
    const fixture = await createHealthCheckFixture("s1-overview-agg");
    const session = createProjectSession();
    try {
      const researchDir = path.join(fixture.projectRoot, "00_前期研究");
      const conceptDir = path.join(fixture.projectRoot, "01_概念策划");
      const publishDir = path.join(fixture.projectRoot, "07_发布物料");
      mkdirSync(researchDir, { recursive: true });
      mkdirSync(conceptDir, { recursive: true });
      mkdirSync(publishDir, { recursive: true });

      const briefAbs = path.join(researchDir, "04_创作简报.md");
      const scriptAbs = path.join(conceptDir, "剧本.md");
      writeFileSync(briefAbs, "# 创作简报\n\n前期资料。\n", "utf8");
      writeFileSync(scriptAbs, "# 剧本\n\n- 一句话梗概：清晨修伞。\n\n## 第 1 场 早市\n正文。\n", "utf8");

      const now = Date.now();
      const ninetySevenDaysAgo = new Date(now - 97 * 86400 * 1000);
      utimesSync(briefAbs, ninetySevenDaysAgo, ninetySevenDaysAgo);
      utimesSync(scriptAbs, new Date(now), new Date(now));

      const bundle = createEmptyPublishBundle();
      for (const id of Object.keys(bundle.platforms) as Array<keyof typeof bundle.platforms>) {
        bundle.platforms[id].enabled = false;
      }
      bundle.platforms.bilibili.enabled = true;
      bundle.platforms.bilibili.title = "测试标题";
      bundle.platforms.bilibili.body = "测试正文内容";
      await writePublishWorkspace(fixture.projectRoot, bundle);

      await session.openProject(fixture.projectRoot);
      const res = await buildOverviewDashboard(session);
      expect(res.ok).toBe(true);
      if (!res.ok) return;

      const step7 = res.data.steps.find((s) => s.key === "publish");
      expect(step7).toBeDefined();
      expect(step7!.status).not.toBe("done");
      expect(step7!.status).toBe("active");
      expect(step7!.statusText).toBe("1 平台文案就绪");

      const briefStale = res.data.freshnessSummary?.items.find((i) => i.relPath.startsWith("00_前期研究/"));
      expect(briefStale).toBeDefined();
      expect(briefStale!.targetLabel).toContain("前期研究简报");
      expect(briefStale!.reason).toContain("第 1 步策划与剧本");
      expect(briefStale!.reason).not.toMatch(/\d{4,}\s*秒/u);
      expect(briefStale!.reason).toContain("约 97 天");
    } finally {
      await session.close().catch(() => undefined);
      fixture.cleanup();
    }
  });
});
