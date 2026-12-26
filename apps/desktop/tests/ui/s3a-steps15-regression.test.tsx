// @vitest-environment jsdom
// 阶段 S3A 专项回归测试：
// - Step 1 叙述体剧本 0 人提示纠偏、SRC-0001 收进排查信息、ReadonlyBanner；
// - Step 2 候选缩略图、下一步可见文字、放弃改动/保存草稿间距与 ReadOnlyBanner；
// - Step 3 当前镜头/全片时长区分、编辑读屏名一致、删段预填结构编辑弹窗、窄窗遮罩与死 CSS 清理；
// - Step 4/5 共享层抽离、成品预览回主舞台、候选卡片默认精简 + 图标不撞车、Step 5 空槽 vs 待审精准区分与模型名统一；
// - ReferenceSlotBar 默认紧凑折叠按需展开、CropDialog 可视化比例/拖拽框选 + 像素输入默认折叠；
// - GenerationDispatchModal 接线 ModelSwitchBlockerDialog（切换低上限模型防丢图且重报不绕过门禁）。
import "@testing-library/jest-dom/vitest";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GenerationDispatchModal } from "../../src/ui/components/extensions/generation-dispatch-modal.js";
import {
  CropDialog,
  ReferenceSlotBar,
  type AttachedReferenceSlot,
} from "../../src/ui/components/references/index.js";
import type { Step4WorkspaceView, Step5WorkspaceView } from "../../src/ui/lib/prompt-client.js";
import { setOpenSummary } from "../../src/ui/lib/session-store.js";
import { ImagesWorkspace } from "../../src/ui/pages/steps/images-workspace.js";
import {
  formatHumanCandidateTag,
  friendlyModelName,
  stripTechnicalEntityCodes,
} from "../../src/ui/pages/steps/prompt-workspace-shared.js";
import { ScriptWorkspace } from "../../src/ui/pages/steps/script-workspace.js";
import { StoryboardWorkspace } from "../../src/ui/pages/steps/storyboard-workspace.js";
import { VideosWorkspace } from "../../src/ui/pages/steps/videos-workspace.js";
import { SUMMARY_FIXTURE, installDesktopStub, okBody, resetUiState, routingApiRequest } from "./helpers.js";
import { structureSnapshotFixture } from "./structure-edit-fixtures.js";
import { expectNoExternalCalls, installZeroExternalProbe, restoreZeroExternalProbe } from "./zero-external.js";

const SHA_A = "a".repeat(64);
const SHA_B = "b".repeat(64);

function makeStep4Fixture(candidates: Step4WorkspaceView["shots"][number]["keyframes"][number]["candidates"] = []): Step4WorkspaceView {
  return {
    projectRoot: SUMMARY_FIXTURE.projectRoot,
    projectName: SUMMARY_FIXTURE.projectName,
    aspectRatio: "16:9",
    styleMode: "text",
    styleModeNotice: "文字定风",
    turnaroundKeepWhiteBg: true,
    projectDefaultAvoidTerms: ["水印"],
    defaultImageModelKey: "gpt-image-2",
    libraryItems: [],
    shots: [
      {
        shotId: "shot-001",
        sceneId: "scene-001",
        groupId: "group-001",
        shotNumberLabel: "01",
        displayName: "巷口驻足",
        keyframes: [
          {
            id: "keyframe-01",
            no: "01",
            segmentNumber: 1,
            moment: "开场",
            shotSize: "中景",
            camera: "平视",
            relPath: "04_关键帧生成/00_图片发片提示词总单.md",
            mediaDirRelPath: "assets/keyframes/shot-001",
            modelKey: "gpt-image-2",
            platform: "gpt-image-2",
            params: { ratio: "16:9" },
            avoidMode: "inherit",
            avoidTerms: ["水印"],
            avoidTermsEn: ["watermark"],
            projectDefaultAvoidTerms: ["水印"],
            leadText: "",
            visualBody: "林澈站在雨夜巷口。",
            assembledPrompt: "林澈站在雨夜巷口。",
            copyablePromptSection: "林澈站在雨夜巷口。",
            canvasCardText: "",
            negativeConstraints: [],
            negativeConstraintsText: "",
            syncState: "auto",
            isOverridden: false,
            warnings: [],
            recheckReasons: [],
            referenceOrder: [],
            unlinkedRefs: [],
            candidates,
          },
        ],
      },
    ],
  } as unknown as Step4WorkspaceView;
}

function makeStep5Fixture(): Step5WorkspaceView {
  return {
    projectRoot: SUMMARY_FIXTURE.projectRoot,
    projectName: SUMMARY_FIXTURE.projectName,
    aspectRatio: "16:9",
    keyframeMode: "all",
    workflowProfile: "standard",
    defaultVideoModelKey: "star-video2.5",
    videoModelDisplayName: "Seedance 2.5",
    maxShotSeconds: 15,
    libraryItems: [],
    shots: [
      {
        shotId: "shot-001",
        sceneId: "scene-001",
        groupId: "group-001",
        shotNumberLabel: "01",
        displayName: "巷口驻足",
        relPath: "05_视频生成/00_视频发片提示词总单.md",
        mediaDirRelPath: "assets/videos/shot-001",
        modelKey: "star-video2.5",
        modeType: "image2video",
        params: { ratio: "16:9" },
        includeSegmentDuration: true,
        styleLimitMode: "inherit",
        styleLimit: "",
        projectDefaultStyleLimit: "电影写实",
        tailStyle: "",
        soundConstraints: { keepAmbient: true, noMusic: true, noSubtitle: true },
        leadBinding: "",
        overviewTask: "雨夜转身。",
        segments: [
          {
            storyboardId: "seg-01",
            number: 1,
            shotSize: "中景",
            durationSeconds: 5,
            rawText: "林澈慢慢转身。",
            renderedText: "林澈慢慢转身。",
          },
        ],
        assembledPrompt: "雨夜转身。\n\n林澈慢慢转身。",
        syncState: "auto",
        isOverridden: false,
        warnings: [],
        recheckReasons: [],
        referenceOrder: [],
        unlinkedRefs: [],
        targetDurationSeconds: 5,
        effectiveGenDurationSeconds: 5,
        keyframeGate: {
          passed: false,
          total: 1,
          accepted: 0,
          unreviewedKeyframeIds: ["keyframe-01"],
          message: "第 4 步尚有 1 张关键帧未审完（keyframe-01）。",
        },
        candidates: [
          {
            identityKey: "video:shot-001/视频",
            version: 1,
            candidate: 2,
            relativePath: "assets/videos/shot-001/v1c2.mp4",
            selected: false,
            humanState: "waiting",
            humanStateLabel: "待审",
          },
        ],
      },
    ],
  } as unknown as Step5WorkspaceView;
}

describe("S3A Step 1-5 simplification, shared layer, crop, and model switch guard", () => {
  beforeEach(() => {
    installZeroExternalProbe();
    resetUiState();
    setOpenSummary(SUMMARY_FIXTURE);
  });

  afterEach(() => {
    cleanup();
    expectNoExternalCalls();
    restoreZeroExternalProbe();
    vi.restoreAllMocks();
  });

  it("shared helpers translate internal model keys, versions, and entity codes cleanly", () => {
    expect(friendlyModelName("star-video2.5", "video")).toBe("Seedance 2.5");
    expect(formatHumanCandidateTag(1, 2)).toBe("第 1 版 · 候选 2");
    expect(stripTechnicalEntityCodes("角色 chr-aaaaaaaaaaaaaaaaaaaaaaaa 出场")).toBe("角色 已绑定设定 出场");
  });

  it("Step 1 shows honest label for narration-only script and hides SRC codes inside details", async () => {
    const api = routingApiRequest([
      { method: "GET", path: "/api/settings/write-mode", respond: () => okBody({ mode: "readonly" }) },
      {
        method: "GET",
        path: /^\/api\/project\/documents\?step=planning/,
        respond: () =>
          okBody({
            documents: [
              {
                id: "script",
                title: "剧本",
                relPath: "01_概念策划/02_剧本.md",
                content: "# 剧本\n\n## 第 1 场 夜巷\n\n林澈与阿岚在雨中走过长巷，无对白。\n",
              },
            ],
            warnings: [],
            researchEnabled: false,
          }),
      },
      {
        method: "GET",
        path: /^\/api\/project\/references/,
        respond: () =>
          okBody({
            items: [
              {
                id: "ref-1",
                fileName: "alley.png",
                relativePath: "assets/library/references/alley.png",
                sourceNote: "[SRC-0001] 灵感资料",
                intent: "scene_mood",
                creatorView: { title: "雨夜长巷氛围图" },
              },
            ],
            counts: {},
            orphans: [],
          }),
      },
      { method: "GET", path: "/api/project/storyboard", respond: () => okBody({ scenes: [], shotCount: 0 }) },
      { method: "GET", path: /^\/api\/project\/documents\?step=storyboard/, respond: () => okBody({ documents: [], warnings: [] }) },
    ]);
    installDesktopStub({ apiRequest: api });

    render(<ScriptWorkspace projectRoot={SUMMARY_FIXTURE.projectRoot} />);
    expect(await screen.findByTestId("script-stats")).toHaveTextContent("1 场 · 暂无对白角色");
    expect(screen.getByTestId("script-stats")).not.toHaveTextContent("0 人");
    expect(screen.getByTestId("script-readonly-banner")).toHaveClass("readonly-banner");

    fireEvent.click(screen.getByTestId("script-more-toggle"));
    fireEvent.click(screen.getByTestId("script-ref-toggle"));
    const srcBadge = await screen.findByTestId("script-ref-src-badge");
    const details = srcBadge.closest("details");
    expect(details).not.toBeNull();
    expect(details).not.toHaveAttribute("open");
  });

  it("Step 3 distinguishes current shot vs total film duration, aligns 编辑 aria-label, prefills delete in structure modal, and cleans dead CSS", async () => {
    const cssPath = [
      path.resolve(process.cwd(), "src/ui/design/v5/views-steps13.css"),
      path.resolve(process.cwd(), "apps/desktop/src/ui/design/v5/views-steps13.css"),
    ].find((p) => existsSync(p));
    expect(cssPath).toBeDefined();
    const cssText = readFileSync(cssPath!, "utf8");
    expect(cssText).not.toContain(".m3-sb-overview-row");
    expect(cssText).toContain(".m3-drawer-backdrop--floating.is-open");

    const api = routingApiRequest([
      { method: "GET", path: "/api/settings/write-mode", respond: () => okBody({ mode: "approval" }) },
      {
        method: "GET",
        path: "/api/project/storyboard",
        respond: () =>
          okBody({
            projectRoot: SUMMARY_FIXTURE.projectRoot,
            shotCount: 2,
            creativeDurationLimit: 45,
            scenes: [
              {
                sceneId: "scene-001",
                name: "夜巷",
                groups: [
                  {
                    groupId: "group-001",
                    name: "开场组",
                    shots: [
                      {
                        shotId: "shot-001",
                        sceneId: "scene-001",
                        groupId: "group-001",
                        name: "驻足",
                        introduction: "",
                        status: "complete",
                        duration: { total: 15, limit: 45, missing: 0 },
                        summaryRelPath: "03_分镜与镜头/shot-001/摘要.md",
                        summarySha256: SHA_A,
                        sceneOverviewRelPath: "03_分镜与镜头/scene-001/概览.md",
                        sceneOverviewSha256: SHA_A,
                        groupOverviewRelPath: "03_分镜与镜头/group-001/概览.md",
                        groupOverviewSha256: SHA_A,
                        referenceCategories: [],
                        referenceTokens: [],
                        boundSettingPreviews: [],
                        segments: [
                          {
                            storyboardId: "sb-1",
                            number: 1,
                            relPath: "03_分镜与镜头/shot-001/分镜-01.md",
                            sha256: SHA_A,
                            durationSeconds: 15,
                            fields: {
                              shotSize: "中景",
                              camera: "平视",
                              action: "站定",
                              movementType: "固定",
                              movement: "",
                              sound: "",
                            },
                            keyframes: [],
                            candidates: [],
                          },
                        ],
                      },
                      {
                        shotId: "shot-002",
                        sceneId: "scene-001",
                        groupId: "group-001",
                        name: "走远",
                        introduction: "",
                        status: "complete",
                        duration: { total: 30, limit: 45, missing: 0 },
                        summaryRelPath: "03_分镜与镜头/shot-002/摘要.md",
                        summarySha256: SHA_B,
                        sceneOverviewRelPath: "03_分镜与镜头/scene-001/概览.md",
                        sceneOverviewSha256: SHA_A,
                        groupOverviewRelPath: "03_分镜与镜头/group-001/概览.md",
                        groupOverviewSha256: SHA_A,
                        referenceCategories: [],
                        referenceTokens: [],
                        boundSettingPreviews: [],
                        segments: [
                          {
                            storyboardId: "sb-2",
                            number: 1,
                            relPath: "03_分镜与镜头/shot-002/分镜-01.md",
                            sha256: SHA_B,
                            durationSeconds: 30,
                            fields: {
                              shotSize: "远景",
                              camera: "平视",
                              action: "走远",
                              movementType: "固定",
                              movement: "",
                              sound: "",
                            },
                            keyframes: [],
                            candidates: [],
                          },
                        ],
                      },
                    ],
                  },
                ],
              },
            ],
          }),
      },
      { method: "GET", path: /^\/api\/project\/documents\?step=storyboard/, respond: () => okBody({ documents: [], warnings: [] }) },
      { method: "GET", path: "/api/project/structure", respond: () => okBody(structureSnapshotFixture()) },
      { method: "GET", path: "/api/project/structure/draft", respond: () => okBody(null) },
    ]);
    installDesktopStub({ apiRequest: api });

    render(<StoryboardWorkspace projectRoot={SUMMARY_FIXTURE.projectRoot} />);
    expect(await screen.findByTestId("storyboard-stats")).toHaveTextContent("1 场 2 镜 · 当前镜头 15s / 全片 45s");
    expect(screen.getByRole("tab", { name: "编辑" })).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("storyboard-delete-current-segment"));
    const dialog = await screen.findByTestId("storyboard-structure-dialog");
    await within(dialog).findByTestId("structure-composer");
    const actionSelect = dialog.querySelector("#structure-edit-action");
    expect(actionSelect).not.toBeNull();
    expect(actionSelect).toHaveValue("delete");
  });

  it("Step 4 puts picked preview in center stage, hides secondary candidate actions under 更多, and uses distinct icons for 选用 vs 通过", async () => {
    const step4 = makeStep4Fixture([
      {
        identityKey: "keyframe:shot-001/keyframe-01",
        version: 1,
        candidate: 2,
        relativePath: "assets/keyframes/shot-001/v1c2.png",
        selected: true,
        humanState: "accepted",
        humanStateLabel: "已通过",
      } as Step4WorkspaceView["shots"][number]["keyframes"][number]["candidates"][number],
    ]);
    const api = routingApiRequest([
      { method: "GET", path: "/api/settings/write-mode", respond: () => okBody({ mode: "approval" }) },
      { method: "GET", path: "/api/project/prompts/step4", respond: () => okBody(step4) },
    ]);
    installDesktopStub({ apiRequest: api });

    render(<ImagesWorkspace projectRoot={SUMMARY_FIXTURE.projectRoot} />);
    const centerPane = await screen.findByTestId("step4-center-pane");
    expect(within(centerPane).getByTestId("step4-stage-picked-frame")).toBeInTheDocument();
    expect(within(screen.getByTestId("step4-right-pane")).queryByTestId("step4-stage-picked-frame")).toBeNull();
    expect(screen.getByText("第 1 版 · 候选 2")).toBeInTheDocument();

    const acceptBtn = screen.getByTestId("step4-review-accept-1-2");
    expect(acceptBtn.closest(".popover-menu")).toHaveAttribute("hidden");
    fireEvent.click(screen.getByTestId("step4-cand-more-1-2"));
    expect(acceptBtn.closest(".popover-menu")).not.toHaveAttribute("hidden");

    const selectIcon = screen.getByTestId("step4-select-candidate-1-2").querySelector("svg")?.innerHTML;
    const acceptIcon = acceptBtn.querySelector("svg")?.innerHTML;
    expect(selectIcon).toBeTruthy();
    expect(acceptIcon).toBeTruthy();
    expect(selectIcon).not.toBe(acceptIcon);
  });

  it("Step 5 distinguishes missing keyframes from pending-review keyframes and unifies Seedance 2.5 display name", async () => {
    const step5 = makeStep5Fixture();
    let step4Candidates: Step4WorkspaceView["shots"][number]["keyframes"][number]["candidates"] = [];
    const api = routingApiRequest([
      { method: "GET", path: "/api/settings/write-mode", respond: () => okBody({ mode: "approval" }) },
      { method: "GET", path: "/api/project/prompts/step5", respond: () => okBody(step5) },
      { method: "GET", path: "/api/project/prompts/step4", respond: () => okBody(makeStep4Fixture(step4Candidates)) },
    ]);
    installDesktopStub({ apiRequest: api });

    const first = render(<VideosWorkspace projectRoot={SUMMARY_FIXTURE.projectRoot} />);
    await waitFor(() =>
      expect(screen.getByTestId("step5-gate-warning")).toHaveTextContent("第 4 步有 1 张关键帧待生成（尚未出图）"),
    );
    expect(screen.getByTestId("step5-model-display-name")).toHaveTextContent("Seedance 2.5");
    expect(screen.getByTestId("step5-model-display-name")).not.toHaveTextContent("star-video2.5");
    expect(within(screen.getByTestId("step5-center-pane")).getByTestId("step5-stage-picked-frame")).toBeInTheDocument();
    first.unmount();

    step4Candidates = [
      {
        identityKey: "keyframe:shot-001/keyframe-01",
        version: 1,
        candidate: 1,
        relativePath: "assets/keyframes/shot-001/v1c1.png",
        selected: true,
        humanState: "waiting",
        humanStateLabel: "待审",
      } as Step4WorkspaceView["shots"][number]["keyframes"][number]["candidates"][number],
    ];
    render(<VideosWorkspace projectRoot={SUMMARY_FIXTURE.projectRoot} />);
    await waitFor(() =>
      expect(screen.getByTestId("step5-gate-warning")).toHaveTextContent("第 4 步有 1 张关键帧待审图"),
    );
  });

  it("ReferenceSlotBar collapses secondary controls by default and expands on click", () => {
    const slots: AttachedReferenceSlot[] = [
      {
        id: "ref-1",
        referenceId: "ref-1",
        path: "assets/library/references/a.png",
        sha256: SHA_A,
        title: "林澈正视图",
        intent: "character",
        strength: "balanced",
      },
    ];
    render(<ReferenceSlotBar slots={slots} onChangeSlots={() => undefined} onCropSlot={() => undefined} />);
    const details = screen.getByTestId("reference-slot-details-1");
    expect(details).toHaveAttribute("hidden");
    fireEvent.click(screen.getByTestId("reference-slot-expand-1"));
    expect(details).not.toHaveAttribute("hidden");
  });

  it("CropDialog exposes visual drag box and aspect presets while collapsing exact pixel inputs", () => {
    render(
      <CropDialog
        item={{
          id: "ref-1",
          fileName: "sample.png",
          relativePath: "assets/library/references/sample.png",
          mediaKind: "image",
          mime: "image/png",
          sha256: SHA_A,
          dHash: "0000000000000000",
          width: 1600,
          height: 1200,
          bytes: 1000,
          origin: "external",
          sourceNote: "示例来源",
          intent: "scene_mood",
          strength: "balanced",
          crops: [],
          usages: [],
          createdAt: "2026-12-01T00:00:00.000Z",
          updatedAt: "2026-12-01T00:00:00.000Z",
          missingOnDisk: false,
          unreferenced: false,
          creatorView: { title: "示例图", originLabel: "外部导入", intentLabel: "场景", strengthLabel: "均衡", usageSummary: "未使用" },
          modelView: "ref-1",
        }}
        onClose={() => undefined}
        onCropped={() => undefined}
      />,
    );
    expect(screen.getByTestId("crop-interactive-stage")).toBeInTheDocument();
    expect(screen.getByTestId("crop-selection-box")).toBeInTheDocument();
    expect(screen.getByTestId("crop-exact-details")).not.toHaveAttribute("open");
    fireEvent.click(screen.getByTestId("crop-preset-16:9"));
    expect(screen.getByTestId("reference-crop-dialog")).toHaveTextContent("选区 1600 × 900");
  });

  it("GenerationDispatchModal intercepts switch to lower maxRefs model via ModelSwitchBlockerDialog and re-quotes without silent drops", async () => {
    let quoteCallCount = 0;
    const api = routingApiRequest([
      { method: "GET", path: "/api/settings/write-mode", respond: () => okBody({ mode: "approval" }) },
      {
        method: "GET",
        path: /^\/api\/extensions\/generation\/models/,
        respond: () =>
          okBody({
            mounted: true,
            providerId: "mock",
            modality: "image",
            message: "ok",
            items: [
              { key: "high-ref", name: "多图模型", maxRefs: 4, modes: ["i2i"], ratios: ["16:9"], resolutions: ["2K"], durations: [] },
              { key: "low-ref", name: "单图模型", maxRefs: 1, modes: ["i2i"], ratios: ["16:9"], resolutions: ["2K"], durations: [] },
            ],
          }),
      },
      {
        method: "POST",
        path: "/api/extensions/generation/quote",
        respond: () => {
          quoteCallCount += 1;
          return okBody({
            mounted: true,
            supported: true,
            quoteId: `q-${quoteCallCount}`,
            estimatedCredits: 0,
            minimumCreditCeiling: 0,
            creditUnit: "积分",
            requiresConfirmation: false,
            message: "模拟试跑",
          });
        },
      },
    ]);
    installDesktopStub({ apiRequest: api });

    render(
      <GenerationDispatchModal
        status={{
          mounted: true,
          available: true,
          providerId: "mock",
          displayName: "本地模拟",
          statusMessage: "ok",
          dreaminaInstalled: false,
          dreaminaVersion: null,
          dreaminaLoggedIn: false,
          dreaminaAccountLabel: null,
          canvas: null,
        }}
        request={{
          slotId: "step4-keyframe",
          modality: "image",
          category: "keyframe",
          targetId: "shot-001",
          purpose: "keyframe-01",
          modelKey: "high-ref",
          prompt: "雨夜巷口镜头",
          references: [
            { path: "assets/ref-1.png", sha256: SHA_A, label: "参考一" },
            { path: "assets/ref-2.png", sha256: SHA_B, label: "参考二" },
          ],
        }}
        onClose={() => undefined}
      />,
    );

    await waitFor(() =>
      expect(screen.getByTestId("gen-ext-quote-credits")).toHaveTextContent("预计消耗：0 积分（试跑不扣费）"),
    );

    const modelSelect = screen.getByTestId("gen-ext-model-select");
    fireEvent.change(modelSelect, { target: { value: "low-ref" } });

    const blocker = await screen.findByTestId("model-switch-blocker-dialog");
    expect(modelSelect).toHaveValue("high-ref");
    expect(blocker).toHaveTextContent("最多支持 1 张参考图");

    await act(async () => {
      fireEvent.click(within(blocker).getByRole("button", { name: "移除" }));
    });
    await waitFor(() => expect(screen.queryByTestId("model-switch-blocker-dialog")).toBeNull());
    expect(modelSelect).toHaveValue("low-ref");
    expect(screen.getAllByTestId("gen-ext-ref-item")).toHaveLength(1);
    await waitFor(() => expect(quoteCallCount).toBeGreaterThanOrEqual(2));
  });
});
