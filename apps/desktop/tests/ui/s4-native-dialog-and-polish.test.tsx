// @vitest-environment jsdom
// Stage S4 regression suite:
// 1. Native <dialog> migration (FocusTrapDialog modal/non-modal, showModal/close lifecycle, closedby,
//    cancel prevention for async/unsaved guards, IME Escape guard, returnFocusRef, backdrop click bounds).
// 2. Removal of #avw-modal-root / modal-portal.tsx and restoration of .app-surface container query.
// 3. SplitPane Pointer Events + setPointerCapture + mismatched pointerId + pointercancel / lostpointercapture.
// 4. Carryover visual polish fixes:
//    (a) Project config left tab width >= 11.5rem + nowrap
//    (b) New project modal tightened sizing
//    (c) Overview compact viewport (960x700) collapses diagnostics to 1-line summary bar with toggle
//    (d) Stepbar hides idle tooltips (display: none) and separates active vs current styling
//    (e) Step 7 Publish 16:9 landscape preview renders meta card directly below frame
import "@testing-library/jest-dom/vitest";

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { createRef, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createEmptyPublishBundle, evaluatePlatformMetrics } from "../../src/service/publish/types.js";
import { scanPublishBundleLeaks } from "../../src/service/publish/leak-scan.js";
import { FocusTrapDialog } from "../../src/ui/components/focus-trap-dialog.js";
import { SplitPane } from "../../src/ui/components/ui/split-pane.js";
import { resetLocaleForTests, setLocaleMode } from "../../src/ui/lib/i18n.js";
import { setOpenSummary } from "../../src/ui/lib/session-store.js";
import { OverviewPage } from "../../src/ui/pages/overview-page.js";
import { AbVideoPlayer } from "../../src/ui/pages/delivery/ab-video-player.js";
import { PublishWorkspace } from "../../src/ui/pages/steps/publish-workspace.js";
import { installDesktopStub, okBody, resetUiState, routingApiRequest, SUMMARY_FIXTURE } from "./helpers.js";
import { expectNoExternalCalls, installZeroExternalProbe, restoreZeroExternalProbe } from "./zero-external.js";

const DESKTOP_ROOT = path.resolve(import.meta.dirname, "..", "..");

function makePublishPayload(bundle = createEmptyPublishBundle()) {
  return {
    bundle,
    leaks: scanPublishBundleLeaks(bundle),
    metrics: {
      douyin: evaluatePlatformMetrics("douyin", bundle.platforms.douyin),
      kuaishou: evaluatePlatformMetrics("kuaishou", bundle.platforms.kuaishou),
      channels: evaluatePlatformMetrics("channels", bundle.platforms.channels),
      xiaohongshu: evaluatePlatformMetrics("xiaohongshu", bundle.platforms.xiaohongshu),
      bilibili: evaluatePlatformMetrics("bilibili", bundle.platforms.bilibili),
      youtube: evaluatePlatformMetrics("youtube", bundle.platforms.youtube),
    },
  };
}

function makeOverviewWithDiagnostics() {
  return {
    projectName: SUMMARY_FIXTURE.projectName,
    logline: "测试一句话梗概。",
    sceneCount: 1,
    shotCount: 1,
    totalDurationSec: 5,
    keyframes: { ready: 1, total: 1 },
    videos: { ready: 0, total: 1 },
    workflowProfile: "agile",
    keyframeMode: "on_demand",
    maxShotSeconds: 15,
    steps: [],
    nextAction: { label: "分镜", route: "storyboard", params: {} },
    todos: [],
    scenes: [
      {
        sceneId: "scene-001",
        number: 1,
        title: "巷口",
        readyPct: 50,
        readyUnits: 1,
        shots: [
          {
            shotId: "shot-001",
            number: 1,
            shotNumberLabel: "01",
            name: "雨夜推门",
            durationSec: 5,
            kf: "ok",
            vid: "todo",
          },
        ],
      },
    ],
    promptLintSummary: {
      errorCount: 1,
      warningCount: 1,
      items: [
        { code: "L1", severity: "error", message: "缺少主体说明", route: "images", targetLabel: "镜头 01" },
        { code: "L2", severity: "warning", message: "建议补充光线", route: "videos", targetLabel: "镜头 01" },
      ],
    },
    freshnessSummary: {
      staleCount: 1,
      items: [
        { reason: "上游分镜已更新", route: "storyboard", targetLabel: "镜头 01", shotId: "shot-001" },
      ],
    },
  };
}

beforeEach(() => {
  installZeroExternalProbe();
  resetUiState();
  resetLocaleForTests();
  setOpenSummary(SUMMARY_FIXTURE);
});

afterEach(() => {
  try {
    vi.restoreAllMocks();
    cleanup();
    resetUiState();
    resetLocaleForTests();
    Object.defineProperty(window, "innerWidth", { value: 1024, configurable: true, writable: true });
    Object.defineProperty(window, "innerHeight", { value: 768, configurable: true, writable: true });
    expectNoExternalCalls();
  } finally {
    restoreZeroExternalProbe();
  }
});

describe("S4: Native <dialog> migration (FocusTrapDialog)", () => {
  it("opens via showModal(), closes via close(), sets closedby/role/aria-modal, and restores focus to returnFocusRef", () => {
    const showModalSpy = vi.spyOn(HTMLDialogElement.prototype, "showModal");
    const closeSpy = vi.spyOn(HTMLDialogElement.prototype, "close");

    function Harness() {
      const [open, setOpen] = useState(false);
      const triggerRef = useRefLike();
      return (
        <div>
          <button ref={triggerRef} type="button" data-testid="opener" onClick={() => setOpen(true)}>
            打开弹层
          </button>
          {open && (
            <FocusTrapDialog
              label="测试原生弹层"
              onClose={() => setOpen(false)}
              returnFocusRef={triggerRef}
              testId="native-modal"
            >
              <button type="button" data-testid="inside-action">
                确定
              </button>
            </FocusTrapDialog>
          )}
        </div>
      );
    }

    function useRefLike() {
      return createRef<HTMLButtonElement>();
    }

    render(<Harness />);
    const opener = screen.getByTestId("opener");
    opener.focus();
    fireEvent.click(opener);

    const dialog = screen.getByTestId("native-modal");
    expect(dialog.tagName).toBe("DIALOG");
    expect(dialog).toHaveAttribute("role", "dialog");
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(dialog).toHaveAttribute("closedby", "closerequest");
    expect(dialog).toHaveAttribute("open");
    expect(showModalSpy).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("inside-action")).toHaveFocus();

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByTestId("native-modal")).not.toBeInTheDocument();
    expect(closeSpy).toHaveBeenCalledTimes(1);
    expect(opener).toHaveFocus();
  });

  it("ignores IME composing Escape and always prevents native cancel event so caller guards hold", () => {
    let blocked = true;
    const onClose = vi.fn(() => {
      if (blocked) return;
    });

    render(
      <FocusTrapDialog label="受守卫保护的弹层" onClose={onClose} testId="guarded-dialog">
        <button type="button">关闭</button>
      </FocusTrapDialog>,
    );
    const dialog = screen.getByTestId("guarded-dialog") as HTMLDialogElement;

    // IME Escape should not invoke onClose
    fireEvent.keyDown(document, { key: "Escape", isComposing: true });
    expect(onClose).not.toHaveBeenCalled();

    // Native cancel event must be prevented so React/async guards keep dialog open
    const cancelEvent = new Event("cancel", { cancelable: true });
    dialog.dispatchEvent(cancelEvent);
    expect(cancelEvent.defaultPrevented).toBe(true);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(dialog).toHaveAttribute("open");

    blocked = false;
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("closes only on primary-button mousedown outside bounding box and ignores inside clicks", () => {
    const onClose = vi.fn();
    render(
      <FocusTrapDialog label="背景点击测试" onClose={onClose} testId="backdrop-dialog">
        <button type="button">内容</button>
      </FocusTrapDialog>,
    );
    const dialog = screen.getByTestId("backdrop-dialog");
    vi.spyOn(dialog, "getBoundingClientRect").mockReturnValue({
      left: 100,
      top: 100,
      right: 500,
      bottom: 400,
      width: 400,
      height: 300,
      x: 100,
      y: 100,
      toJSON: () => ({}),
    });

    // Inside bounding box -> no close
    fireEvent.mouseDown(dialog, { button: 0, clientX: 250, clientY: 200 });
    expect(onClose).not.toHaveBeenCalled();

    // Right button outside -> no close
    fireEvent.mouseDown(dialog, { button: 2, clientX: 40, clientY: 40 });
    expect(onClose).not.toHaveBeenCalled();

    // Primary button outside bounding box -> close
    fireEvent.mouseDown(dialog, { button: 0, clientX: 40, clientY: 40 });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("renders non-modal <div> when modal={false} or className includes standalone token 'contents'", () => {
    const { rerender } = render(
      <FocusTrapDialog label="内联确认" onClose={vi.fn()} modal={false} className="border p-3" testId="inline-dialog">
        <button type="button">确认</button>
      </FocusTrapDialog>,
    );
    expect(screen.getByTestId("inline-dialog").tagName).toBe("DIV");
    expect(screen.getByTestId("inline-dialog")).toHaveAttribute("role", "dialog");

    rerender(
      <FocusTrapDialog label="窄屏抽屉" onClose={vi.fn()} className="contents" testId="contents-dialog">
        <button type="button">关闭</button>
      </FocusTrapDialog>,
    );
    expect(screen.getByTestId("contents-dialog").tagName).toBe("DIV");
    expect(screen.getByTestId("contents-dialog")).toHaveAttribute("aria-modal", "true");
  });
});

describe("S4: Container query restoration & ModalPortal removal", () => {
  it("restores .app-surface container query and removes #avw-modal-root & modal-portal.tsx", () => {
    const shellCss = readFileSync(path.join(DESKTOP_ROOT, "src/ui/design/shell.css"), "utf8");
    const appTsx = readFileSync(path.join(DESKTOP_ROOT, "src/ui/app.tsx"), "utf8");
    const surfaceBlock = shellCss.match(/(?:^|\n)\.app-surface\s*\{[^}]*\}/u)?.[0] ?? "";
    expect(surfaceBlock).toMatch(/container-name:\s*surface;/u);
    expect(surfaceBlock).toMatch(/container-type:\s*inline-size;/u);
    expect(shellCss).toMatch(/:where\(dialog\.avw-native-dialog\)/u);
    expect(shellCss).toMatch(/:has\(>\s*dialog\.avw-native-dialog:modal\)/u);
    expect(appTsx).not.toContain("avw-modal-root");
    expect(existsSync(path.join(DESKTOP_ROOT, "src/ui/components/modal-portal.tsx"))).toBe(false);
  });
});

describe("S4: SplitPane Pointer Events + setPointerCapture", () => {
  it("tracks matching pointerId, calls setPointerCapture/releasePointerCapture, ignores mismatched pointerId, and stops on pointercancel / lostpointercapture", () => {
    render(
      <SplitPane collapsed={false} left={<div>左</div>} right={<div>右</div>} initialRightWidth={440} />,
    );
    const divider = screen.getByTestId("split-pane-divider");
    expect(divider).toHaveClass("touch-none");

    let capturedId: number | null = null;
    const setPointerCapture = vi.fn((id: number) => {
      capturedId = id;
    });
    const hasPointerCapture = vi.fn((id: number) => capturedId === id);
    const releasePointerCapture = vi.fn((id: number) => {
      if (capturedId === id) capturedId = null;
    });
    Object.defineProperty(divider, "setPointerCapture", { value: setPointerCapture, configurable: true });
    Object.defineProperty(divider, "hasPointerCapture", { value: hasPointerCapture, configurable: true });
    Object.defineProperty(divider, "releasePointerCapture", { value: releasePointerCapture, configurable: true });

    fireEvent.pointerDown(divider, { button: 0, clientX: 600, pointerId: 7 });
    expect(setPointerCapture).toHaveBeenCalledWith(7);

    // Mismatched pointerId ignored
    fireEvent.pointerMove(window, { clientX: 500, pointerId: 99 });
    expect(divider).toHaveAttribute("aria-valuenow", "440");

    // Matching pointerId updates width
    fireEvent.pointerMove(window, { clientX: 560, pointerId: 7 });
    expect(divider).toHaveAttribute("aria-valuenow", "480");

    // pointercancel cleans up and releases capture
    fireEvent.pointerCancel(window, { pointerId: 7 });
    expect(releasePointerCapture).toHaveBeenCalledWith(7);
    fireEvent.pointerMove(window, { clientX: 500, pointerId: 7 });
    expect(divider).toHaveAttribute("aria-valuenow", "480");

    // lostpointercapture cleans up too
    fireEvent.pointerDown(divider, { button: 0, clientX: 600, pointerId: 8 });
    fireEvent.pointerMove(window, { clientX: 620, pointerId: 8 });
    expect(divider).toHaveAttribute("aria-valuenow", "460");
    fireEvent(divider, new window.PointerEvent("lostpointercapture", { pointerId: 8, bubbles: true }));
    fireEvent.pointerMove(window, { clientX: 500, pointerId: 8 });
    expect(divider).toHaveAttribute("aria-valuenow", "460");

    // Keyboard arrows still work
    fireEvent.keyDown(divider, { key: "ArrowLeft" });
    expect(divider).toHaveAttribute("aria-valuenow", "484");
  });
});

describe("S4: Carryover visual polish fixes", () => {
  it("widens project config nav column, tightens start modal, hides idle stepbar tooltips, and distinguishes active vs current stepbar label", () => {
    const settingsCss = readFileSync(path.join(DESKTOP_ROOT, "src/ui/design/v5/views-settings.css"), "utf8");
    const sharedCss = readFileSync(path.join(DESKTOP_ROOT, "src/ui/design/v5/views-shared.css"), "utf8");
    const shellCss = readFileSync(path.join(DESKTOP_ROOT, "src/ui/design/shell.css"), "utf8");

    // (a) Project config left tab width >= 11.5rem & white-space: nowrap
    expect(settingsCss).toMatch(/\.settings-body\s*\{[^}]*grid-template-columns:\s*11\.75rem\s+minmax\(0,\s*1fr\);/su);
    expect(settingsCss).toMatch(/\.settings-nav__item\s*\{[^}]*white-space:\s*nowrap;/su);

    // (b) New project modal tightened for 1280x800
    expect(sharedCss).toMatch(/\.start-modal\s*\{[^}]*width:\s*min\(32rem,\s*100%\);[^}]*max-height:\s*calc\(100dvh\s*-\s*48px\);/su);
    expect(sharedCss).toMatch(/\.start-modal__body\s*\{[^}]*gap:\s*14px;[^}]*padding:\s*0\.95rem\s+1\.2rem;/su);
    expect(sharedCss).toMatch(/\.start-mode-option\s*\{[^}]*height:\s*32px;/su);
    expect(sharedCss).toMatch(/\.start-modal\s+\.start-input\s*\{\s*height:\s*34px;\s*\}/su);

    // (d) Stepbar/sidebar idle tooltips hidden with display: none and active != current
    expect(shellCss).toMatch(/\.app-sidebar__link\[data-tip\]::after\s*\{[^}]*display:\s*none;/su);
    expect(shellCss).toMatch(/\.app-stepbar__link\[data-tip\]::before\s*\{[^}]*display:\s*none;/su);
    expect(shellCss).toMatch(/\.app-stepbar__link\[data-progress="active"\]\s+\.app-stepbar__label\s*\{[^}]*color:\s*var\(--wb-ink-2\);[^}]*font-weight:\s*500;/su);
    expect(shellCss).toMatch(/\.app-stepbar__link\[data-progress="current"\]\s+\.app-stepbar__label,\s*\.app-stepbar__link\[aria-current="page"\]\s+\.app-stepbar__label\s*\{[^}]*color:\s*var\(--wb-accent\);[^}]*font-weight:\s*700;/su);
  });

  it("folds Overview diagnostics into a 1-line compact summary on 960x700 viewport with working toggle and en i18n", async () => {
    const user = userEvent.setup();
    Object.defineProperty(window, "innerWidth", { value: 960, configurable: true, writable: true });
    Object.defineProperty(window, "innerHeight", { value: 700, configurable: true, writable: true });

    installDesktopStub({
      apiRequest: routingApiRequest([
        { method: "GET", path: "/api/project/overview-dashboard", respond: () => okBody(makeOverviewWithDiagnostics()) },
        { method: "POST", path: "/api/project/auto-health-check", respond: () => okBody(null) },
        { method: "GET", path: "/api/settings/write-mode", respond: () => okBody({ mode: "approval" }) },
      ]),
    });

    render(<OverviewPage />);
    expect(await screen.findByTestId("overview-diagnostics-panel")).toHaveClass("diag-band--compact");
    const toggle = screen.getByTestId("overview-diagnostics-compact-toggle");
    expect(toggle).toHaveTextContent("查看明细（3）");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByTestId("overview-diagnostics-list")).not.toBeInTheDocument();

    await user.click(toggle);
    expect(toggle).toHaveTextContent("收起明细");
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByTestId("overview-diagnostics-list")).toBeInTheDocument();

    await user.click(toggle);
    expect(screen.queryByTestId("overview-diagnostics-list")).not.toBeInTheDocument();

    // Verify dynamic pattern translation works under English locale
    setLocaleMode("en");
    const { translateUiText } = await import("../../src/shared/i18n/engine.js");
    expect(translateUiText("查看明细（3）", "en")).toBe("View details (3)");
    expect(translateUiText("收起明细", "en")).toBe("Collapse details");
  });

  it("renders Publish 16:9 landscape meta card directly below the cover frame instead of inside it", async () => {
    const user = userEvent.setup();
    const bundle = createEmptyPublishBundle();
    bundle.platforms.douyin.title = "横版标题文案";
    bundle.platforms.douyin.body = "横版正文简介";
    bundle.platforms.douyin.tags = ["夜景"];

    installDesktopStub({
      apiRequest: routingApiRequest([
        { method: "GET", path: "/api/settings/write-mode", respond: () => okBody({ mode: "approval" }) },
        { method: "GET", path: "/api/publish", respond: () => okBody(makePublishPayload(bundle)) },
      ]),
    });

    render(<PublishWorkspace projectRoot={SUMMARY_FIXTURE.projectRoot} />);
    const frame = await screen.findByTestId("publish-preview-frame");
    expect(frame).toHaveAttribute("data-orientation", "landscape");

    const metaCard = screen.getByTestId("publish-landscape-meta-card");
    expect(frame.contains(metaCard)).toBe(false);
    expect(frame.nextElementSibling).toBe(metaCard);
    expect(metaCard).toHaveTextContent("横版标题文案");
    expect(metaCard).toHaveTextContent("横版正文简介");
    expect(metaCard).toHaveTextContent("#夜景");

    // Switching to portrait restores overlay inside the phone shell
    await user.click(within(screen.getByTestId("publish-preview-orientation")).getByRole("button", { name: "竖版" }));
    expect(screen.getByTestId("publish-preview-frame")).toHaveAttribute("data-orientation", "portrait");
    expect(screen.queryByTestId("publish-landscape-meta-card")).not.toBeInTheDocument();
    expect(within(screen.getByTestId("publish-preview-frame")).getByText("横版标题文案")).toBeInTheDocument();

    // Ensure resize listener triggers safely inside act
    act(() => {
      window.dispatchEvent(new Event("resize"));
    });
    await waitFor(() => expect(screen.getByTestId("publish-preview-frame")).toBeInTheDocument());
  });

  it("migrates AbVideoPlayer lightbox to native <dialog> while keeping <video> mounted across open/close", () => {
    render(
      <AbVideoPlayer
        aspectRatio="16:9"
        fps={24}
        projectRoot={SUMMARY_FIXTURE.projectRoot}
        segments={[]}
        subtitles={[]}
      />,
    );

    const player = screen.getByTestId("ab-video-player");
    const dialog = player.querySelector("dialog");
    expect(dialog).not.toBeNull();
    expect(dialog).toHaveClass("prod-player-inline");
    expect(dialog).not.toHaveAttribute("open");
    const videoBefore = player.querySelector("video");
    expect(videoBefore).not.toBeNull();

    // Open lightbox -> native <dialog open>
    fireEvent.click(screen.getByTestId("player-lightbox-toggle"));
    expect(dialog).toHaveAttribute("open");
    expect(dialog).toHaveAttribute("closedby", "closerequest");
    expect(dialog).toHaveAttribute("role", "dialog");
    expect(player.querySelector("video")).toBe(videoBefore);

    // Native cancel event closes cleanly while preserving <video> node
    const cancelEvent = new Event("cancel", { cancelable: true });
    act(() => {
      dialog!.dispatchEvent(cancelEvent);
    });
    expect(cancelEvent.defaultPrevented).toBe(true);
    expect(dialog).not.toHaveAttribute("open");
    expect(dialog).toHaveClass("prod-player-inline");
    expect(player.querySelector("video")).toBe(videoBefore);
  });
});
