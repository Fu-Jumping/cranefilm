// @vitest-environment jsdom
// S3B 回归测试：Step 6 成片制作与导出页「预演 / 精调 / 导出」三段架构、依赖诚实联动（BUG-08）、
// 统一状态灯与单一保存点、音轨「静音/独听」与 >=28px 热区、7 处空态三要素引导、MediaFailure 接线、
// ReadonlyBanner 统一接入以及剪映草稿「未验证」诚实说明。
import "@testing-library/jest-dom/vitest";

import { readFileSync } from "node:fs";
import path from "node:path";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { SequenceSegmentView, SequenceTableView } from "../../src/ui/lib/delivery-client.js";
import { setOpenSummary } from "../../src/ui/lib/session-store.js";
import { AbVideoPlayer } from "../../src/ui/pages/delivery/ab-video-player.js";
import { DeliveryExportReceipt, type ExportSummaryWithV2 } from "../../src/ui/pages/delivery/delivery-export-receipt.js";
import { SequencePage } from "../../src/ui/pages/sequence-page.js";
import { SUMMARY_FIXTURE, installDesktopStub, okBody, resetUiState, routingApiRequest } from "./helpers.js";
import { expectNoExternalCalls, installZeroExternalProbe, restoreZeroExternalProbe } from "./zero-external.js";

const DESKTOP_ROOT = path.resolve(import.meta.dirname, "..", "..");

function makeSeg(overrides: Partial<SequenceSegmentView> = {}): SequenceSegmentView {
  return {
    order: 1,
    usageId: "usage-001",
    shotId: "shot-001",
    shotKey: "场-001/镜头组-001/镜头-001",
    sceneId: "scene-001",
    groupId: "group-001",
    shotExists: true,
    storyboardIds: ["storyboard-01"],
    storyboardNames: ["分镜-01"],
    clipType: "video",
    draftRelativePath: null,
    trimStartSeconds: 0,
    trimEndSeconds: 6,
    availableDurationSnapshot: 6,
    audioEnabled: true,
    audioVolume: 1,
    fitModeOverride: null,
    note: null,
    stillImage: { status: "missing", fileName: null, absolutePath: null, selectionStatus: "missing" },
    selection: {
      status: "accepted",
      identity: { category: "video", objectId: "镜头-001", purpose: "视频" },
      fileName: "shot-001_v001.mp4",
      version: 1,
      candidate: 1,
      reviewStatus: "accepted",
      fileExists: true,
      durationSeconds: 6,
      absolutePath: `${SUMMARY_FIXTURE.projectRoot}/outputs/video/shot-001/shot-001_v001.mp4`,
      effectiveSeconds: 6,
    },
    recalculation: null,
    recalculationBlocked: false,
    ...overrides,
  };
}

function makeSeq(usages: SequenceSegmentView[] = [makeSeg()]): SequenceTableView {
  return {
    fileExists: usages.length > 0,
    schemaVersion: 2,
    version: 1,
    fps: 24,
    aspectRatio: "16:9",
    sequenceFingerprint: usages.length > 0 ? "a".repeat(64) : null,
    updatedAt: "2026-12-26T00:00:00.000Z",
    segments: usages,
    usages,
    subtitles: [],
    obsoleteSubtitles: [],
    audioTracksExtension: { tracks: [] },
    audioTracks: [],
    recalculationAlerts: [],
  };
}

function makeAbout(ffmpeg: { available: boolean; fontsAvailable: boolean; message?: string }) {
  return {
    appName: "CraneFilm",
    version: "0.1.0",
    ffmpegNotice: "This software uses libraries from the FFmpeg project under the LGPLv2.1.",
    ffmpegNoticeZh: "本软件使用基于 LGPLv2.1 许可的 FFmpeg 组件。",
    isolationLayers: [],
    ffmpeg: {
      mode: ffmpeg.available ? "bundled-lgpl" : "missing",
      available: ffmpeg.available,
      source: ffmpeg.available ? "bundled" : null,
      configuredPath: null,
      activeLabel: ffmpeg.available ? "bundled" : null,
      fontsAvailable: ffmpeg.fontsAvailable,
      message: ffmpeg.message ?? "",
    },
    licenses: [],
  };
}

function setupRoutes(options: {
  roughCutEnabled?: boolean;
  usages?: SequenceSegmentView[];
  writeMode?: "readonly" | "approval" | "direct";
  ffmpeg?: { available: boolean; fontsAvailable: boolean };
  warnings?: Array<{ id: string; level: "warning"; code: string; message: string }>;
  blockers?: Array<{ id: string; level: "blocker"; code: string; message: string }>;
  edlItems?: unknown[];
} = {}) {
  const usages = options.usages ?? [makeSeg()];
  const roughCut = options.roughCutEnabled ?? true;
  return routingApiRequest([
    { method: "GET", path: "/api/settings/write-mode", respond: () => okBody({ mode: options.writeMode ?? "approval", source: "settings", envVar: "AVW_DESKTOP_WRITE_MODE" }) },
    { method: "GET", path: "/api/settings/about", respond: () => okBody(makeAbout(options.ffmpeg ?? { available: true, fontsAvailable: true })) },
    { method: "GET", path: "/api/project/config", respond: () => okBody({ roughCutEnabled: roughCut, aspectRatio: "16:9", fps: 24 }) },
    {
      method: "GET",
      path: "/api/delivery/edl-checklist",
      respond: () =>
        okBody({
          roughCutEnabled: roughCut,
          edlRelPath: "06_执行计划/03_剪映后期剪辑清单.md",
          edlFileExists: false,
          updatedAt: null,
          totalCount: (options.edlItems ?? []).length,
          checkedCount: 0,
          items: options.edlItems ?? [],
        }),
    },
    { method: "GET", path: "/api/sequence", respond: () => okBody(makeSeq(usages)) },
    { method: "GET", path: "/api/sequence/audio/assets", respond: () => okBody({ assets: [] }) },
    { method: "GET", path: "/api/project/recheck", respond: () => okBody({ derivedAt: "2026-12-26T00:00:00.000Z", shots: [] }) },
    { method: "GET", path: /^\/api\/project\/references/, respond: () => okBody({ items: [] }) },
    {
      method: "POST",
      path: "/api/export/preflight",
      respond: () =>
        okBody({
          canProceed: (options.blockers ?? []).length === 0,
          sequenceFingerprint: usages.length > 0 ? "a".repeat(64) : null,
          totalUsages: usages.length,
          missingCount: 0,
          unreviewedCount: 0,
          needsRecheckCount: 0,
          placeholderStillCount: 0,
          intentionalStillCount: 0,
          needsMissingStrategyChoice: false,
          blockers: options.blockers ?? [],
          warnings: options.warnings ?? [],
          audioWarnings: [],
          summary: { readyVideoCount: usages.length, stillCount: 0, totalDurationSeconds: 6 * usages.length, aspectRatio: "16:9", fps: 24 },
        }),
    },
  ]);
}

beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
});

beforeEach(() => {
  resetUiState();
  setOpenSummary(SUMMARY_FIXTURE);
  installZeroExternalProbe();
});

afterEach(() => {
  try {
    cleanup();
    resetUiState();
    window.location.hash = "";
    expectNoExternalCalls();
  } finally {
    restoreZeroExternalProbe();
  }
});

describe("S3B Step 6 · 三段架构（预演 / 精调 / 导出）与状态灯", () => {
  it("支持预演 / 精调 / 导出切换且不重置播放进度、选中片段与未保存改动，顶栏常驻状态灯可直跳导出", async () => {
    const seg2 = makeSeg({ usageId: "usage-002", order: 2, shotId: "shot-002", trimEndSeconds: 4 });
    installDesktopStub({
      apiRequest: setupRoutes({
        roughCutEnabled: true,
        usages: [makeSeg(), seg2],
        warnings: [
          { id: "w-1", level: "warning", code: "w-1", message: "提醒 1" },
          { id: "w-2", level: "warning", code: "w-2", message: "提醒 2" },
        ],
      }),
    });

    render(<SequencePage initialRoughCutEnabled />);
    await waitFor(() => expect(screen.getByTestId("step6-stage-tabs")).toBeInTheDocument());

    // 顶栏移除假「导出」钮，仅留唯一保存状态点与常驻导出检查状态灯
    const header = screen.getByTestId("sequence-header");
    expect(within(header).queryByRole("button", { name: "导出" })).not.toBeInTheDocument();
    expect(screen.getAllByTestId("sequence-save-status")).toHaveLength(1);
    await waitFor(() => expect(screen.getByTestId("step6-export-status-light")).toHaveTextContent("2 项待处理"));

    // 在精调态选择第 2 段、修改备注制造未保存改动、推进播放游标至 2.5s
    const rows = screen.getAllByTestId("sequence-row");
    fireEvent.click(rows[1]!);
    fireEvent.change(screen.getByTestId("segment-note"), { target: { value: "保留这段" } });
    fireEvent.change(screen.getByTestId("player-scrub"), { target: { value: "2.5" } });
    expect(screen.getByTestId("sequence-save-status")).toHaveTextContent("未保存");

    // 切换到「预演」：隐藏左右栏与时间线，保留播放器进度、选中片段与未保存状态
    fireEvent.click(screen.getByTestId("step6-stage-preview"));
    expect(screen.getByTestId("step6-rough-cut-timeline")).toHaveAttribute("data-stage", "preview");
    expect(document.querySelector(".prod-bin")).toHaveClass("is-stage-hidden");
    expect(document.querySelector(".prod-inspector")).toHaveClass("is-stage-hidden");
    expect(document.querySelector(".prod-timeline-dock")).toHaveClass("is-stage-hidden");
    expect(screen.getByTestId("step6-preview-strip")).toBeInTheDocument();
    expect(screen.getByTestId("player-timecode")).toHaveTextContent("00:02:12");
    expect(screen.getByTestId("sequence-save-status")).toHaveTextContent("未保存");

    // 点击顶栏状态灯直接切到「导出」段
    fireEvent.click(screen.getByTestId("step6-export-status-light"));
    expect(screen.getByTestId("step6-export-stage")).toBeInTheDocument();
    expect(screen.getByTestId("export-preflight-btn")).toHaveTextContent("导出前检查");
    expect(screen.getAllByTestId("export-trigger")).toHaveLength(1);

    // 切回「精调」：播放进度、选中片段与未保存备注全部保留
    fireEvent.click(screen.getByTestId("step6-stage-edit"));
    expect(screen.getByTestId("player-timecode")).toHaveTextContent("00:02:12");
    expect(screen.getByTestId("segment-note")).toHaveValue("保留这段");
    expect(screen.getByTestId("sequence-save-status")).toHaveTextContent("未保存");

    // 键盘方向键切换三段
    const tabs = screen.getByTestId("step6-stage-tabs");
    fireEvent.keyDown(tabs, { key: "ArrowRight" });
    expect(screen.getByTestId("step6-export-stage")).toBeInTheDocument();
    fireEvent.keyDown(tabs, { key: "Home" });
    expect(screen.getByTestId("step6-rough-cut-timeline")).toHaveAttribute("data-stage", "preview");
  });

  it("兼容旧深链接 ?view=preview 与 ?view=delivery，且支持关闭内置粗剪模式下的预演/精调/导出三段", async () => {
    installDesktopStub({ apiRequest: setupRoutes({ roughCutEnabled: false, edlItems: [] }) });

    const previewMount = render(<SequencePage params={{ view: "preview" }} />);
    await waitFor(() => expect(screen.getByTestId("step6-preview-stage")).toBeInTheDocument());
    expect(screen.getByTestId("step6-preview-strip")).toBeInTheDocument();
    previewMount.unmount();

    const exportMount = render(<SequencePage params={{ view: "delivery" }} />);
    await waitFor(() => expect(screen.getByTestId("step6-export-stage")).toBeInTheDocument());
    exportMount.unmount();

    // 默认 EDL 模式进入「精调」，空清单展示三要素引导
    render(<SequencePage />);
    await waitFor(() => expect(screen.getByTestId("step6-edl-empty")).toBeInTheDocument());
    expect(screen.getByTestId("step6-edl-empty")).toHaveTextContent("没有清单不会影响现有视频与导出");
    expect(screen.getByTestId("edl-empty-enable-roughcut")).toBeInTheDocument();
  });
});

describe("S3B Step 6 · BUG-08 依赖诚实联动、剪映未验证说明与高级转码折叠", () => {
  it("缺失 FFmpeg 或中文字体时初次默认不强勾烧录字幕并显示琥珀警告；用户仍可显式勾选且警告保留", async () => {
    installDesktopStub({
      apiRequest: setupRoutes({ roughCutEnabled: true, ffmpeg: { available: false, fontsAvailable: false } }),
    });
    render(<SequencePage initialRoughCutEnabled params={{ view: "delivery" }} />);

    await waitFor(() => expect(screen.getByTestId("ffmpeg-subtitle-warning")).toBeInTheDocument());
    const burnToggle = screen.getByTestId("ffmpeg-burn-subtitles") as HTMLInputElement;
    expect(burnToggle.checked).toBe(false);
    expect(screen.getByTestId("ffmpeg-subtitle-warning")).toHaveTextContent("本机未检测到中文字体或视频组件");

    // 高级转码设置默认折叠且包含自定义路径输入框
    const advDetails = screen.getByTestId("ffmpeg-advanced-details") as HTMLDetailsElement;
    expect(advDetails.open).toBe(false);
    expect(within(advDetails).getByTestId("ffmpeg-path-input")).toBeInTheDocument();

    // 用户仍可显式勾选，且琥珀警告保持可见
    fireEvent.click(burnToggle);
    expect(burnToggle.checked).toBe(true);
    expect(screen.getByTestId("ffmpeg-subtitle-warning")).toBeInTheDocument();
  });

  it("FFmpeg 与中文字体均可用时默认勾选烧录字幕且不显示缺失警告", async () => {
    installDesktopStub({
      apiRequest: setupRoutes({ roughCutEnabled: true, ffmpeg: { available: true, fontsAvailable: true } }),
    });
    render(<SequencePage initialRoughCutEnabled params={{ view: "delivery" }} />);

    await waitFor(() => expect(screen.getByTestId("ffmpeg-burn-subtitles")).toBeChecked());
    expect(screen.queryByTestId("ffmpeg-subtitle-warning")).not.toBeInTheDocument();
  });

  it("剪映草稿回执保留「未验证」徽章并补充大白话说明，技术明细默认折叠", () => {
    const receipt: ExportSummaryWithV2 = {
      exportedAt: "2026-12-26T08:00:00.000Z",
      sequenceFingerprint: "c".repeat(64),
      exportDir: "E:/fixture/export",
      exportRelPath: "export",
      manifestPath: "E:/fixture/export/00.md",
      instructionsPath: "E:/fixture/export/01.md",
      otioPath: "E:/fixture/export/timeline.otio",
      fcp7XmlPath: "E:/fixture/export/timeline.xml",
      segments: { total: 1, copied: 1, missing: 0, unreviewed: 0 },
      totalDurationSeconds: 6,
      jianying: {
        generated: true,
        draftDir: "E:/fixture/jy",
        draftName: "test-draft",
        draftId: "d1",
        timelineId: "t1",
      },
    };
    render(
      <DeliveryExportReceipt
        onHandleRecheck={vi.fn()}
        onLocateMissing={vi.fn()}
        onRetryExport={vi.fn()}
        onReviewUnreviewed={vi.fn()}
        onViewMaterials={vi.fn()}
        receipt={receipt}
        recheckCount={0}
        taskId="task-1"
      />,
    );
    expect(screen.getByTestId("export-jianying-unverified")).toHaveTextContent("未验证");
    expect(screen.getByTestId("export-jianying-unverified-note")).toHaveTextContent("尚未在剪映软件内实测打开，请打开后核对");
    const techDetails = screen.getByTestId("export-receipt-tech-details") as HTMLDetailsElement;
    expect(techDetails.open).toBe(false);
    expect(techDetails).toHaveTextContent("导出技术明细");
    expect(techDetails).toHaveTextContent("通用剪辑工程（OTIO）");
    expect(techDetails).toHaveTextContent("通用剪辑工程（FCP7 XML）");
  });
});

describe("S3B Step 6 · 可读性、热区、空态、MediaFailure 与 ReadonlyBanner", () => {
  it("粗剪空态齐备三要素引导（时间线/侧栏/检查器/播放器），音轨头显示静音与独听", async () => {
    installDesktopStub({ apiRequest: setupRoutes({ roughCutEnabled: true, usages: [] }) });
    render(<SequencePage initialRoughCutEnabled />);

    await waitFor(() => expect(screen.getByTestId("sequence-empty")).toBeInTheDocument());
    expect(screen.getByTestId("draft-videos-empty")).toHaveTextContent("原项目镜头不受影响");
    expect(screen.getByTestId("audio-library-empty")).toHaveTextContent("原音频文件保留不动");
    expect(screen.getByTestId("inspector-empty-guide")).toHaveTextContent("未选中时不会改动任何数据");
    expect(screen.getByTestId("player-empty-stage")).toHaveTextContent("原始剧本与素材不会被改动");
    expect(screen.getByTestId("sequence-populate-all-shots")).toBeInTheDocument();

    // 音轨头不再用单字母 M / S，改为直白「静音 / 独听」
    expect(screen.getByTestId("audio-lane-mute-dubbing")).toHaveTextContent("静音");
    expect(screen.getByTestId("audio-lane-solo-dubbing")).toHaveTextContent("独听");
    expect(screen.getByTestId("audio-lane-mute-bgm")).not.toHaveTextContent(/^M$/u);
    expect(screen.getByTestId("audio-lane-solo-bgm")).not.toHaveTextContent(/^S$/u);

    // 点「填入全部镜头」一键加入镜头
    fireEvent.click(screen.getByTestId("sequence-populate-all-shots"));
    expect(screen.getAllByTestId("sequence-row").length).toBeGreaterThanOrEqual(1);
  });

  it("AbVideoPlayer 播放失败正式挂载 MediaFailure 恢复卡（含重试读取、定位镜头与折叠媒体明细）", () => {
    render(<AbVideoPlayer projectRoot={SUMMARY_FIXTURE.projectRoot} segments={[makeSeg()]} subtitles={[]} />);
    const videoA = screen.getByTestId("ab-video-a");
    fireEvent.error(videoA);

    const errWrap = screen.getByTestId("player-media-error");
    const failureCard = within(errWrap).getByTestId("media-failure");
    expect(failureCard).toHaveAttribute("data-kind", "playback-failed");
    expect(within(failureCard).getByRole("button", { name: "重试读取" })).toBeInTheDocument();
    expect(within(failureCard).getByRole("button", { name: "定位镜头" })).toBeInTheDocument();
    const detail = within(failureCard).getByTestId("media-failure-detail") as HTMLDetailsElement;
    expect(detail.open).toBe(false);
  });

  it("只读模式接入统一 ReadonlyBanner（canExport=false），顶栏状态灯如实显示只读不可导出", async () => {
    installDesktopStub({ apiRequest: setupRoutes({ roughCutEnabled: true, writeMode: "readonly" }) });
    render(<SequencePage initialRoughCutEnabled />);

    await waitFor(() => expect(screen.getByTestId("sequence-readonly-banner")).toBeInTheDocument());
    expect(screen.getByTestId("sequence-readonly-banner")).toHaveClass("readonly-banner");
    expect(screen.getByTestId("sequence-readonly-banner")).toHaveAttribute("data-can-export", "false");
    expect(screen.getByTestId("step6-export-status-light")).toHaveTextContent("只读不可导出");
  });

  it("CSS 契约：音轨删除按钮 >= 28px、音频检查器为 2 列宽松布局、右栏宽度 > 316px", () => {
    const css = readFileSync(path.join(DESKTOP_ROOT, "src/ui/design/v5/views-delivery.css"), "utf8");
    expect(css).toMatch(/\.prod-audio-clip-delete\s*\{[^}]*inline-size:\s*28px;[^}]*block-size:\s*28px;/s);
    expect(css).toMatch(/\.prod-audio-timing-grid\s*\{[^}]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\);/s);
    expect(css).toMatch(/\.prod-inspector\s*\{[^}]*inline-size:\s*348px;/s);
  });
});
