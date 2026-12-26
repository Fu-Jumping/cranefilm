// 全局「项目配置」4 页签居中模态弹窗（规格与模型 / 画面与视频规则 / 画布与生成绑定 / 外部 AI 协作）：
// - 兼容旧路由深链接 ?tab=style|image|video，自动映射到「画面与视频规则」对应分组；
// - 接入真实 26 图 + 39 视 65 模型目录，读写 project.config.yaml 与 .cranefilm/shot-overrides.json；
// - 「画布与生成绑定」与「外部 AI 协作」按需懒加载，打开默认页签时不额外发起请求。
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  Check,
  ExternalLink,
  Film,
  KeyRound,
  Link2,
  Plug,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Settings,
  SlidersHorizontal,
  Sparkles,
  X,
  type LucideIcon,
} from "lucide-react";
import {
  LIBTV_IMAGE_MODELS,
  LIBTV_VIDEO_MODELS,
  describeImageModel,
  describeVideoModel,
} from "cranefilm/lib/libtv/model-catalog";

import { notifyGenerationExtensionChanged } from "../components/extensions/generation-extension-provider.js";
import { FocusTrapDialog } from "../components/focus-trap-dialog.js";
import { ExternalLinkConfirmDialog } from "../components/ui/external-link-confirm-dialog.js";
import { ReadonlyBanner } from "../components/workspace/readonly-banner.js";
import { desktopClient } from "../lib/api-client.js";
import {
  bindDreaminaCanvas,
  getDreaminaCanvasState,
  type DreaminaCanvasStateView,
} from "../lib/generation-extension-client.js";
import {
  projectConfigClient,
  type ProjectConfigResetScope,
  type ProjectConfigView,
} from "../lib/project-config-client.js";
import { navigate, type ProjectConfigTab } from "../lib/router.js";
import { getOpenSummary, subscribeOpenSummary } from "../lib/session-store.js";
import { refreshShellStatus, useWriteMode } from "../lib/shell-status.js";
import type { AppSettingsView, GenerationExtensionSettings } from "../lib/types.js";
import { CollabCenterPane } from "./collab-center-pane.js";
import "./project-config-roughcut.css";

export type ProjectConfigTabId = "specs" | "rules" | "canvas" | "collab";
export type ProjectConfigLegacyTabId = ProjectConfigTab;

export interface ProjectConfigModalProps {
  onClose: () => void;
  initialTab?: ProjectConfigLegacyTabId;
}

type RulesSectionId = "style" | "image" | "video";

function normalizeProjectConfigTab(raw: ProjectConfigLegacyTabId): { tab: ProjectConfigTabId; section: RulesSectionId | null } {
  if (raw === "style" || raw === "image" || raw === "video") {
    return { tab: "rules", section: raw };
  }
  if (raw === "rules" || raw === "canvas" || raw === "collab") {
    return { tab: raw, section: null };
  }
  return { tab: "specs", section: null };
}

const TABS: ReadonlyArray<{ id: ProjectConfigTabId; label: string; icon: LucideIcon }> = [
  { id: "specs", label: "规格与模型", icon: SlidersHorizontal },
  { id: "rules", label: "画面与视频规则", icon: Film },
  { id: "canvas", label: "画布与生成绑定", icon: Link2 },
  { id: "collab", label: "外部 AI 协作", icon: Plug },
];

const DEFAULT_GENERATION_EXTENSION: GenerationExtensionSettings = {
  enabled: false,
  provider: "dreamina",
  dreaminaCliPath: null,
  dreaminaProfile: "default",
  libtvAccountBaseUrl: "https://api2.liblib.art",
  libtvCanvasBaseUrl: "https://api.liblib.tv",
  libtvCanvasId: null,
  libtvAllowInsecureLocalHttp: false,
  libtvCredentialsConfigured: false,
};

/** 懒加载「画布与生成绑定」页签：承接项目级即梦画布绑定与 LibTV 画布 ID。 */
function ProjectCanvasBindingPane({
  isReadOnly,
  onOpenAppSettings,
}: {
  isReadOnly: boolean;
  onOpenAppSettings: () => void;
}) {
  const project = useSyncExternalStore(subscribeOpenSummary, getOpenSummary);
  const projectRoot = project?.projectRoot ?? null;
  const projectName = project?.projectName ?? null;

  const [settingsView, setSettingsView] = useState<AppSettingsView | null>(null);
  const [loadingSettings, setLoadingSettings] = useState(true);
  const [settingsError, setSettingsError] = useState<string | null>(null);

  const [canvasState, setCanvasState] = useState<DreaminaCanvasStateView | null>(null);
  const [canvasBusy, setCanvasBusy] = useState(false);
  const [newCanvasTitle, setNewCanvasTitle] = useState("");
  const [selectedExistingCanvasId, setSelectedExistingCanvasId] = useState("");
  const [canvasFeedback, setCanvasFeedback] = useState<{ tone: "info" | "ok" | "warn" | "danger"; text: string } | null>(null);

  const [libtvCanvasIdInput, setLibtvCanvasIdInput] = useState("");
  const [libtvSaving, setLibtvSaving] = useState(false);
  const [libtvFeedback, setLibtvFeedback] = useState<{ tone: "info" | "ok" | "warn" | "danger"; text: string } | null>(null);

  const [pendingExternalUrl, setPendingExternalUrl] = useState<string | null>(null);
  const externalReturnFocusRef = useRef<HTMLButtonElement | null>(null);

  const mountedRef = useRef(true);
  const projectRootRef = useRef(projectRoot);
  projectRootRef.current = projectRoot;
  const settingsSeqRef = useRef(0);
  const canvasSeqRef = useRef(0);
  const canvasMutationBusyRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (pendingExternalUrl === null) {
      externalReturnFocusRef.current = null;
    }
  }, [pendingExternalUrl]);

  const loadSettings = useCallback(async (): Promise<void> => {
    const seq = ++settingsSeqRef.current;
    setLoadingSettings(true);
    setSettingsError(null);
    try {
      const next = await desktopClient.getAppSettings();
      if (!mountedRef.current || seq !== settingsSeqRef.current) return;
      setSettingsView(next);
      setLibtvCanvasIdInput(next.generationExtension?.libtvCanvasId ?? "");
    } catch (cause: unknown) {
      if (!mountedRef.current || seq !== settingsSeqRef.current) return;
      setSettingsError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      if (mountedRef.current && seq === settingsSeqRef.current) {
        setLoadingSettings(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadSettings();
    const onSettingsUpdated = (event: Event): void => {
      const detail = (event as CustomEvent<AppSettingsView | undefined>).detail;
      if (!detail?.generationExtension) return;
      setSettingsView(detail);
      setLibtvCanvasIdInput(detail.generationExtension.libtvCanvasId ?? "");
    };
    window.addEventListener("avw-settings-updated", onSettingsUpdated);
    return () => {
      window.removeEventListener("avw-settings-updated", onSettingsUpdated);
    };
  }, [loadSettings]);

  const ext = settingsView?.generationExtension ?? DEFAULT_GENERATION_EXTENSION;

  const loadDreaminaCanvas = useCallback(async (): Promise<void> => {
    const seq = ++canvasSeqRef.current;
    const startedRoot = projectRootRef.current;
    if (!startedRoot) {
      if (mountedRef.current) {
        setCanvasState(null);
        setCanvasBusy(false);
      }
      return;
    }
    setCanvasBusy(true);
    setCanvasFeedback(null);
    try {
      const state = await getDreaminaCanvasState({ includeList: true });
      if (!mountedRef.current || seq !== canvasSeqRef.current || projectRootRef.current !== startedRoot) return;
      setCanvasState(state);
      const list = state.items ?? [];
      setSelectedExistingCanvasId((prev) => {
        if (prev && list.some((item) => item.projectId === prev)) return prev;
        if (state.canvas?.projectId && list.some((item) => item.projectId === state.canvas?.projectId)) {
          return state.canvas.projectId;
        }
        return list[0]?.projectId ?? "";
      });
    } catch (cause: unknown) {
      if (!mountedRef.current || seq !== canvasSeqRef.current || projectRootRef.current !== startedRoot) return;
      setCanvasFeedback({ tone: "danger", text: `读取即梦画布失败：${cause instanceof Error ? cause.message : String(cause)}` });
    } finally {
      if (mountedRef.current && seq === canvasSeqRef.current && projectRootRef.current === startedRoot) {
        setCanvasBusy(false);
      }
    }
  }, []);

  useEffect(() => {
    if (loadingSettings || !ext.enabled || ext.provider !== "dreamina") return;
    if (projectRoot) {
      void loadDreaminaCanvas();
    }
  }, [loadingSettings, ext.enabled, ext.provider, projectRoot, loadDreaminaCanvas]);

  const handleCreateCanvas = async (): Promise<void> => {
    if (isReadOnly || !projectRootRef.current || canvasMutationBusyRef.current) return;
    const startedRoot = projectRootRef.current;
    canvasMutationBusyRef.current = true;
    setCanvasBusy(true);
    setCanvasFeedback(null);
    try {
      const title = newCanvasTitle.trim() || (projectName ? `${projectName} · 即梦画布` : undefined);
      const res = await bindDreaminaCanvas({
        action: "create",
        ...(title ? { title } : {}),
      });
      if (!mountedRef.current || projectRootRef.current !== startedRoot) return;
      setNewCanvasTitle("");
      setCanvasFeedback({ tone: "ok", text: `已绑定画布「${res.canvas.title}」` });
      await loadDreaminaCanvas();
      if (!mountedRef.current || projectRootRef.current !== startedRoot) return;
      notifyGenerationExtensionChanged();
    } catch (cause: unknown) {
      if (mountedRef.current && projectRootRef.current === startedRoot) {
        setCanvasFeedback({ tone: "danger", text: `新建画布失败：${cause instanceof Error ? cause.message : String(cause)}` });
      }
    } finally {
      if (projectRootRef.current === startedRoot) {
        canvasMutationBusyRef.current = false;
        if (mountedRef.current) setCanvasBusy(false);
      }
    }
  };

  const handleBindExistingCanvas = async (): Promise<void> => {
    if (isReadOnly || !projectRootRef.current || canvasMutationBusyRef.current) return;
    const chosen = (canvasState?.items ?? []).find((item) => item.projectId === selectedExistingCanvasId);
    if (!chosen) return;
    const startedRoot = projectRootRef.current;
    canvasMutationBusyRef.current = true;
    setCanvasBusy(true);
    setCanvasFeedback(null);
    try {
      const res = await bindDreaminaCanvas({
        action: "bind",
        projectId: chosen.projectId,
        title: chosen.title,
        webUrl: chosen.webUrl,
      });
      if (!mountedRef.current || projectRootRef.current !== startedRoot) return;
      setCanvasFeedback({ tone: "ok", text: `已切换至「${res.canvas.title}」` });
      await loadDreaminaCanvas();
      if (!mountedRef.current || projectRootRef.current !== startedRoot) return;
      notifyGenerationExtensionChanged();
    } catch (cause: unknown) {
      if (mountedRef.current && projectRootRef.current === startedRoot) {
        setCanvasFeedback({ tone: "danger", text: `绑定失败：${cause instanceof Error ? cause.message : String(cause)}` });
      }
    } finally {
      if (projectRootRef.current === startedRoot) {
        canvasMutationBusyRef.current = false;
        if (mountedRef.current) setCanvasBusy(false);
      }
    }
  };

  const handleSaveLibTvCanvasId = async (): Promise<void> => {
    if (isReadOnly || libtvSaving) return;
    setLibtvSaving(true);
    setLibtvFeedback(null);
    try {
      const trimmed = libtvCanvasIdInput.trim();
      const saved = await desktopClient.saveAppSettings({
        generationExtension: { libtvCanvasId: trimmed.length > 0 ? trimmed : null },
      });
      if (!mountedRef.current) return;
      setSettingsView(saved);
      setLibtvCanvasIdInput(saved.generationExtension?.libtvCanvasId ?? "");
      window.dispatchEvent(new CustomEvent("avw-settings-updated", { detail: saved }));
      notifyGenerationExtensionChanged();
      setLibtvFeedback({ tone: "ok", text: trimmed.length > 0 ? "已保存画布 ID" : "已清空画布 ID（使用默认画布）" });
    } catch (cause: unknown) {
      if (mountedRef.current) {
        setLibtvFeedback({ tone: "danger", text: `保存画布 ID 失败：${cause instanceof Error ? cause.message : String(cause)}` });
      }
    } finally {
      if (mountedRef.current) setLibtvSaving(false);
    }
  };

  if (loadingSettings) {
    return (
      <div className="p-2 text-sm text-[var(--wb-ink-secondary)]" data-testid="project-canvas-loading">
        正在读取生成扩展状态…
      </div>
    );
  }

  if (settingsError !== null) {
    return (
      <div className="space-y-3" data-testid="project-canvas-error">
        <p className="settings-error" role="alert">{settingsError}</p>
        <button type="button" className="settings-btn inline-flex items-center gap-1.5" onClick={() => void loadSettings()}>
          <RefreshCw aria-hidden size={14} />
          <span>重试</span>
        </button>
      </div>
    );
  }

  if (!ext.enabled) {
    return (
      <div className="settings-empty-state" data-testid="project-canvas-disabled">
        <h2 className="settings-empty-state__title">尚未开启软件内生成扩展</h2>
        <p className="settings-empty-state__desc">
          画布绑定仅在使用软件内生成扩展时生效；不会影响当前项目的剧本、分镜与本地导出。
        </p>
        <button
          type="button"
          className="settings-btn settings-btn--primary inline-flex items-center gap-1.5"
          data-testid="project-canvas-goto-settings"
          onClick={onOpenAppSettings}
        >
          <Settings aria-hidden size={14} />
          <span>前往应用设置开启</span>
        </button>
      </div>
    );
  }

  if (ext.provider === "mock") {
    return (
      <div className="settings-empty-state" data-testid="project-canvas-mock">
        <h2 className="settings-empty-state__title">当前使用本地模拟平台</h2>
        <p className="settings-empty-state__desc">
          离线模拟生成不消耗费用，也无需绑定云端画布；如需接入真实平台，请前往应用设置切换。
        </p>
        <button
          type="button"
          className="settings-btn inline-flex items-center gap-1.5"
          data-testid="project-canvas-goto-settings"
          onClick={onOpenAppSettings}
        >
          <Settings aria-hidden size={14} />
          <span>前往应用设置切换平台</span>
        </button>
      </div>
    );
  }

  const canvasTitleCounts = new Map<string, number>();
  for (const item of canvasState?.items ?? []) {
    const key = item.title.trim() || "未命名画布";
    canvasTitleCounts.set(key, (canvasTitleCounts.get(key) ?? 0) + 1);
  }
  const formatCanvasLabel = (title: string, projectId: string): string => {
    const cleanTitle = title.trim() || "未命名画布";
    const hasDuplicate = (canvasTitleCounts.get(cleanTitle) ?? 0) > 1;
    if (!hasDuplicate) return cleanTitle;
    const shortId = projectId.length > 6 ? projectId.slice(-6) : projectId;
    return `${cleanTitle}（#${shortId}）`;
  };

  return (
    <div className="settings-groups" data-testid="project-config-pane-canvas">
      {ext.provider === "dreamina" && (
        <section className="settings-group" aria-labelledby="project-canvas-dreamina-title" data-testid="project-canvas-dreamina-section">
          <div className="settings-group__head">
            <h2 id="project-canvas-dreamina-title" className="settings-group__title">
              <Sparkles aria-hidden size={14} />
              <span>即梦项目画布绑定</span>
            </h2>
            <p className="settings-group__desc">绑定关系保存在当前项目目录内，不影响其他项目</p>
          </div>

          <div className="settings-canvas-card">
            <div className="settings-canvas-card__head">
              <div className="text-xs text-[var(--wb-ink-2)]" data-testid="project-canvas-dreamina-bound">
                <span>当前画布：</span>
                <strong className="text-[var(--wb-ink)]">
                  {canvasState?.canvas
                    ? formatCanvasLabel(canvasState.canvas.title, canvasState.canvas.projectId)
                    : "未绑定"}
                </strong>
              </div>
              <div className="flex items-center gap-2">
                {canvasState?.canvas?.webUrl && (
                  <button
                    type="button"
                    className="settings-btn settings-btn--ghost inline-flex items-center gap-1.5"
                    data-testid="project-canvas-dreamina-open"
                    onClick={(event) => {
                      externalReturnFocusRef.current = event.currentTarget;
                      setPendingExternalUrl(canvasState.canvas?.webUrl ?? null);
                    }}
                  >
                    <ExternalLink aria-hidden size={13} />
                    <span>打开画布</span>
                  </button>
                )}
                {projectRoot && (
                  <button
                    type="button"
                    className="settings-btn settings-btn--ghost inline-flex items-center gap-1.5"
                    disabled={canvasBusy}
                    data-testid="project-canvas-dreamina-refresh"
                    onClick={() => void loadDreaminaCanvas()}
                  >
                    <RefreshCw aria-hidden size={13} />
                    <span>刷新</span>
                  </button>
                )}
              </div>
            </div>

            {!projectRoot ? (
              <p className="text-xs text-[var(--wb-ink-2)]">打开项目后可绑定即梦画布。</p>
            ) : (
              <>
                <div className="settings-canvas-card__row">
                  <input
                    type="text"
                    placeholder="新画布名称（可选）"
                    value={newCanvasTitle}
                    disabled={isReadOnly || canvasBusy}
                    data-testid="project-canvas-dreamina-new-title"
                    onChange={(event) => setNewCanvasTitle(event.target.value)}
                  />
                  <button
                    type="button"
                    className="settings-btn settings-btn--primary inline-flex items-center gap-1.5"
                    disabled={isReadOnly || canvasBusy}
                    data-testid="project-canvas-dreamina-create"
                    onClick={() => void handleCreateCanvas()}
                  >
                    <Plus aria-hidden size={13} />
                    <span>新建画布</span>
                  </button>
                </div>

                {canvasState?.items && canvasState.items.length > 0 && (
                  <div className="settings-canvas-card__row">
                    <select
                      aria-label="选择已有即梦画布"
                      value={selectedExistingCanvasId}
                      disabled={isReadOnly || canvasBusy}
                      data-testid="project-canvas-dreamina-select"
                      onChange={(event) => setSelectedExistingCanvasId(event.target.value)}
                    >
                      {canvasState.items.map((item) => (
                        <option key={item.projectId} value={item.projectId}>
                          {formatCanvasLabel(item.title, item.projectId)}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className="settings-btn inline-flex items-center gap-1.5"
                      disabled={isReadOnly || canvasBusy || !selectedExistingCanvasId}
                      data-testid="project-canvas-dreamina-bind"
                      onClick={() => void handleBindExistingCanvas()}
                    >
                      <span>切换绑定</span>
                    </button>
                  </div>
                )}

                {canvasFeedback && (
                  <p
                    className="gen-ext-feedback"
                    data-tone={canvasFeedback.tone}
                    role={canvasFeedback.tone === "danger" ? "alert" : "status"}
                    data-testid="project-canvas-dreamina-feedback"
                  >
                    {canvasFeedback.text}
                  </p>
                )}
              </>
            )}
          </div>

          <ExternalLinkConfirmDialog
            url={pendingExternalUrl}
            onClose={() => setPendingExternalUrl(null)}
            returnFocusRef={externalReturnFocusRef}
            dialogTestId="project-canvas-external-link-dialog"
            testIdPrefix="project-canvas-external"
          />
        </section>
      )}

      {ext.provider === "libtv" && (
        <section className="settings-group" aria-labelledby="project-canvas-libtv-title" data-testid="project-canvas-libtv-section">
          <div className="settings-group__head">
            <h2 id="project-canvas-libtv-title" className="settings-group__title">
              <KeyRound aria-hidden size={14} />
              <span>LibTV 画布 ID</span>
            </h2>
            <p className="settings-group__desc">指定 LibTV 生成任务使用的画布；留空则使用账号默认画布</p>
          </div>
          <div className="settings-canvas-card">
            <label className="settings-field">
              <span>画布 ID</span>
              <input
                type="text"
                spellCheck={false}
                autoComplete="off"
                placeholder="留空使用默认"
                value={libtvCanvasIdInput}
                disabled={isReadOnly || libtvSaving}
                data-testid="project-canvas-libtv-id"
                onChange={(event) => {
                  setLibtvCanvasIdInput(event.target.value);
                  setLibtvFeedback(null);
                }}
              />
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                className="settings-btn settings-btn--primary"
                disabled={isReadOnly || libtvSaving}
                data-testid="project-canvas-libtv-save"
                onClick={() => void handleSaveLibTvCanvasId()}
              >
                {libtvSaving ? "保存中…" : "保存画布 ID"}
              </button>
              <button
                type="button"
                className="settings-btn settings-btn--ghost inline-flex items-center gap-1.5"
                data-testid="project-canvas-goto-settings"
                onClick={onOpenAppSettings}
              >
                <Settings aria-hidden size={13} />
                <span>管理账号与凭据</span>
              </button>
            </div>
            {libtvFeedback && (
              <p
                className="gen-ext-feedback"
                data-tone={libtvFeedback.tone}
                role={libtvFeedback.tone === "danger" ? "alert" : "status"}
                data-testid="project-canvas-libtv-feedback"
              >
                {libtvFeedback.text}
              </p>
            )}
          </div>
        </section>
      )}
    </div>
  );
}

const ASPECT_RATIO_OPTIONS = ["16:9", "9:16", "21:9", "1:1", "4:3", "3:4"] as const;
const FPS_OPTIONS = [24, 25, 30, 60] as const;

interface ConfigDraft {
  aspectRatio: string;
  fps: number;
  workflowProfile: "standard" | "agile";
  keyframeMode: "all" | "on_demand" | "skip";
  researchStepEnabled: boolean;
  roughCutEnabled: boolean;
  imageModel: string;
  videoModel: string;
  styleMode: "text" | "reference";
  turnaroundKeepWhiteBg: boolean;
  imageAvoidWords: string;
  videoStyleLimit: string;
  videoNoMusic: boolean;
  videoNoSubtitle: boolean;
  videoKeepAmbient: boolean;
  videoIncludeSegDuration: boolean;
  overwriteCustomizedShots: boolean;
}

function draftFromConfig(view: ProjectConfigView): ConfigDraft {
  return {
    aspectRatio: view.aspectRatio,
    fps: view.fps,
    workflowProfile: view.workflowProfile ?? "standard",
    keyframeMode: view.keyframeMode ?? "on_demand",
    researchStepEnabled: view.researchStepEnabled,
    roughCutEnabled: view.roughCutEnabled ?? false,
    imageModel: view.imageModel,
    videoModel: view.videoModel,
    styleMode: view.styleMode,
    turnaroundKeepWhiteBg: view.turnaroundKeepWhiteBg,
    imageAvoidWords: view.imageAvoidWords,
    videoStyleLimit: view.videoStyleLimit,
    videoNoMusic: view.videoNoMusic,
    videoNoSubtitle: view.videoNoSubtitle,
    videoKeepAmbient: view.videoKeepAmbient,
    videoIncludeSegDuration: view.videoIncludeSegDuration,
    overwriteCustomizedShots: false,
  };
}

function isConfigDraftDirty(config: ProjectConfigView | null, draft: ConfigDraft | null): boolean {
  if (!config || !draft) return false;
  const baseline = draftFromConfig(config);
  return (
    draft.aspectRatio !== baseline.aspectRatio
    || draft.fps !== baseline.fps
    || draft.workflowProfile !== baseline.workflowProfile
    || draft.keyframeMode !== baseline.keyframeMode
    || draft.researchStepEnabled !== baseline.researchStepEnabled
    || draft.roughCutEnabled !== baseline.roughCutEnabled
    || draft.imageModel !== baseline.imageModel
    || draft.videoModel !== baseline.videoModel
    || draft.styleMode !== baseline.styleMode
    || draft.turnaroundKeepWhiteBg !== baseline.turnaroundKeepWhiteBg
    || draft.imageAvoidWords !== baseline.imageAvoidWords
    || draft.videoStyleLimit !== baseline.videoStyleLimit
    || draft.videoNoMusic !== baseline.videoNoMusic
    || draft.videoNoSubtitle !== baseline.videoNoSubtitle
    || draft.videoKeepAmbient !== baseline.videoKeepAmbient
    || draft.videoIncludeSegDuration !== baseline.videoIncludeSegDuration
    || draft.overwriteCustomizedShots !== baseline.overwriteCustomizedShots
  );
}

export function ProjectConfigModal({ onClose, initialTab = "specs" }: ProjectConfigModalProps) {
  const writeMode = useWriteMode();
  const isReadOnly = writeMode === "readonly";
  const initialNormalized = normalizeProjectConfigTab(initialTab);
  const [tab, setTab] = useState<ProjectConfigTabId>(initialNormalized.tab);
  const [focusRulesSection, setFocusRulesSection] = useState<RulesSectionId | null>(initialNormalized.section);
  useEffect(() => {
    const normalized = normalizeProjectConfigTab(initialTab);
    setTab(normalized.tab);
    setFocusRulesSection(normalized.section);
    setPendingResetScope(null);
  }, [initialTab]);
  const [config, setConfig] = useState<ProjectConfigView | null>(null);
  const [draft, setDraft] = useState<ConfigDraft | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [resetBusy, setResetBusy] = useState(false);
  const [collabSyncing, setCollabSyncing] = useState(false);
  const [pendingResetScope, setPendingResetScope] = useState<ProjectConfigResetScope | null>(null);
  const [closeConfirmOpen, setCloseConfirmOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const configRef = useRef<ProjectConfigView | null>(null);
  configRef.current = config;
  const loadSeqRef = useRef(0);
  const mutationSeqRef = useRef(0);
  const mutatingRef = useRef(false);
  const collabSyncingRef = useRef(false);
  const mutating = saving || resetBusy || collabSyncing;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadConfig = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    setLoading(true);
    setLoadError(null);
    setError(null);
    try {
      const view = await projectConfigClient.getConfig();
      if (!mountedRef.current || seq !== loadSeqRef.current) return;
      setConfig(view);
      setDraft(draftFromConfig(view));
    } catch (cause: unknown) {
      if (!mountedRef.current || seq !== loadSeqRef.current) return;
      setLoadError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      if (mountedRef.current && seq === loadSeqRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadConfig();
  }, [loadConfig]);

  const selectedImageModel = useMemo(
    () => LIBTV_IMAGE_MODELS.find((m) => m.key === draft?.imageModel),
    [draft?.imageModel],
  );
  const selectedVideoModel = useMemo(
    () => LIBTV_VIDEO_MODELS.find((m) => m.key === draft?.videoModel),
    [draft?.videoModel],
  );

  const updateDraft = useCallback((patch: Partial<ConfigDraft>) => {
    if (isReadOnly || mutatingRef.current) return;
    setDraft((prev) => (prev ? { ...prev, ...patch } : prev));
    setNotice(null);
    setError(null);
  }, [isReadOnly]);

  const handleCollabSyncingChange = useCallback((nextSyncing: boolean) => {
    collabSyncingRef.current = nextSyncing;
    if (mountedRef.current) setCollabSyncing(nextSyncing);
  }, []);

  const hasUnsavedDraft = useMemo(() => isConfigDraftDirty(config, draft), [config, draft]);

  const handleRequestClose = useCallback(() => {
    if (mutatingRef.current || collabSyncingRef.current || mutating) return;
    if (closeConfirmOpen) {
      setCloseConfirmOpen(false);
      return;
    }
    if (!isReadOnly && hasUnsavedDraft) {
      setCloseConfirmOpen(true);
      return;
    }
    onClose();
  }, [closeConfirmOpen, hasUnsavedDraft, isReadOnly, mutating, onClose]);

  const handleSave = useCallback(async (): Promise<boolean> => {
    if (isReadOnly || !draft || mutatingRef.current || mutating) return false;
    const seq = ++mutationSeqRef.current;
    mutatingRef.current = true;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await projectConfigClient.saveConfig({
        aspectRatio: draft.aspectRatio,
        fps: draft.fps,
        workflowProfile: draft.workflowProfile,
        keyframeMode: draft.keyframeMode,
        researchStepEnabled: draft.researchStepEnabled,
        roughCutEnabled: draft.roughCutEnabled,
        imageModel: draft.imageModel,
        videoModel: draft.videoModel,
        styleMode: draft.styleMode,
        turnaroundKeepWhiteBg: draft.turnaroundKeepWhiteBg,
        imageAvoidWords: draft.imageAvoidWords,
        videoStyleLimit: draft.videoStyleLimit,
        videoNoMusic: draft.videoNoMusic,
        videoNoSubtitle: draft.videoNoSubtitle,
        videoKeepAmbient: draft.videoKeepAmbient,
        videoIncludeSegDuration: draft.videoIncludeSegDuration,
        overwriteCustomizedShots: draft.overwriteCustomizedShots,
        ...(draft.overwriteCustomizedShots ? { overwriteScope: "models" as const } : {}),
      });
      if (!mountedRef.current || seq !== mutationSeqRef.current) return false;
      loadSeqRef.current += 1;
      setConfig(updated);
      setDraft(draftFromConfig(updated));
      setPendingResetScope(null);
      setNotice("已保存");
      window.dispatchEvent(new CustomEvent("avw:project-config-updated", { detail: updated }));
      refreshShellStatus();
      return true;
    } catch (cause: unknown) {
      if (!mountedRef.current || seq !== mutationSeqRef.current) return false;
      setError(cause instanceof Error ? cause.message : String(cause));
      return false;
    } finally {
      if (seq === mutationSeqRef.current) mutatingRef.current = false;
      if (mountedRef.current) setSaving(false);
    }
  }, [draft, isReadOnly, mutating]);

  const handleConfirmReset = useCallback(async (scope: ProjectConfigResetScope) => {
    if (isReadOnly || mutatingRef.current || mutating) return;
    const seq = ++mutationSeqRef.current;
    mutatingRef.current = true;
    setResetBusy(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await projectConfigClient.resetOverrides(scope);
      if (!mountedRef.current || seq !== mutationSeqRef.current) return;
      loadSeqRef.current += 1;
      const prevBaseline = configRef.current ? draftFromConfig(configRef.current) : null;
      const nextBaseline = draftFromConfig(updated);
      setConfig(updated);
      // U-086: 三方合并重置后的磁盘基线，既同步未改动字段消除假脏状态，又保留用户其他页签的本地未保存修改。
      setDraft((prevDraft) => {
        if (!prevDraft || !prevBaseline) return nextBaseline;
        const merged: ConfigDraft = { ...nextBaseline };
        const keys = Object.keys(nextBaseline) as Array<keyof ConfigDraft>;
        for (const key of keys) {
          if (prevDraft[key] !== prevBaseline[key]) {
            (merged as unknown as Record<string, unknown>)[key] = prevDraft[key];
          }
        }
        if (scope === "models" || scope === "all") {
          merged.overwriteCustomizedShots = false;
        }
        return merged;
      });
      setPendingResetScope(null);
      setNotice(
        scope === "image-avoid"
          ? "已重置图片避免词"
          : scope === "video-style"
            ? "已重置视频规范"
            : "已重置单镜改写",
      );
      window.dispatchEvent(new CustomEvent("avw:project-config-updated", { detail: updated }));
      refreshShellStatus();
    } catch (cause: unknown) {
      if (!mountedRef.current || seq !== mutationSeqRef.current) return;
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      if (seq === mutationSeqRef.current) mutatingRef.current = false;
      if (mountedRef.current) setResetBusy(false);
    }
  }, [isReadOnly, mutating]);

  const totalShots = config?.overrides.totalShots ?? 0;
  const imageModelOverrides = config?.overrides.imageModelOverrides ?? 0;
  const videoModelOverrides = config?.overrides.videoModelOverrides ?? 0;
  const imageAvoidOverrides = config?.overrides.imageAvoidOverrides ?? 0;
  const videoStyleOverrides = config?.overrides.videoStyleOverrides ?? 0;
  const modelOverrideTotal = imageModelOverrides + videoModelOverrides;

  const aspectOptions = useMemo(() => {
    if (!draft) return [...ASPECT_RATIO_OPTIONS];
    return ASPECT_RATIO_OPTIONS.includes(draft.aspectRatio as (typeof ASPECT_RATIO_OPTIONS)[number])
      ? [...ASPECT_RATIO_OPTIONS]
      : [draft.aspectRatio, ...ASPECT_RATIO_OPTIONS];
  }, [draft]);

  const fpsOptions = useMemo(() => {
    if (!draft) return [...FPS_OPTIONS];
    return FPS_OPTIONS.includes(draft.fps as (typeof FPS_OPTIONS)[number])
      ? [...FPS_OPTIONS]
      : [draft.fps, ...FPS_OPTIONS];
  }, [draft]);

  return (
    <div
      className="settings-overlay"
      data-testid="project-config-overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) handleRequestClose();
      }}
    >
      <FocusTrapDialog
        label="项目配置"
        onClose={handleRequestClose}
        className="settings-dialog"
        testId="project-config-modal"
      >
        <header className="settings-dialog__head">
          <div className="flex items-center gap-2">
            <SlidersHorizontal aria-hidden size={16} />
            <h1 className="settings-dialog__title">项目配置</h1>
          </div>
          <button
            type="button"
            className="settings-dialog__close"
            aria-label="关闭项目配置"
            disabled={mutating}
            onClick={handleRequestClose}
            data-testid="project-config-close"
          >
            <X aria-hidden size={15} />
          </button>
        </header>

        {isReadOnly && (
          <ReadonlyBanner
            canExport={false}
            testId="project-config-readonly-banner"
            className="mx-4 mt-3"
            message="当前为只读模式，仅可查看，不可修改项目配置或绑定画布。"
          />
        )}

        {loading && (
          <div className="p-6 text-sm text-[var(--wb-ink-secondary)]" data-testid="project-config-loading">
            加载中…
          </div>
        )}

        {!loading && loadError !== null && (
          <div className="p-6 space-y-3" data-testid="project-config-load-error">
            <p className="settings-error" role="alert">{loadError}</p>
            <button
              type="button"
              className="settings-btn inline-flex items-center gap-1.5"
              onClick={() => void loadConfig()}
              data-testid="project-config-retry"
            >
              <RefreshCw aria-hidden size={14} />
              <span>刷新</span>
            </button>
          </div>
        )}

        {!loading && loadError === null && config !== null && draft !== null && (
          <>
            <div className="settings-body">
              <nav className="settings-nav" aria-label="项目配置分类" data-testid="project-config-nav">
                {TABS.map((item) => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className="settings-nav__item"
                      disabled={mutating}
                      data-testid={`project-config-tab-${item.id}`}
                      data-active={tab === item.id ? "true" : "false"}
                      aria-current={tab === item.id ? "true" : undefined}
                      onClick={() => {
                        if (mutatingRef.current || collabSyncingRef.current || mutating) return;
                        setTab(item.id);
                        setPendingResetScope(null);
                      }}
                    >
                      <Icon aria-hidden size={15} strokeWidth={1.7} />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
                <div className="settings-nav__meta" data-testid="project-config-pricing-updated">
                  <span>{`模型价格参考更新于 ${config.pricingUpdatedAt}`}</span>
                </div>
              </nav>

              <div className="settings-main">
                {tab === "specs" && (
                  <fieldset
                    disabled={isReadOnly || mutating}
                    className="settings-groups m-0 min-w-0 border-0 p-0"
                    data-testid="project-config-pane-specs"
                  >
                    <section className="settings-group" aria-labelledby="pc-group-frame-title">
                      <div className="settings-group__head">
                        <h2 id="pc-group-frame-title" className="settings-group__title">画面规格</h2>
                        <p className="settings-group__desc">决定成片画幅比例与剪辑时间线帧率</p>
                      </div>
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <label className="settings-field">
                          <span>画面比例</span>
                          <select
                            value={draft.aspectRatio}
                            data-testid="project-config-aspect-ratio"
                            onChange={(event) => updateDraft({ aspectRatio: event.target.value })}
                          >
                            {aspectOptions.map((ratio) => (
                              <option key={ratio} value={ratio}>{ratio}</option>
                            ))}
                          </select>
                        </label>

                        <label className="settings-field">
                          <span>时间线帧率</span>
                          <select
                            value={String(draft.fps)}
                            data-testid="project-config-fps"
                            onChange={(event) => updateDraft({ fps: Number(event.target.value) })}
                          >
                            {fpsOptions.map((fps) => (
                              <option key={fps} value={String(fps)}>{fps} fps</option>
                            ))}
                          </select>
                        </label>
                      </div>
                    </section>

                    <section className="settings-group" aria-labelledby="pc-group-flow-title">
                      <div className="settings-group__head">
                        <h2 id="pc-group-flow-title" className="settings-group__title">流程选项</h2>
                        <p className="settings-group__desc">控制本项目推进节奏与可选环节</p>
                      </div>
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <label className="settings-field">
                          <span>流程模式</span>
                          <select
                            value={draft.workflowProfile}
                            data-testid="project-config-workflow-profile"
                            onChange={(event) =>
                              updateDraft({ workflowProfile: event.target.value === "agile" ? "agile" : "standard" })
                            }
                          >
                            <option value="standard">标准模式</option>
                            <option value="agile">敏捷模式</option>
                          </select>
                        </label>

                        <label className="settings-field">
                          <span>关键帧策略</span>
                          <select
                            value={draft.keyframeMode}
                            data-testid="project-config-keyframe-mode"
                            onChange={(event) => {
                              const val = event.target.value;
                              updateDraft({
                                keyframeMode: val === "skip" || val === "all" ? val : "on_demand",
                              });
                            }}
                          >
                            <option value="on_demand">按需出图</option>
                            <option value="skip">跳过直出</option>
                            <option value="all">逐镜关键帧</option>
                          </select>
                        </label>
                      </div>

                      <div className="space-y-3">
                        <div className="settings-switch-row">
                          <label className="settings-enable__switch">
                            <input
                              type="checkbox"
                              checked={draft.researchStepEnabled}
                              data-testid="project-config-research-step"
                              onChange={(event) => updateDraft({ researchStepEnabled: event.target.checked })}
                            />
                            <span>启用第 0 步前期研究</span>
                          </label>
                          <p className="settings-field__hint">在策划前先整理参考资料与创作简报</p>
                        </div>

                        <div className="project-config-roughcut-card settings-switch-row">
                          <label className="settings-enable__switch">
                            <input
                              type="checkbox"
                              checked={draft.roughCutEnabled}
                              data-testid="project-config-rough-cut-toggle"
                              onChange={(event) => updateDraft({ roughCutEnabled: event.target.checked })}
                            />
                            <span>内置粗剪</span>
                          </label>
                          <p className="settings-field__hint">在第 6 步直接预览拼接、音轨与字幕</p>
                        </div>
                      </div>
                    </section>

                    <section className="settings-group" aria-labelledby="pc-group-models-title">
                      <div className="settings-group__head">
                        <h2 id="pc-group-models-title" className="settings-group__title">默认模型</h2>
                        <p className="settings-group__desc">未单独改写的镜头将默认使用以下模型</p>
                      </div>
                      <label className="settings-field">
                        <span>默认生图模型</span>
                        <select
                          value={draft.imageModel}
                          data-testid="project-config-image-model"
                          onChange={(event) => updateDraft({ imageModel: event.target.value })}
                        >
                          {draft.imageModel && selectedImageModel === undefined && (
                            <option value={draft.imageModel}>{draft.imageModel}（自定义模型）</option>
                          )}
                          {LIBTV_IMAGE_MODELS.map((model) => (
                            <option key={model.key} value={model.key}>
                              {model.name}（{model.vendor}）
                            </option>
                          ))}
                        </select>
                      </label>
                      {selectedImageModel !== undefined && (
                        <p className="text-xs text-[var(--wb-ink-secondary)]" data-testid="project-config-image-model-desc">
                          {describeImageModel(selectedImageModel)}
                        </p>
                      )}

                      <label className="settings-field">
                        <span>默认生视频模型</span>
                        <select
                          value={draft.videoModel}
                          data-testid="project-config-video-model"
                          onChange={(event) => updateDraft({ videoModel: event.target.value })}
                        >
                          {draft.videoModel && selectedVideoModel === undefined && (
                            <option value={draft.videoModel}>{draft.videoModel}（自定义模型）</option>
                          )}
                          {LIBTV_VIDEO_MODELS.map((model) => (
                            <option key={model.key} value={model.key}>
                              {model.name}（{model.vendor}）
                            </option>
                          ))}
                        </select>
                      </label>
                      {selectedVideoModel !== undefined && (
                        <p className="text-xs text-[var(--wb-ink-secondary)]" data-testid="project-config-video-model-desc">
                          {describeVideoModel(selectedVideoModel)}
                        </p>
                      )}

                      <div className="settings-switch-row">
                        <label className="settings-enable__switch">
                          <input
                            type="checkbox"
                            checked={draft.overwriteCustomizedShots}
                            data-testid="project-config-overwrite-shots"
                            onChange={(event) => updateDraft({ overwriteCustomizedShots: event.target.checked })}
                          />
                          <span>
                            保存时覆盖单镜改写
                            {modelOverrideTotal > 0 ? `（生图 ${imageModelOverrides} · 生视频 ${videoModelOverrides}）` : ""}
                          </span>
                        </label>
                        <p className="settings-field__hint">勾选后将把已单独改过模型的镜头一并统一为上方默认模型</p>
                      </div>
                    </section>
                  </fieldset>
                )}

                {tab === "rules" && (
                  <fieldset
                    disabled={isReadOnly || mutating}
                    className="settings-groups m-0 min-w-0 border-0 p-0"
                    data-testid="project-config-pane-rules"
                    data-focus-section={focusRulesSection ?? undefined}
                  >
                    <section
                      id="project-config-section-style"
                      className="settings-group"
                      aria-labelledby="pc-group-style-title"
                      data-testid="project-config-section-style"
                    >
                      <div className="settings-group__head">
                        <h2 id="pc-group-style-title" className="settings-group__title">风格策略</h2>
                        <p className="settings-group__desc">控制全局画风如何传入每一镜生成提示词</p>
                      </div>
                      <div className="settings-choices settings-choices--row" role="radiogroup" aria-label="风格参考策略">
                        <label
                          className="settings-choice settings-choice--compact"
                          data-checked={draft.styleMode === "text" ? "true" : "false"}
                        >
                          <input
                            type="radio"
                            name="project-style-mode"
                            value="text"
                            checked={draft.styleMode === "text"}
                            data-testid="project-config-style-text"
                            onChange={() => updateDraft({ styleMode: "text" })}
                          />
                          <span className="settings-choice__text">
                            <span className="settings-choice__title">纯文字</span>
                            <span className="settings-choice__detail">只用文字描述画风</span>
                          </span>
                        </label>
                        <label
                          className="settings-choice settings-choice--compact"
                          data-checked={draft.styleMode === "reference" ? "true" : "false"}
                        >
                          <input
                            type="radio"
                            name="project-style-mode"
                            value="reference"
                            checked={draft.styleMode === "reference"}
                            data-testid="project-config-style-reference"
                            onChange={() => updateDraft({ styleMode: "reference" })}
                          />
                          <span className="settings-choice__text">
                            <span className="settings-choice__title">附带参考图</span>
                            <span className="settings-choice__detail">每镜默认附带风格参考图</span>
                          </span>
                        </label>
                      </div>

                      <div className="settings-switch-row">
                        <label className="settings-enable__switch">
                          <input
                            type="checkbox"
                            checked={draft.turnaroundKeepWhiteBg}
                            data-testid="project-config-turnaround-white-bg"
                            onChange={(event) => updateDraft({ turnaroundKeepWhiteBg: event.target.checked })}
                          />
                          <span>三视图保留纯白底</span>
                        </label>
                        <p className="settings-field__hint">生成角色与道具三视图时保持白底，方便后续镜次复用</p>
                      </div>
                    </section>

                    <section
                      id="project-config-section-image"
                      className="settings-group"
                      aria-labelledby="pc-group-image-title"
                      data-testid="project-config-section-image"
                    >
                      <div className="settings-group__head">
                        <h2 id="pc-group-image-title" className="settings-group__title">图片规则</h2>
                        <p className="settings-group__desc">默认拼进生图提示词的避免内容</p>
                      </div>
                      <label className="settings-field">
                        <span>默认图片避免词</span>
                        <textarea
                          rows={3}
                          value={draft.imageAvoidWords}
                          placeholder="水印、文字、畸形手指、低画质"
                          data-testid="project-config-image-avoid"
                          className="field-textarea w-full text-sm"
                          onChange={(event) => updateDraft({ imageAvoidWords: event.target.value })}
                        />
                      </label>

                      <div
                        className="flex flex-wrap items-center justify-between gap-2"
                        data-testid="project-config-image-overrides-bar"
                      >
                        <span className="text-xs text-[var(--wb-ink)]" data-testid="project-config-image-override-count">
                          {imageAvoidOverrides}/{totalShots} 镜已改写
                        </span>
                        {pendingResetScope === "image-avoid" ? (
                          <div className="flex items-center gap-2" data-testid="project-config-reset-image-confirm-box">
                            <button
                              type="button"
                              className="settings-btn settings-btn--ghost inline-flex items-center gap-1"
                              disabled={isReadOnly || mutating}
                              data-testid="project-config-reset-image-cancel"
                              onClick={() => setPendingResetScope(null)}
                            >
                              取消
                            </button>
                            <button
                              type="button"
                              className="settings-btn inline-flex items-center gap-1"
                              disabled={isReadOnly || mutating}
                              data-testid="project-config-reset-image-confirm"
                              onClick={() => void handleConfirmReset("image-avoid")}
                            >
                              <Check aria-hidden size={13} />
                              <span>{resetBusy ? "重置中…" : "确认重置"}</span>
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            className="settings-btn settings-btn--ghost inline-flex items-center gap-1.5"
                            disabled={isReadOnly || mutating || imageAvoidOverrides === 0}
                            data-testid="project-config-reset-image-avoid"
                            onClick={() => setPendingResetScope("image-avoid")}
                          >
                            <RotateCcw aria-hidden size={13} />
                            <span>重置改写</span>
                          </button>
                        )}
                      </div>
                    </section>

                    <section
                      id="project-config-section-video"
                      className="settings-group"
                      aria-labelledby="pc-group-video-title"
                      data-testid="project-config-section-video"
                    >
                      <div className="settings-group__head">
                        <h2 id="pc-group-video-title" className="settings-group__title">视频规则</h2>
                        <p className="settings-group__desc">控制默认视频提示词限制与附带指令</p>
                      </div>
                      <label className="settings-field">
                        <span>默认风格限制</span>
                        <textarea
                          rows={3}
                          value={draft.videoStyleLimit}
                          placeholder="写实电影光影，禁止卡通化、闪切"
                          data-testid="project-config-video-style-limit"
                          className="field-textarea w-full text-sm"
                          onChange={(event) => updateDraft({ videoStyleLimit: event.target.value })}
                        />
                      </label>

                      <p className="settings-rules-hint" data-testid="project-config-video-prompt-only-hint">
                        以下开关写进视频生成提示词，不改后期剪辑
                      </p>

                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <label className="settings-enable__switch">
                          <input
                            type="checkbox"
                            checked={draft.videoNoMusic}
                            data-testid="project-config-video-no-music"
                            onChange={(event) => updateDraft({ videoNoMusic: event.target.checked })}
                          />
                          <span>无配乐</span>
                        </label>
                        <label className="settings-enable__switch">
                          <input
                            type="checkbox"
                            checked={draft.videoNoSubtitle}
                            data-testid="project-config-video-no-subtitle"
                            onChange={(event) => updateDraft({ videoNoSubtitle: event.target.checked })}
                          />
                          <span>无字幕</span>
                        </label>
                        <label className="settings-enable__switch">
                          <input
                            type="checkbox"
                            checked={draft.videoKeepAmbient}
                            data-testid="project-config-video-keep-ambient"
                            onChange={(event) => updateDraft({ videoKeepAmbient: event.target.checked })}
                          />
                          <span>保留环境声</span>
                        </label>
                        <label className="settings-enable__switch">
                          <input
                            type="checkbox"
                            checked={draft.videoIncludeSegDuration}
                            data-testid="project-config-video-seg-duration"
                            onChange={(event) => updateDraft({ videoIncludeSegDuration: event.target.checked })}
                          />
                          <span>附带分段时长</span>
                        </label>
                      </div>

                      <div
                        className="flex flex-wrap items-center justify-between gap-2"
                        data-testid="project-config-video-overrides-bar"
                      >
                        <span className="text-xs text-[var(--wb-ink)]" data-testid="project-config-video-override-count">
                          {videoStyleOverrides}/{totalShots} 镜已改写
                        </span>
                        {pendingResetScope === "video-style" ? (
                          <div className="flex items-center gap-2" data-testid="project-config-reset-video-confirm-box">
                            <button
                              type="button"
                              className="settings-btn settings-btn--ghost inline-flex items-center gap-1"
                              disabled={isReadOnly || mutating}
                              data-testid="project-config-reset-video-cancel"
                              onClick={() => setPendingResetScope(null)}
                            >
                              取消
                            </button>
                            <button
                              type="button"
                              className="settings-btn inline-flex items-center gap-1"
                              disabled={isReadOnly || mutating}
                              data-testid="project-config-reset-video-confirm"
                              onClick={() => void handleConfirmReset("video-style")}
                            >
                              <Check aria-hidden size={13} />
                              <span>{resetBusy ? "重置中…" : "确认重置"}</span>
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            className="settings-btn settings-btn--ghost inline-flex items-center gap-1.5"
                            disabled={isReadOnly || mutating || videoStyleOverrides === 0}
                            data-testid="project-config-reset-video-style"
                            onClick={() => setPendingResetScope("video-style")}
                          >
                            <RotateCcw aria-hidden size={13} />
                            <span>重置改写</span>
                          </button>
                        )}
                      </div>
                    </section>
                  </fieldset>
                )}

                {tab === "canvas" && (
                  <ProjectCanvasBindingPane
                    isReadOnly={isReadOnly}
                    onOpenAppSettings={() => navigate("app-settings", {}, { skipGuards: true })}
                  />
                )}

                {tab === "collab" && (
                  <CollabCenterPane
                    isReadOnly={isReadOnly}
                    onSyncingChange={handleCollabSyncingChange}
                    onPrimaryIdeUpdated={(nextIde) => {
                      if (mountedRef.current) {
                        setConfig((prev) => (prev ? { ...prev, ide: nextIde } : prev));
                      }
                    }}
                  />
                )}
              </div>
            </div>

            {error !== null && (
              <p className="settings-error" role="alert" data-testid="project-config-error">
                {error}
              </p>
            )}

            <footer className="shrink-0 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--wb-hairline)] px-4 py-3">
              <div className="min-h-[1.25rem] text-xs">
                {error === null && notice !== null ? (
                  <span className="text-[var(--wb-diff-added)]" role="status" data-testid="project-config-notice">
                    {notice}
                  </span>
                ) : hasUnsavedDraft ? (
                  <span className="text-[var(--wb-warn)]" role="status" data-testid="project-config-unsaved-hint">
                    有未保存的改动
                  </span>
                ) : null}
              </div>
              <div className="flex items-center gap-2">
                {!isReadOnly && hasUnsavedDraft && (
                  <button
                    type="button"
                    className="settings-btn settings-btn--ghost inline-flex items-center gap-1.5"
                    disabled={mutating}
                    onClick={() => {
                      if (!config) return;
                      setDraft(draftFromConfig(config));
                      setError(null);
                      setNotice(null);
                    }}
                    data-testid="project-config-discard"
                  >
                    <RotateCcw aria-hidden size={13} />
                    <span>放弃改动</span>
                  </button>
                )}
                <button
                  type="button"
                  className={hasUnsavedDraft && !isReadOnly ? "settings-btn settings-btn--primary inline-flex items-center gap-1.5" : "settings-btn inline-flex items-center gap-1.5"}
                  disabled={isReadOnly || mutating || !hasUnsavedDraft}
                  onClick={() => void handleSave()}
                  data-testid="project-config-save"
                >
                  <Save aria-hidden size={14} />
                  <span>{saving ? "保存中…" : "保存改动"}</span>
                </button>
                <button
                  type="button"
                  className="settings-btn settings-btn--ghost inline-flex items-center gap-1.5"
                  disabled={mutating}
                  onClick={handleRequestClose}
                  data-testid="project-config-footer-close"
                >
                  <X aria-hidden size={14} />
                  <span>关闭</span>
                </button>
              </div>
            </footer>
          </>
        )}
      </FocusTrapDialog>

      {closeConfirmOpen && (
        <div
          className="wb-modal-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !mutating) setCloseConfirmOpen(false);
          }}
        >
          <FocusTrapDialog
            label="有未保存的修改"
            onClose={() => {
              if (!mutating) setCloseConfirmOpen(false);
            }}
            className="wb-dialog"
            testId="project-config-close-confirm-dialog"
          >
            <h3>有未保存的修改</h3>
            <p>关闭后当前未保存的配置修改将丢失。</p>
            <div className="wb-dialog__actions">
              <button
                type="button"
                className="settings-btn settings-btn--ghost"
                disabled={mutating}
                onClick={() => setCloseConfirmOpen(false)}
                data-testid="project-config-close-continue"
              >
                继续编辑
              </button>
              <button
                type="button"
                className="settings-btn"
                disabled={mutating}
                onClick={() => {
                  setCloseConfirmOpen(false);
                  onClose();
                }}
                data-testid="project-config-close-discard"
              >
                放弃改动
              </button>
              <button
                type="button"
                className="settings-btn settings-btn--primary"
                disabled={isReadOnly || mutating}
                onClick={() => {
                  void handleSave().then((savedOk) => {
                    if (!mountedRef.current) return;
                    setCloseConfirmOpen(false);
                    if (savedOk) onClose();
                  });
                }}
                data-testid="project-config-close-save"
              >
                保存并关闭
              </button>
            </div>
          </FocusTrapDialog>
        </div>
      )}
    </div>
  );
}
