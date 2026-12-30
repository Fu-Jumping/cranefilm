// @vitest-environment jsdom
// 并列多镜头合集工作流 —— 桌面前端界面专项测试（零外呼探针，覆盖总览跳过、第 3/4/5/6 步新增交互）。
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setOpenSummary } from "../../src/ui/lib/session-store.js";
import { computeStepProgress } from "../../src/ui/lib/shell-status.js";
import type { Step4WorkspaceView, Step5WorkspaceView } from "../../src/ui/lib/prompt-client.js";
import type { ProjectOverview } from "../../src/ui/lib/types.js";
import type { StoryboardReviewView, StoryboardShotView } from "../../src/ui/lib/workbench-contracts.js";
import { SequencePage } from "../../src/ui/pages/sequence-page.js";
import { ImagesWorkspace } from "../../src/ui/pages/steps/images-workspace.js";
import { StoryboardWorkspace } from "../../src/ui/pages/steps/storyboard-workspace.js";
import { VideosWorkspace } from "../../src/ui/pages/steps/videos-workspace.js";
import { SUMMARY_FIXTURE, installDesktopStub, okBody, resetUiState, routingApiRequest } from "./helpers.js";
import { expectNoExternalCalls, installZeroExternalProbe, restoreZeroExternalProbe } from "./zero-external.js";

const SHA_A = "a".repeat(64);
const SHA_B = "b".repeat(64);

beforeEach(() => {
  resetUiState();
  setOpenSummary(SUMMARY_FIXTURE);
  installZeroExternalProbe();
});

afterEach(() => {
  try {
    cleanup();
    resetUiState();
    expectNoExternalCalls();
  } finally {
    restoreZeroExternalProbe();
  }
});

function makeShot(overrides: Partial<StoryboardShotView> = {}): StoryboardShotView {
  return {
    shotId: "shot-001",
    sceneId: "scene-001",
    groupId: "group-001",
    name: "尘世巨蟒",
    title: "# 镜头 001：尘世巨蟒",
    summaryRelPath: "03_分镜与镜头/场-001/镜头组-001/镜头-001/00_镜头-001.md",
    summarySha256: SHA_A,
    sceneOverviewRelPath: "03_分镜与镜头/场-001/00_场总览.md",
    sceneOverviewSha256: SHA_A,
    groupOverviewRelPath: "03_分镜与镜头/场-001/镜头组-001/00_镜头组总览.md",
    groupOverviewSha256: SHA_A,
    status: "complete",
    introduction: "环绕世界的巨蟒与前景比例尺人。",
    introductionSource: "block",
    targetDuration: "6 秒",
    duration: { seconds: 6, complete: true, missingCount: 0, limit: 30, overBy: 0, targetSeconds: 6, source: "segments" },
    segments: [
      {
        number: 1,
        relPath: "03_分镜与镜头/场-001/镜头组-001/镜头-001/分镜-01.md",
        sha256: SHA_B,
        title: "分镜-01",
        name: "第 1 段",
        fields: {
          shotSize: "大远景",
          camera: "低机位",
          action: "巨蟒从冰海升起。",
          movementType: "缓慢推镜头",
          movement: "缓慢推进",
          sound: "海浪低鸣",
          durationSeconds: 6,
        },
        durationSeconds: 6,
        videoPrompt: "镜头1：巨蟒从冰海升起。",
        keyframes: [{ id: "keyframe-01", number: 1, moment: "破海瞬间", mappedSegment: 1, prompt: "giant sea serpent", copyablePrompt: null }],
        candidateKeyframe: "keyframe-01",
        candidates: [],
        notes: [],
      },
    ],
    script: null,
    referenceTokens: [],
    referenceCategories: [
      { category: "character", label: "人物", items: [], matchedCount: 0 },
      { category: "scene", label: "场景", items: [], matchedCount: 0 },
      { category: "prop", label: "道具", items: [], matchedCount: 0 },
      { category: "style", label: "风格", items: [], matchedCount: 0 },
    ],
    settingReferences: [],
    keyframeSkipped: false,
    boundSettingPreviews: [],
    imagePromptFiles: [],
    notes: [],
    ...overrides,
  };
}

function makeReview(opts: { empty?: boolean; sharedBefore?: string; sharedAfter?: string; sharedNegatives?: string } = {}): StoryboardReviewView {
  const shot = makeShot();
  return {
    projectRoot: "E:/夹具/夹具项目",
    projectName: "夹具项目",
    mode: "content-tree",
    scenes: opts.empty
      ? []
      : [
          {
            sceneId: "scene-001",
            name: "巨兽盘点",
            overviewRelPath: "03_分镜与镜头/场-001/00_场总览.md",
            groupCount: 1,
            pendingCount: 0,
            groups: [
              {
                groupId: "group-001",
                sceneId: "scene-001",
                name: "海域巨兽",
                overviewRelPath: "03_分镜与镜头/场-001/镜头组-001/00_镜头组总览.md",
                overviewSha256: SHA_A,
                sharedPromptBefore: opts.sharedBefore ?? "",
                sharedPromptAfter: opts.sharedAfter ?? "",
                sharedNegatives: opts.sharedNegatives ?? "",
                shotCount: 1,
                pendingCount: 0,
                shots: [shot],
              },
            ],
          },
        ],
    shotCount: opts.empty ? 0 : 1,
    segmentCount: opts.empty ? 0 : 1,
    overallPending: 0,
    warnings: [],
    generatedAt: "2026-12-30T00:00:00.000Z",
  };
}

describe("并列多镜头合集工作流 —— 桌面前端界面专项测试", () => {
  it("computeStepProgress 在 overview.step1Skipped 为 true 时将 planning 标记为 skipped", () => {
    const overview: ProjectOverview = {
      projectName: "古画合集",
      logline: "",
      currentStep: "03_分镜与镜头",
      shotCount: 4,
      step1Skipped: true,
    };
    const progress = computeStepProgress(overview);
    expect(progress.planning.state).toBe("skipped");
    expect(progress.planning.tooltip).toContain("已跳过");
  });

  it("第 3 步空态批量导入图片建镜弹窗：选图并提交调用 batch-from-images 并展示导入横幅", async () => {
    let submitted: unknown = null;
    const api = routingApiRequest([
      { method: "GET", path: "/api/project/storyboard", respond: () => okBody(makeReview({ empty: true })) },
      { method: "GET", path: /^\/api\/project\/documents\?step=storyboard/u, respond: () => okBody({ documents: [] }) },
      { method: "GET", path: "/api/drafts", respond: () => okBody({ schemaVersion: 1, revision: 0, updatedAt: "", drafts: [] }) },
      {
        method: "POST",
        path: "/api/project/storyboard/batch-from-images",
        respond: (_m, _p, body) => {
          submitted = body;
          return okBody({
            dryRun: false,
            sceneDirectory: "场-001",
            groupDirectory: "镜头组-001",
            created: [
              { shotId: "shot-001", shotDirectory: "镜头-001", shotSummaryRelPath: "03_分镜与镜头/场-001/镜头组-001/镜头-001/00_镜头-001.md", storyboardRelPath: "03_分镜与镜头/场-001/镜头组-001/镜头-001/分镜-01.md" },
              { shotId: "shot-002", shotDirectory: "镜头-002", shotSummaryRelPath: "03_分镜与镜头/场-001/镜头组-001/镜头-002/00_镜头-002.md", storyboardRelPath: "03_分镜与镜头/场-001/镜头组-001/镜头-002/分镜-01.md" },
            ],
            warnings: [],
          });
        },
      },
      { method: "POST", path: "/api/project/refresh", respond: () => okBody({ ...SUMMARY_FIXTURE, shotCount: 2 }) },
    ]);
    const selectFiles = vi.fn().mockResolvedValue(["E:/素材/01_春.png", "E:/素材/02_夏.png"]);
    installDesktopStub({ apiRequest: api, selectFiles });

    render(<StoryboardWorkspace projectRoot="E:/夹具/夹具项目" />);
    const openBtn = await screen.findByTestId("storyboard-empty-batch-images");
    fireEvent.click(openBtn);
    expect(await screen.findByTestId("storyboard-batch-images-dialog")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("batch-pick-files-btn"));
    expect(await screen.findByTestId("batch-selection-summary")).toHaveTextContent("已选 2 张图片");

    fireEvent.change(screen.getByTestId("batch-duration-input"), { target: { value: "6" } });
    fireEvent.change(screen.getByTestId("batch-motion-input"), { target: { value: "缓慢推进" } });
    fireEvent.click(screen.getByTestId("batch-submit-btn"));

    await waitFor(() => expect(submitted).toBeTruthy());
    expect(submitted).toMatchObject({
      files: ["E:/素材/01_春.png", "E:/素材/02_夏.png"],
      durationSeconds: 6,
      motionText: "缓慢推进",
      approve: true,
    });
    expect(await screen.findByTestId("storyboard-banner")).toHaveTextContent("已导入 2 个镜头");
  });

  it("第 3 步组公共设定弹窗：预填已有内容，编辑并保存调用 group-shared 携带 sha256", async () => {
    let saved: unknown = null;
    const review = makeReview({
      sharedBefore: "前景固定比例尺人",
      sharedAfter: "冷灰电影感",
      sharedNegatives: "无Q版",
    });
    const api = routingApiRequest([
      { method: "GET", path: "/api/project/storyboard", respond: () => okBody(review) },
      { method: "GET", path: /^\/api\/project\/documents\?step=storyboard/u, respond: () => okBody({ documents: [] }) },
      { method: "GET", path: "/api/drafts", respond: () => okBody({ schemaVersion: 1, revision: 0, updatedAt: "", drafts: [] }) },
      {
        method: "POST",
        path: "/api/project/storyboard/group-shared",
        respond: (_m, _p, body) => {
          saved = body;
          return okBody({
            overviewRelPath: "03_分镜与镜头/场-001/镜头组-001/00_镜头组总览.md",
            overviewSha256: SHA_B,
            sharedPromptBefore: "更新后的统一前段",
            sharedPromptAfter: "冷灰电影感",
            sharedNegatives: "无Q版",
            affectedShotIds: ["shot-001"],
            view: makeReview({ sharedBefore: "更新后的统一前段", sharedAfter: "冷灰电影感", sharedNegatives: "无Q版" }),
          });
        },
      },
    ]);
    installDesktopStub({ apiRequest: api });

    render(<StoryboardWorkspace projectRoot="E:/夹具/夹具项目" />);
    expect(await screen.findByTestId("storyboard-workspace")).toBeInTheDocument();
    const gsBtn = await screen.findByRole("button", { name: "组公共设定" });
    fireEvent.click(gsBtn);

    expect(await screen.findByTestId("storyboard-group-shared-dialog")).toBeInTheDocument();
    expect(screen.getByTestId("group-shared-before-input")).toHaveValue("前景固定比例尺人");
    expect(screen.getByTestId("group-shared-after-input")).toHaveValue("冷灰电影感");
    expect(screen.getByTestId("group-shared-negatives-input")).toHaveValue("无Q版");

    fireEvent.change(screen.getByTestId("group-shared-before-input"), { target: { value: "更新后的统一前段" } });
    fireEvent.click(screen.getByTestId("group-shared-save-btn"));

    await waitFor(() => expect(saved).toBeTruthy());
    expect(saved).toMatchObject({
      sceneId: "scene-001",
      groupId: "group-001",
      expectedOverviewSha256: SHA_A,
      sharedPromptBefore: "更新后的统一前段",
      sharedPromptAfter: "冷灰电影感",
      sharedNegatives: "无Q版",
    });
    expect(await screen.findByTestId("storyboard-banner")).toHaveTextContent("已保存组公共设定");
  });

  it("第 4 步使用本地成品图（defaultImagePlatform=none 且关键帧已选用通过）时显示去第 5 步提示条", async () => {
    const step4: Step4WorkspaceView = {
      projectRoot: "E:/夹具/夹具项目",
      projectName: "古画合集",
      aspectRatio: "16:9",
      styleMode: "text",
      styleModeNotice: "文字定风",
      turnaroundKeepWhiteBg: true,
      projectDefaultAvoidTerms: [],
      defaultImageModelKey: "none",
      defaultImagePlatform: "none",
      defaultImageSettings: {},
      pricingUpdatedAt: "2026-12-30",
      workflowProfile: "standard",
      keyframeMode: "all",
      maxShotSeconds: 30,
      libraryItems: [],
      shots: [
        {
          shotId: "shot-001",
          shotNumberLabel: "01",
          sceneId: "scene-001",
          groupId: "group-001",
          displayName: "春山",
          activeKeyframeId: "keyframe-01",
          keyframeSkipped: false,
          isOverridden: false,
          recheckReasons: [],
          keyframes: [
            {
              id: "keyframe-01",
              no: "01",
              segmentNumber: 1,
              moment: "春山首帧",
              relPath: "04_关键帧生成/00_图片发片提示词总单.md#shot-001-keyframe-01",
              mediaDirRelPath: "04_关键帧生成/场-001/镜头组-001/镜头-001",
              fileExists: true,
              isCustomAdded: false,
              syncState: "auto",
              autoUpdatedFromUpstream: false,
              fileSha256: SHA_A,
              storedBaseSha256: SHA_A,
              upstreamBaseSha256: SHA_A,
              modelKey: "none",
              modeType: "text2image",
              platform: "gpt-image-2",
              params: { ratio: "16:9" },
              validCounts: [1],
              ruleNotices: [],
              modelValidation: { valid: true },
              isOverridden: false,
              recheckReasons: [],
              avoidMode: "inherit",
              avoidTerms: [],
              avoidTermsEn: [],
              projectDefaultAvoidTerms: [],
              turnaroundKeepWhiteBg: true,
              referenceOrder: [],
              unlinkedRefs: [],
              leadText: "",
              visualBody: "春山古画",
              avoidTail: "",
              assembledPrompt: "春山古画",
              upstreamText: "春山古画",
              manualText: "春山古画",
              wordCount: 4,
              warnings: [],
              candidates: [
                {
                  identityKey: "keyframe:shot-001/keyframe-01",
                  categoryLabel: "关键帧",
                  objectId: "shot-001",
                  purpose: "keyframe-01",
                  displayName: "春山",
                  version: 1,
                  candidate: 1,
                  fileName: "01_春.png",
                  relativePath: "04_关键帧生成/01_春.png",
                  fileFound: true,
                  humanState: "accepted",
                  humanStateLabel: "已审可用",
                  reviewStatusLabel: "已审可用",
                  selected: true,
                },
              ],
            },
          ],
        },
      ],
    };
    const api = routingApiRequest([
      { method: "GET", path: "/api/project/prompts/step4", respond: () => okBody(step4) },
      { method: "GET", path: "/api/project/storyboard", respond: () => okBody(makeReview()) },
      { method: "GET", path: "/api/extension/status", respond: () => okBody({ installed: false, connected: false, platforms: [] }) },
    ]);
    installDesktopStub({ apiRequest: api });

    render(<ImagesWorkspace projectRoot="E:/夹具/夹具项目" />);
    const notice = await screen.findByTestId("step4-local-reuse-notice");
    expect(notice).toBeInTheDocument();
    expect(notice).toHaveTextContent("当前镜头已使用本地成品图，可直接前往第 5 步生成视频");
    expect(screen.getByTestId("step4-local-reuse-goto-video")).toHaveTextContent("去第 5 步");
  });

  it("第 5 步当镜头包含 groupSharedInherited 时展示已继承组公共设定提示按钮", async () => {
    const step5: Step5WorkspaceView = {
      projectRoot: "E:/夹具/夹具项目",
      projectName: "巨兽盘点",
      aspectRatio: "16:9",
      styleMode: "text",
      styleModeNotice: "文字定风",
      defaultVideoModelKey: "star-video2.5",
      defaultVideoSettings: {},
      projectDefaultStyleLimit: "冷灰写实",
      projectDefaultSoundConstraints: { keepAmbient: true, noMusic: true, noSubtitle: true },
      projectDefaultIncludeSegmentDuration: false,
      pricingUpdatedAt: "2026-12-30",
      workflowProfile: "standard",
      keyframeMode: "all",
      maxShotSeconds: 30,
      libraryItems: [],
      shots: [
        {
          shotId: "shot-001",
          shotNumberLabel: "01",
          sceneId: "scene-001",
          groupId: "group-001",
          displayName: "尘世巨蟒",
          relPath: "05_视频生成/00_视频发片提示词总单.md#shot-001",
          mediaDirRelPath: "05_视频生成/场-001/镜头组-001/镜头-001",
          fileExists: true,
          keyframeSkipped: false,
          syncState: "auto",
          autoUpdatedFromUpstream: false,
          fileSha256: SHA_A,
          storedBaseSha256: SHA_A,
          upstreamBaseSha256: SHA_A,
          modelKey: "star-video2.5",
          modeType: "mixed2video",
          isFrames2Video: false,
          frames2VideoNotice: null,
          params: { ratio: "16:9", duration: 6 },
          validCounts: [1],
          ruleNotices: [],
          modelValidation: { valid: true },
          isOverridden: false,
          recheckReasons: [],
          targetDurationSeconds: 6,
          effectiveGenDurationSeconds: 6,
          durationDeltaSeconds: 0,
          proportionalDurations: [6],
          durationAllocationError: null,
          durationWarning: null,
          includeSegmentDuration: false,
          styleLimitMode: "inherit",
          styleLimit: "冷灰写实",
          projectDefaultStyleLimit: "冷灰写实",
          soundConstraints: { keepAmbient: true, noMusic: true, noSubtitle: true },
          soundConflicts: [],
          strippedImageFlags: [],
          referenceOrder: [],
          unlinkedRefs: [],
          leadBinding: "前景固定比例尺人",
          overviewTask: "巨蟒破海",
          segments: [
            {
              storyboardId: "storyboard-01",
              number: 1,
              durationSeconds: 6,
              rawText: "镜头1：巨蟒升起。",
              renderedText: "镜头1：巨蟒升起。",
            },
          ],
          tailStyle: "冷灰写实",
          assembledPrompt: "前景固定比例尺人\n巨蟒破海",
          upstreamText: "前景固定比例尺人\n巨蟒破海",
          manualText: "前景固定比例尺人\n巨蟒破海",
          wordCount: 12,
          warnings: [],
          keyframeGate: { passed: true, total: 1, accepted: 1, unreviewedKeyframeIds: [], message: "" },
          groupSharedInherited: { before: "前景固定比例尺人", after: "冷灰写实", negatives: "无Q版" },
          candidates: [],
        },
      ],
    };
    const api = routingApiRequest([
      { method: "GET", path: "/api/project/prompts/step5", respond: () => okBody(step5) },
      { method: "GET", path: "/api/project/storyboard", respond: () => okBody(makeReview({ sharedBefore: "前景固定比例尺人" })) },
      { method: "GET", path: "/api/extension/status", respond: () => okBody({ installed: false, connected: false, platforms: [] }) },
    ]);
    installDesktopStub({ apiRequest: api });

    render(<VideosWorkspace projectRoot="E:/夹具/夹具项目" />);
    const indicator = await screen.findByTestId("step5-group-shared-indicator");
    expect(indicator).toBeInTheDocument();
    expect(indicator).toHaveTextContent("已继承组公共设定");
  });

  it("第 6 步 EDL 核对清单展示「配乐/BGM」筛选标签与「全局」作用域条目", async () => {
    const api = routingApiRequest([
      { method: "GET", path: "/api/sequence", respond: () => okBody({ fileExists: true, version: 1, sequenceFingerprint: SHA_A, updatedAt: "2026-12-30T00:00:00.000Z", segments: [] }) },
      { method: "GET", path: "/api/project/config", respond: () => okBody({ roughCutEnabled: false }) },
      {
        method: "GET",
        path: "/api/delivery/edl-checklist",
        respond: () =>
          okBody({
            roughCutEnabled: false,
            edlRelPath: "06_执行计划/03_剪映后期剪辑清单.md",
            edlFileExists: true,
            updatedAt: null,
            totalCount: 1,
            checkedCount: 0,
            items: [
              {
                id: "edl-bgm-1",
                watchOrder: 1,
                shotId: "—",
                sceneId: "全局",
                category: "配乐/BGM",
                description: "全片统一史诗配乐",
                sourcePath: "06_执行计划/03_剪映后期剪辑清单.md",
                checked: false,
                checkedAt: null,
              },
            ],
          }),
      },
    ]);
    installDesktopStub({ apiRequest: api });

    render(<SequencePage />);
    const checklist = await screen.findByTestId("step6-edl-checklist");
    const bgmTab = screen.getByRole("tab", { name: "配乐/BGM" });
    expect(bgmTab).toBeInTheDocument();
    fireEvent.click(bgmTab);
    expect(checklist).toHaveTextContent("全局");
    expect(checklist).toHaveTextContent("全片统一史诗配乐");
  });
});
