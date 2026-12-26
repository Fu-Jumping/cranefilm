// @vitest-environment jsdom
// 阶段 S2B 回归测试：四大中心改名理顺、按文件+多视角导入完整迁入素材库、
// 改稿确认双态防误撤回语义、选片与任务空态与去重、Step 7 发布页画幅自适应/空封面禁用/双冲突合并。
import "@testing-library/jest-dom/vitest";

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createEmptyPublishBundle } from "../../src/service/publish/types.js";
import { CommandPalette, OPEN_COMMAND_PALETTE_EVENT } from "../../src/ui/components/command-palette.js";
import { GenerationExtensionHost } from "../../src/ui/components/extensions/generation-extension-provider.js";
import { GenerationExtensionSlot } from "../../src/ui/components/extensions/generation-extension-slot.js";
import { ProjectNavigation } from "../../src/ui/components/project-navigation.js";
import { PROJECT_FILES_CHANGED_EVENT } from "../../src/ui/components/workspace/external-files-changed-banner.js";
import { clearHotExitStash, computeHotExitBaseHash, saveHotExitStash } from "../../src/ui/lib/hot-exit-stash.js";
import type { ExternalReviewBatchView } from "../../src/ui/lib/review-peek-client.js";
import { setOpenSummary } from "../../src/ui/lib/session-store.js";
import { refreshShellStatus } from "../../src/ui/lib/shell-status.js";
import { GenerationPage } from "../../src/ui/pages/generation-page.js";
import { LibraryPage } from "../../src/ui/pages/library/library-page.js";
import { ReviewPage } from "../../src/ui/pages/review/review-page.js";
import { PublishWorkspace } from "../../src/ui/pages/steps/publish-workspace.js";
import {
  installDesktopStub,
  okBody,
  resetUiState,
  routingApiRequest,
  SUMMARY_FIXTURE,
} from "./helpers.js";
import { proposalDetailFixture, proposalSummaryFixture } from "./workbench-fixtures.js";

function makePublishPayload(bundle = createEmptyPublishBundle()) {
  return {
    fileExists: true,
    bundle,
    leaks: [],
    readOnly: false,
  };
}

function makeExternalBatch(): ExternalReviewBatchView {
  return {
    schemaVersion: 1,
    batchId: "ext-s2b-1",
    source: "external-push",
    title: "外部 AI 改写对白",
    summary: "外部工具已调整两处字段",
    createdAt: "2026-12-26T10:00:00.000Z",
    status: "pending",
    checks: {
      verifyIssueCount: 0,
      verifyIssues: [],
      lintWarningCount: 0,
      lintWarnings: [],
      staleCount: 0,
      staleItems: [],
    },
    files: [
      {
        relPath: "03_分镜与镜头/场-001/镜头组-001/镜头-001/00_镜头-001.md",
        changeType: "modified",
        baselineSha256: "a".repeat(64),
        currentSha256: "b".repeat(64),
        lineDiffSummary: { added: 2, removed: 2 },
        partialCapable: true,
        editableFieldKeys: ["kv:标题", "kv:动作"],
        fieldDiffs: [
          { fieldKey: "kv:标题", fieldLabel: "标题", before: "旧标题", after: "新标题" },
          { fieldKey: "kv:动作", fieldLabel: "动作", before: "旧动作", after: "新动作" },
        ],
      },
    ],
  };
}

describe("S2B 四大中心改名理顺、统一导入与发布页回归", () => {
  beforeEach(() => {
    window.localStorage.clear();
    clearHotExitStash(`publish:${SUMMARY_FIXTURE.projectRoot}`);
    resetUiState();
    window.location.hash = "#/overview";
    setOpenSummary(SUMMARY_FIXTURE);
    refreshShellStatus();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    clearHotExitStash(`publish:${SUMMARY_FIXTURE.projectRoot}`);
  });

  it("导航改名为「改稿确认」「选片与任务」，命令面板保留旧名作搜索别名", async () => {
    const user = userEvent.setup();
    installDesktopStub({
      apiRequest: routingApiRequest([{ method: "GET", path: "/api/settings/write-mode", respond: () => okBody({ mode: "approval" }) }]),
    });
    render(
      <>
        <ProjectNavigation current="overview" />
        <CommandPalette />
      </>,
    );

    expect(screen.getByRole("link", { name: "改稿确认" })).toHaveAttribute("href", "#/review");
    expect(screen.getByRole("link", { name: "选片与任务" })).toHaveAttribute("href", "#/generation");

    window.dispatchEvent(new CustomEvent(OPEN_COMMAND_PALETTE_EVENT));
    const input = await screen.findByTestId("command-palette-input");
    await user.type(input, "集中审核");
    expect(screen.getByTestId("command-palette-item-hub:review")).toHaveTextContent("改稿确认");
    await user.clear(input);
    await user.type(input, "暗房选片");
    expect(screen.getByTestId("command-palette-item-hub:generation")).toHaveTextContent("选片与任务");
  });

  it("GenerationExtensionSlot 为素材库与选片页区分动作文案，不改变 Step 4 默认文案", async () => {
    installDesktopStub({
      apiRequest: routingApiRequest([
        {
          method: "GET",
          path: "/api/extensions/generation/status",
          respond: () =>
            okBody({
              mounted: true,
              providerId: "dreamina",
              displayName: "即梦",
              capabilities: { image: true, video: true },
            }),
        },
      ]),
    });
    render(
      <>
        <GenerationExtensionHost projectRoot={SUMMARY_FIXTURE.projectRoot} />
        <GenerationExtensionSlot slotId="step4-keyframe" modality="image" targetId="shot-001" />
        <GenerationExtensionSlot slotId="library-freeform" modality="image" targetId="library-freeform" />
        <GenerationExtensionSlot slotId="darkroom-batch" modality="image" targetId="shot-001" />
      </>,
    );

    expect(await screen.findByTestId("gen-ext-trigger-step4-keyframe")).toHaveTextContent("即梦生图");
    expect(screen.getByTestId("gen-ext-trigger-library-freeform")).toHaveTextContent("试画草稿（不绑镜头）");
    expect(screen.getByTestId("gen-ext-trigger-darkroom-batch")).toHaveTextContent("生成当前对象");
  });

  it("素材库统一导入面板完整保留「按目录+多视角开关」与「按文件导入」，维护菜单收纳低频操作", async () => {
    const user = userEvent.setup();
    const ingestCalls: unknown[] = [];
    installDesktopStub({
      apiRequest: routingApiRequest([
        { method: "GET", path: "/api/settings/write-mode", respond: () => okBody({ mode: "approval" }) },
        {
          method: "GET",
          path: /^\/api\/project\/references/u,
          respond: () => okBody({ items: [], counts: { all: 0, external: 0, freeform_gen: 0, unreferenced: 0, missing: 0 }, orphans: [] }),
        },
        { method: "GET", path: "/api/project/settings-entities", respond: () => okBody({ groups: [], documents: [], entityCount: 0, variantCount: 0, warnings: [] }) },
        { method: "GET", path: "/api/project/prompts/step4", respond: () => okBody({ shots: [] }) },
        {
          method: "POST",
          path: "/api/media/ingest",
          respond: (_m: string, _p: string, body: unknown) => {
            ingestCalls.push(body);
            return okBody({ mode: (body as { mode?: string }).mode ?? "batch", dryRun: false, importedCount: 1, skippedCount: 0, duplicateCount: 0, reportPath: null });
          },
        },
      ]),
    });

    render(<LibraryPage />);
    expect(await screen.findByTestId("library-empty-assets")).toHaveTextContent("不会改动已有正式稿");

    // 1. 维护菜单收纳重连丢图/清理旧图/回收站
    await user.click(screen.getByTestId("library-maintenance-menu-btn"));
    const maintMenu = screen.getByTestId("library-maintenance-menu");
    expect(within(maintMenu).getByText("重连丢图")).toBeInTheDocument();
    expect(within(maintMenu).getByText("清理旧图")).toBeInTheDocument();
    expect(within(maintMenu).getByText("回收站")).toBeInTheDocument();
    await user.keyboard("{Escape}");

    // 2. 按目录模式保留「同时启用多视角」选项且可取消勾选
    await user.click(screen.getByTestId("library-media-ingest"));
    const enableBox = screen.getByTestId("library-ingest-enable") as HTMLInputElement;
    expect(enableBox.checked).toBe(true);
    await user.click(enableBox);
    expect(enableBox.checked).toBe(false);
    await user.type(screen.getByTestId("library-ingest-dir-input"), "D:/imports/views");
    await user.click(screen.getByTestId("library-ingest-submit"));
    await waitFor(() => expect(ingestCalls).toHaveLength(1));
    expect(ingestCalls[0]).toMatchObject({ mode: "batch", sourceDir: "D:/imports/views", enable: false });

    // 3. 按文件导入完整迁入素材库
    await user.click(screen.getByTestId("library-media-ingest"));
    await user.click(screen.getByTestId("library-ingest-mode-files"));
    await user.type(screen.getByTestId("library-ingest-target-input"), "镜头-001/关键帧-01");
    await user.type(screen.getByTestId("library-ingest-file-path-input"), "D:/imports/frame-01.png");
    await user.click(screen.getByTestId("library-ingest-add-file-path"));
    await user.click(screen.getByTestId("library-ingest-submit"));
    await waitFor(() => expect(ingestCalls).toHaveLength(2));
    expect(ingestCalls[1]).toMatchObject({
      mode: "files",
      targets: ["镜头-001/关键帧-01"],
      files: ["D:/imports/frame-01.png"],
    });
  });

  it("选片与任务页去除重复配置按钮与导入弹窗，补齐空态三要素、花销账本与主次按钮", async () => {
    installDesktopStub({
      apiRequest: routingApiRequest([
        { method: "GET", path: "/api/settings/write-mode", respond: () => okBody({ mode: "approval" }) },
        { method: "GET", path: "/api/generation/picking-queue", respond: () => okBody({ items: [] }) },
        { method: "GET", path: "/api/tasks", respond: () => okBody({ tasks: [] }) },
        { method: "GET", path: "/api/generation/ledger", respond: () => okBody({ costKind: "simulated", rows: [], byShot: {}, byType: {}, summary: { count: 0, estimatedTotal: 0, actualTotal: 0 } }) },
      ]),
    });
    render(<GenerationPage />);

    expect(await screen.findByTestId("gen-pick-empty-guide")).toHaveTextContent("去第 4 步生成关键帧");
    expect(screen.queryByRole("button", { name: "项目配置" })).not.toBeInTheDocument();
    expect(screen.queryByTestId("gen-ingest-open")).not.toBeInTheDocument();
    expect(screen.getByTestId("gen-goto-library-import")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "花销账本" })).toBeInTheDocument();
    expect(screen.getByText("显示已淘汰")).toBeInTheDocument();
  });

  it("改稿确认页明确双态防误撤回状态标、待返修工单移入左栏、单文件部分取消时禁用整批保留", async () => {
    const user = userEvent.setup();
    const proposal = proposalSummaryFixture({ id: "p-s2b", newGoal: "调整开场对白" });
    const detail = proposalDetailFixture({ record: { id: "p-s2b" }, selected: true });
    const extBatch = makeExternalBatch();

    installDesktopStub({
      apiRequest: routingApiRequest([
        { method: "GET", path: "/api/settings/write-mode", respond: () => okBody({ mode: "approval" }) },
        { method: "GET", path: "/api/review/queue", respond: () => okBody({ derivedAt: "now", proposals: [proposal], shots: [] }) },
        { method: "GET", path: "/api/proposals?status=handled", respond: () => okBody({ proposals: [] }) },
        { method: "GET", path: "/api/proposals/p-s2b", respond: () => okBody(detail) },
        { method: "GET", path: "/api/review/external/queue", respond: () => okBody({ derivedAt: "now", pendingBatches: [extBatch], resolvedBatches: [], baselineStatus: "ready" }) },
        { method: "GET", path: "/api/review/external/annotations", respond: () => okBody({ annotations: [], openCount: 0, resolvedCount: 0, totalCount: 0, hasLegacyNotes: false }) },
        { method: "GET", path: /^\/api\/review\/peek/u, respond: () => okBody({ target: "doc:core", title: "原文", typeLabel: "文稿", exists: true, sections: [] }) },
      ]),
    });

    render(<ReviewPage />);
    expect(await screen.findByTestId("review-auto-next")).toHaveTextContent("处理后自动下一条");
    expect(screen.getByTestId("review-mixed-group-note")).toHaveTextContent("仅适用于「尚未改原文」的内部提案");

    // 待返修工单位于左栏 queue-rail 内
    const rail = screen.getByTestId("review-queue-rail");
    expect(within(rail).getByTestId("review-annotations-panel")).toBeInTheDocument();

    // 外部批次双态标：已写入原文
    const extBanner = await screen.findByTestId("review-state-banner-external");
    expect(extBanner).toHaveTextContent("已写入原文（取消勾选 = 恢复旧版）");

    // 取消勾选 1 处字段后，单文件主按钮显式提示保留/撤回，底部整批保留被安全禁用防误覆盖
    const fileCard = screen.getByTestId("external-review-file");
    const checkboxes = within(fileCard).getAllByRole("checkbox");
    await user.click(checkboxes[0]!);
    expect(within(fileCard).getByTestId(`external-file-partial-apply-${extBatch.files[0]!.relPath}`)).toHaveTextContent("保留所选，撤回未选（保留 1 处 / 撤回 1 处）");
    expect(screen.getByTestId("external-batch-keep")).toBeDisabled();

    // 切换到内部提案双态标：尚未改原文
    await user.click(screen.getByTestId("review-proposal-toggle-p-s2b"));
    const propBanner = await screen.findByTestId("review-state-banner-proposal");
    expect(propBanner).toHaveTextContent("尚未改原文（勾选 = 写入）");
    expect(screen.getByTestId("review-apply")).toHaveTextContent("应用所选改动");
  });

  it("改稿确认空态与只读态：无待审具三要素引导，只读禁用建立对照原稿并接入 ReadonlyBanner", async () => {
    installDesktopStub({
      apiRequest: routingApiRequest([
        { method: "GET", path: "/api/settings/write-mode", respond: () => okBody({ mode: "readonly" }) },
        { method: "GET", path: "/api/review/queue", respond: () => okBody({ derivedAt: "now", proposals: [], shots: [] }) },
        { method: "GET", path: "/api/proposals?status=handled", respond: () => okBody({ proposals: [] }) },
        { method: "GET", path: "/api/review/external/queue", respond: () => okBody({ derivedAt: "now", pendingBatches: [], resolvedBatches: [], baselineStatus: "missing" }) },
      ]),
    });

    render(<ReviewPage />);
    expect(await screen.findByTestId("review-readonly-banner")).toHaveAttribute("data-can-export", "false");
    expect(screen.getByTestId("review-baseline-init-btn")).toBeDisabled();
    expect(screen.getByTestId("review-baseline-init-btn")).toHaveTextContent("只读不可建立");
    expect(screen.getByTestId("review-empty-stage")).toHaveTextContent("当前正式稿件安全");
    expect(screen.getByTestId("review-go-generation")).toHaveTextContent("挑图挑视频请去选片与任务");
  });

  it("Step 7 发布页：空封面禁用裁切、禁用平台不挂告警点、16:9 自动横版预览、双冲突横幅合并", async () => {
    const user = userEvent.setup();
    const bundle = createEmptyPublishBundle();
    bundle.platforms.kuaishou.enabled = false;
    bundle.platforms.kuaishou.title = "超".repeat(120);
    const diskSerialized = JSON.stringify(bundle);
    const staleDraft = structuredClone(bundle);
    staleDraft.platforms.douyin.title = "旧草稿标题";
    saveHotExitStash(`publish:${SUMMARY_FIXTURE.projectRoot}`, {
      baseSha256: "0".repeat(64) === computeHotExitBaseHash(diskSerialized) ? "1".repeat(64) : "0".repeat(64),
      bundle: staleDraft,
    });

    installDesktopStub({
      apiRequest: routingApiRequest([
        { method: "GET", path: "/api/settings/write-mode", respond: () => okBody({ mode: "approval" }) },
        { method: "GET", path: "/api/publish", respond: () => okBody(makePublishPayload(bundle)) },
      ]),
    });

    render(<PublishWorkspace projectRoot={SUMMARY_FIXTURE.projectRoot} />);
    expect(await screen.findByTestId("publish-copy-bundle")).toHaveTextContent("复制整套文案");
    expect(screen.getByTestId("publish-open-crop-modal")).toBeDisabled();
    expect(screen.getByTestId("publish-cover-empty-hint")).toHaveTextContent("请先选择一张封面图");

    // 未启用平台不挂红黄告警点与超限标签
    const ksRow = screen.getByTestId("publish-platform-row-kuaishou");
    expect(ksRow.querySelector(".pub-plat-dot.is-error")).toBeNull();
    expect(within(ksRow).queryByTestId("publish-badge-err-kuaishou")).not.toBeInTheDocument();

    // 16:9 封面默认自动渲染横版预览框，并可手动切换竖版
    expect(screen.getByTestId("publish-preview-frame")).toHaveAttribute("data-orientation", "landscape");
    await user.click(within(screen.getByTestId("publish-preview-orientation")).getByRole("button", { name: "竖版" }));
    expect(screen.getByTestId("publish-preview-frame")).toHaveAttribute("data-orientation", "portrait");

    // 修改后触发外部文件变更 -> 双冲突横幅合并为 1 条
    fireEvent.change(screen.getByTestId("publish-title-input"), { target: { value: "本地新改动" } });
    fireEvent(
      window,
      new CustomEvent(PROJECT_FILES_CHANGED_EVENT, {
        detail: { projectRoot: SUMMARY_FIXTURE.projectRoot, categories: ["config"], relPaths: ["07_发布物料/publish.json"] },
      }),
    );
    await waitFor(() => {
      expect(screen.getByTestId("publish-stash-conflict-banner")).toBeInTheDocument();
      expect(screen.queryByTestId("external-files-changed-banner")).not.toBeInTheDocument();
    });
  });
});
