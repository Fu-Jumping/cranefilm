// 项目总览页：
// 1. 暗房概览横幅 hero-band：片名 + 「N 场 · Ns」轻标签 + 一句话梗概（铅笔图标直达改写），
//    右侧简洁四项 KPI（镜头 / 关键帧 / 视频 / 待处理），去除假满进度条与隐形占位条；
// 2. 统一项目体检与左上状态微标（无异常时低调收起；有过期/提醒时左上如实显示「N 项待核对」）；
// 3. main-split 双拼板：左「待处理」发丝线待办行，右「场次结构」场次树（已移除重复 7 步进度轴与重复「更多」菜单）。
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Check,
  ChevronRight,
  Clock,
  Image as ImageIcon,
  MapPin,
  Pencil,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  Video as VideoIcon,
  X,
} from "lucide-react";

import { ApiError, desktopClient } from "../lib/api-client.js";
import { FocusTrapDialog } from "../components/focus-trap-dialog.js";
import { USER_TEXT_ATTR, UserText } from "../components/user-text.js";
import { ExternalHandoffButton } from "../components/workspace/external-handoff-button.js";
import { ReadonlyBanner } from "../components/workspace/readonly-banner.js";
import {
  normalizeProjectRootForCompare,
  PROJECT_FILES_CHANGED_EVENT,
} from "../components/workspace/external-files-changed-banner.js";
import type { ProjectFilesChangedEvent } from "../lib/desktop.js";
import { useLocale } from "../lib/i18n.js";
import { formatTimestamp } from "../lib/task-format.js";
import {
  overviewGenerationClient,
  setGenerationHandoff,
  setSettingEntityHandoff,
  type AutoHealthCheckResult,
  type OverviewDashboardData,
  type OverviewFreshnessItem,
  type OverviewPromptLintItem,
  type OverviewSceneNode,
  type OverviewTodoItem,
} from "../lib/overview-generation-client.js";
import { navigate, type ProjectRoute, type RouteParams } from "../lib/router.js";
import { getOpenSummary, setOpenSummary, subscribeOpenSummary } from "../lib/session-store.js";
import { refreshShellStatus, useWriteMode } from "../lib/shell-status.js";

type TodoFilterKind = "all" | "proposal" | "media" | "sync";

const CN_NUMS = ["零", "一", "二", "三", "四", "五", "六", "七", "八", "九", "十"];

function diagnosticJumpLabel(route: string, shotId?: string): string | null {
  if (route === "images") return "去第 4 步";
  if (route === "videos") return "去第 5 步";
  if (route === "storyboard") return shotId ? "去镜头" : "去第 3 步";
  if (route === "settings") return "去第 2 步";
  if (route === "planning") return "去第 1 步";
  if (route === "production") return "去第 6 步";
  if (route === "publish") return "去第 7 步";
  if (route === "generation") return "去暗房";
  return null;
}

function summarizeDiagnostics(dashboard: OverviewDashboardData): {
  visible: boolean;
  errorCount: number;
  warningCount: number;
  staleCount: number;
  lintItems: OverviewPromptLintItem[];
  freshnessItems: OverviewFreshnessItem[];
} {
  const lint = dashboard.promptLintSummary;
  const fresh = dashboard.freshnessSummary;
  if (!lint && !fresh) {
    return { visible: false, errorCount: 0, warningCount: 0, staleCount: 0, lintItems: [], freshnessItems: [] };
  }
  return {
    visible: true,
    errorCount: lint?.errorCount ?? 0,
    warningCount: lint?.warningCount ?? 0,
    staleCount: fresh?.staleCount ?? 0,
    lintItems: lint?.items ?? [],
    freshnessItems: fresh?.items ?? [],
  };
}

function sceneTag(number: number): string {
  const n = Number(number);
  if (!Number.isFinite(n) || n <= 0) return "场次";
  if (n <= 10) return `第${CN_NUMS[n]}场`;
  return `第 ${n} 场`;
}

function formatSeconds(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "0s";
  const rounded = Math.round(seconds * 10) / 10;
  return `${rounded % 1 === 0 ? rounded : rounded.toFixed(1)}s`;
}

const WRITE_MODE_CN_LABELS: Record<string, string> = {
  readonly: "只读档",
  approval: "审批档",
  direct: "直写档",
};

function isCompactDiagViewport(): boolean {
  return typeof window !== "undefined" && (window.innerHeight <= 760 || window.innerWidth <= 980);
}

/** 待办语义标签：把聚合器三类 kind 细化为「改词 / 同步 / 选片 / 缺图 / 缺视频 / 画面」。 */
function todoTag(todo: OverviewTodoItem): { text: string; tone: "proposal" | "media" | "missing" | "sync" } {
  const route = todo.route;
  const tab = todo.params?.tab;
  if (todo.kind === "proposal" || route === "review") return { text: "改词", tone: "proposal" };
  if (todo.kind === "sync") return { text: "同步", tone: "sync" };
  if (route === "generation" && tab === "pick") return { text: "选片", tone: "media" };
  if (route === "images") return { text: "缺图", tone: "missing" };
  if (route === "videos") return { text: "缺视频", tone: "missing" };
  return { text: "画面", tone: "media" };
}

function todoActionLabel(todo: OverviewTodoItem): string {
  const route = todo.route;
  const tab = todo.params?.tab;
  if (todo.kind === "proposal" || route === "review") return "去审核";
  if (todo.kind === "sync") return "去复查";
  if (route === "generation" && tab === "pick") return "去选片";
  if (route === "generation") return "去处理";
  if (route === "images") return "去图片";
  if (route === "videos") return "去视频";
  return "去处理";
}

type ShotNode = OverviewSceneNode["shots"][number];

function mediaClass(status: ShotNode["kf"]): string {
  if (status === "ok") return "media-ico media-ico--ok";
  if (status === "pending") return "media-ico media-ico--pending";
  if (status === "sync") return "media-ico media-ico--sync";
  if (status === "skipped") return "media-ico media-ico--skipped";
  return "media-ico media-ico--todo";
}

function mediaLabel(kind: "kf" | "vid", status: ShotNode["kf"]): string {
  const prefix = kind === "kf" ? "关键帧" : "视频";
  if (status === "ok") return `${prefix}：已就绪`;
  if (status === "pending") return `${prefix}：待选定`;
  if (status === "sync") return `${prefix}：需同步`;
  if (status === "skipped") return `${prefix}：已跳过`;
  return `${prefix}：未生成`;
}

function navigateToTarget(route: string, params?: Record<string, string>, extra?: { shotId?: string; settingId?: string }): void {
  const startedRoot = getOpenSummary()?.projectRoot ?? "";
  if (route === "generation") {
    const tab = params?.tab === "tasks" ? "tasks" : "pick";
    const rawCat = params?.category;
    const category = rawCat === "setting" || rawCat === "keyframe" || rawCat === "video" || rawCat === "selected"
      ? rawCat
      : "all";
    const handoff = {
      tab,
      shotId: params?.shot ?? extra?.shotId,
      ...(params?.settingId || extra?.settingId ? { settingId: params?.settingId ?? extra?.settingId } : {}),
      ...(params?.taskId ? { taskId: params.taskId } : {}),
      ...(params?.entryKey ? { entryKey: params.entryKey } : {}),
      category,
    } as const;
    navigate("generation", {}, {
      onProceed: () => {
        if (!startedRoot || (getOpenSummary()?.projectRoot ?? "") === startedRoot) {
          setGenerationHandoff(handoff);
        }
      },
    });
    return;
  }
  if (route === "settings") {
    const targetSettingId = params?.view ?? params?.entityId ?? extra?.settingId;
    navigate("settings", {}, targetSettingId
      ? {
          onProceed: () => {
            if (!startedRoot || (getOpenSummary()?.projectRoot ?? "") === startedRoot) {
              setSettingEntityHandoff(targetSettingId);
            }
          },
        }
      : undefined);
    return;
  }
  const routeParams: RouteParams = {};
  if (params?.shot) routeParams.shot = params.shot;
  if (params?.proposal) routeParams.proposal = params.proposal;
  if (params?.batch) routeParams.batch = params.batch;
  if (params?.view === "preview" || params?.view === "delivery") routeParams.view = params.view;
  if (params?.tab) routeParams.tab = params.tab as RouteParams["tab"];
  if (params?.focus === "tasks") routeParams.focus = "tasks";
  navigate(route as ProjectRoute, Object.keys(routeParams).length > 0 ? routeParams : undefined);
}

export function OverviewPage() {
  const effectiveLocale = useLocale();
  const writeMode = useWriteMode();
  const summary = useSyncExternalStore(subscribeOpenSummary, getOpenSummary);
  const projectRoot = summary?.projectRoot ?? "";
  const rootRef = useRef(projectRoot);
  rootRef.current = projectRoot;

  const [dashboard, setDashboard] = useState<OverviewDashboardData | null>(null);
  const [health, setHealth] = useState<AutoHealthCheckResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [healthChecking, setHealthChecking] = useState(false);
  const [error, setError] = useState<{ code: string; message: string } | null>(null);
  const [todoFilter, setTodoFilter] = useState<TodoFilterKind>("all");
  const [expandedScenes, setExpandedScenes] = useState<Set<string>>(() => new Set());
  const [highlightedShotId, setHighlightedShotId] = useState<string | null>(null);
  const [healthDialogOpen, setHealthDialogOpen] = useState(false);
  const [diagExpanded, setDiagExpanded] = useState(false);
  const [compactViewport, setCompactViewport] = useState<boolean>(isCompactDiagViewport);
  const [compactDiagOpen, setCompactDiagOpen] = useState(false);

  useEffect(() => {
    const syncViewport = (): void => {
      setCompactViewport(isCompactDiagViewport());
    };
    syncViewport();
    window.addEventListener("resize", syncViewport);
    return () => window.removeEventListener("resize", syncViewport);
  }, []);

  const shotRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const healthBadgeRef = useRef<HTMLButtonElement | null>(null);
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const autoExpandedRef = useRef<string | null>(null);
  const prevRootRef = useRef(projectRoot);
  const loadSeqRef = useRef(0);
  const healthSeqRef = useRef(0);
  const nonSilentInFlightRef = useRef(false);
  const pendingSilentRefreshRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (prevRootRef.current === projectRoot) return;
    prevRootRef.current = projectRoot;
    loadSeqRef.current += 1;
    healthSeqRef.current += 1;
    nonSilentInFlightRef.current = false;
    pendingSilentRefreshRef.current = false;
    if (highlightTimerRef.current !== null) {
      clearTimeout(highlightTimerRef.current);
      highlightTimerRef.current = null;
    }
    autoExpandedRef.current = null;
    setDashboard(null);
    setHealth(null);
    setHealthDialogOpen(false);
    setDiagExpanded(false);
    setCompactDiagOpen(false);
    setTodoFilter("all");
    setError(null);
    setLoading(true);
    setRefreshing(false);
    setHealthChecking(false);
    setHighlightedShotId(null);
    setExpandedScenes(new Set());
  }, [projectRoot]);

  const loadAll = useCallback(async (withProjectRefresh = false, silent = false) => {
    const activeRoot = rootRef.current;
    if (silent && nonSilentInFlightRef.current) {
      pendingSilentRefreshRef.current = true;
      return;
    }
    const seq = ++loadSeqRef.current;
    if (!silent) {
      nonSilentInFlightRef.current = true;
      setError(null);
      setLoading(true);
    }
    if (withProjectRefresh) setRefreshing(true);
    try {
      if (withProjectRefresh) {
        try {
          const refreshed = await desktopClient.refreshProject();
          if (!mountedRef.current || seq !== loadSeqRef.current || rootRef.current !== activeRoot) return;
          setOpenSummary(refreshed);
        } catch (refreshError: unknown) {
          if (refreshError instanceof ApiError && refreshError.code === "not-open") throw refreshError;
        }
        if (!mountedRef.current || seq !== loadSeqRef.current || rootRef.current !== activeRoot) return;
      }
      if (!silent) {
        const healthSeq = ++healthSeqRef.current;
        setHealthChecking(true);
        void overviewGenerationClient
          .runAutoHealthCheck()
          .then((healthData) => {
            if (!mountedRef.current || healthSeq !== healthSeqRef.current || rootRef.current !== activeRoot) return;
            if (healthData !== null) {
              setHealth(healthData);
            }
          })
          .catch((healthError: unknown) => {
            if (!mountedRef.current || healthSeq !== healthSeqRef.current || rootRef.current !== activeRoot) return;
            if (healthError instanceof ApiError && healthError.code === "not-open") {
              navigate("open");
            }
          })
          .finally(() => {
            if (mountedRef.current && healthSeq === healthSeqRef.current && rootRef.current === activeRoot) {
              setHealthChecking(false);
            }
          });
      }
      const dashboardData = await overviewGenerationClient.getOverviewDashboard();
      if (!mountedRef.current || seq !== loadSeqRef.current || rootRef.current !== activeRoot) return;
      setDashboard(dashboardData);
      const contextKey = `${activeRoot}::${dashboardData.projectName}`;
      if (autoExpandedRef.current !== contextKey) {
        autoExpandedRef.current = contextKey;
        // 对齐原型：默认只展开前两场，其余收起。
        setExpandedScenes(new Set(dashboardData.scenes.slice(0, 2).map((scene) => scene.sceneId)));
      }
      if (!silent) {
        void refreshShellStatus();
      }
    } catch (caught: unknown) {
      if (!mountedRef.current || seq !== loadSeqRef.current || rootRef.current !== activeRoot) return;
      if (caught instanceof ApiError && caught.code === "not-open") {
        navigate("open");
        return;
      }
      if (!silent) {
        setError({
          code: caught instanceof ApiError ? caught.code : "overview-failed",
          message: caught instanceof Error ? caught.message : String(caught),
        });
      }
    } finally {
      if (!silent && seq === loadSeqRef.current && rootRef.current === activeRoot) {
        nonSilentInFlightRef.current = false;
      }
      if (mountedRef.current && seq === loadSeqRef.current && rootRef.current === activeRoot) {
        setLoading(false);
        setRefreshing(false);
        if (!silent && pendingSilentRefreshRef.current) {
          pendingSilentRefreshRef.current = false;
          void loadAll(false, true);
        }
      }
    }
  }, []);

  useEffect(() => {
    void loadAll(false);
    // app.tsx 已订阅 avw:project-config-updated 并执行 refreshProject，此处仅重拉总览与体检避免重复刷新。
    const onConfigUpdated = () => {
      void loadAll(false);
    };
    const onProjectFilesChanged = (rawEvent: Event) => {
      const detail = (rawEvent as CustomEvent<ProjectFilesChangedEvent | undefined>).detail;
      const activeRoot = rootRef.current;
      if (!detail || !activeRoot || !detail.projectRoot) return;
      if (normalizeProjectRootForCompare(detail.projectRoot) !== normalizeProjectRootForCompare(activeRoot)) return;
      void loadAll(false, true);
    };
    window.addEventListener("avw:project-config-updated", onConfigUpdated);
    window.addEventListener(PROJECT_FILES_CHANGED_EVENT, onProjectFilesChanged);
    return () => {
      window.removeEventListener("avw:project-config-updated", onConfigUpdated);
      window.removeEventListener(PROJECT_FILES_CHANGED_EVENT, onProjectFilesChanged);
      if (highlightTimerRef.current !== null) clearTimeout(highlightTimerRef.current);
    };
  }, [loadAll, projectRoot]);

  const filteredTodos = useMemo(() => {
    const items = dashboard?.todos ?? [];
    if (todoFilter === "all") return items;
    return items.filter((item) => item.kind === todoFilter);
  }, [dashboard, todoFilter]);

  const handleToggleScene = (sceneId: string): void => {
    setExpandedScenes((prev) => {
      const next = new Set(prev);
      if (next.has(sceneId)) next.delete(sceneId);
      else next.add(sceneId);
      return next;
    });
  };

  const handleExpandAll = (): void => {
    if (!dashboard) return;
    setExpandedScenes(new Set(dashboard.scenes.map((scene) => scene.sceneId)));
  };

  const handleCollapseAll = (): void => {
    setExpandedScenes(new Set());
  };

  const handleLocateTodo = (todo: OverviewTodoItem): void => {
    let targetSceneId = todo.sceneId ?? null;
    if (targetSceneId === null && todo.shotId && dashboard) {
      const matched = dashboard.scenes.find((scene) => scene.shots.some((shot) => shot.shotId === todo.shotId));
      targetSceneId = matched?.sceneId ?? null;
    }
    if (targetSceneId !== null) {
      const scene = targetSceneId;
      setExpandedScenes((prev) => {
        if (prev.has(scene)) return prev;
        const next = new Set(prev);
        next.add(scene);
        return next;
      });
    }
    setHighlightedShotId(todo.shotId ?? null);
    if (highlightTimerRef.current !== null) clearTimeout(highlightTimerRef.current);
    highlightTimerRef.current = setTimeout(() => setHighlightedShotId(null), 2200);
    requestAnimationFrame(() => {
      const node = todo.shotId ? shotRefs.current.get(todo.shotId) : undefined;
      node?.scrollIntoView?.({ block: "center", behavior: "smooth" });
    });
  };

  if (loading && dashboard === null) {
    return (
      <section className="pg-overview" data-testid="overview-page">
        <div className="ws-toolbar">
          <div className="ws-toolbar-left" />
          <div className="ws-toolbar-right">
            <div className="nav-step-cluster">
              <button type="button" className="btn btn-icon" aria-label="刷新" title="刷新" disabled>
                <RefreshCw size={15} />
              </button>
            </div>
          </div>
        </div>
        <div className="overview-main">
          <section className="hero-band" aria-label="项目概况">
            <div className="hero-left">
              <div className="hero-title-line">
                <h1 className="hero-title">项目总览</h1>
              </div>
              <div className="hero-logline-wrap">
                <p className="hero-logline hero-logline--empty" role="status">
                  加载中…
                </p>
              </div>
            </div>
          </section>
        </div>
      </section>
    );
  }

  if (error !== null && dashboard === null) {
    return (
      <section className="pg-overview" data-testid="overview-page">
        <div className="ws-toolbar">
          <div className="ws-toolbar-left" />
          <div className="ws-toolbar-right">
            <button type="button" className="btn btn-sm btn-soft" onClick={() => navigate("open")}>
              切换项目
            </button>
          </div>
        </div>
        <div className="overview-main">
          <section className="hero-band" aria-label="项目概况" data-testid="overview-error">
            <div className="hero-left">
              <div className="hero-title-line">
                <h1 className="hero-title">无法读取总览</h1>
              </div>
              <div className="hero-logline-wrap" role="alert">
                <p className="hero-logline">{error.message}</p>
              </div>
              <div>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  data-testid="overview-retry"
                  onClick={() => void loadAll(false)}
                >
                  <RefreshCw size={13} />
                  重试
                </button>
              </div>
            </div>
          </section>
        </div>
      </section>
    );
  }

  if (dashboard === null) return null;

  const kfPct = dashboard.keyframes.total > 0 ? Math.round((dashboard.keyframes.ready / dashboard.keyframes.total) * 100) : 0;
  const vidPct = dashboard.videos.total > 0 ? Math.round((dashboard.videos.ready / dashboard.videos.total) * 100) : 0;
  const hasTodos = dashboard.todos.length > 0;
  const logline = dashboard.logline.trim();
  const diag = summarizeDiagnostics(dashboard);
  const diagTotal = diag.errorCount + diag.warningCount + diag.staleCount;
  const badgeToneClass =
    health !== null && (health.status === "attention" || diagTotal > 0)
      ? "is-attention"
      : health?.status === "fixed"
        ? "is-fixed"
        : "";
  const badgeText =
    health === null
      ? ""
      : health.status === "ok" && diagTotal > 0
        ? `${diagTotal} 项待核对`
        : health.summaryText;
  const nextCtaLabel = dashboard.nextAction.label.trim().length > 0
    ? `继续：${dashboard.nextAction.label}`
    : "继续";
  const allDiagRows: Array<
    | { kind: "lint"; key: string; item: OverviewPromptLintItem }
    | { kind: "fresh"; key: string; item: OverviewFreshnessItem }
  > = [
    ...diag.lintItems.map((item, idx) => ({ kind: "lint" as const, key: `lint-${item.code}-${idx}`, item })),
    ...diag.freshnessItems.map((item, idx) => ({ kind: "fresh" as const, key: `fresh-${idx}`, item })),
  ];
  const visibleDiagRows = diagExpanded ? allDiagRows : allDiagRows.slice(0, 3);
  const hiddenDiagCount = Math.max(0, allDiagRows.length - visibleDiagRows.length);

  const diagCompactCollapsed = compactViewport && diagTotal > 0 && !compactDiagOpen;
  const diagPanelCompact = diagTotal === 0 || diagCompactCollapsed;

  return (
    <section className="pg-overview" data-testid="overview-page">
      <div className="ws-toolbar">
        <div className="ws-toolbar-left">
          {health !== null && (
            <button
              ref={healthBadgeRef}
              type="button"
              className={`health-micro-badge ${badgeToneClass}`}
              data-testid="overview-health-badge"
              onClick={() => setHealthDialogOpen(true)}
              title="查看自检明细"
            >
              <span className="dot" aria-hidden="true" />
              <span>{badgeText}</span>
            </button>
          )}
        </div>
        <div className="ws-toolbar-right">
          <div className="nav-step-cluster">
            <button
              type="button"
              className="btn btn-icon"
              data-testid="overview-refresh"
              aria-label="刷新"
              title="刷新"
              disabled={refreshing}
              onClick={() => void loadAll(true)}
            >
              <RefreshCw size={15} />
            </button>
          </div>
          <ExternalHandoffButton target="overview" testId="overview-handoff-btn" />
          <button
            type="button"
            className="btn btn-primary"
            data-testid="overview-next-cta"
            title={nextCtaLabel}
            onClick={() => navigateToTarget(dashboard.nextAction.route, dashboard.nextAction.params)}
          >
            <span>{nextCtaLabel}</span>
            <ArrowRight size={13} />
          </button>
        </div>
      </div>

      <div className="overview-main">
        {writeMode === "readonly" && <ReadonlyBanner canExport={false} testId="overview-readonly-banner" />}
        {error !== null && (
          <div
            role="alert"
            data-testid="overview-inline-error"
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "12px",
              padding: "8px 12px",
              marginBottom: "12px",
              borderRadius: "8px",
              border: "1px solid color-mix(in oklab, var(--wb-danger) 44%, transparent)",
              background: "var(--wb-danger-wash)",
              color: "var(--wb-danger)",
              fontSize: "13px",
            }}
          >
            <span style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}>
              <AlertTriangle size={14} aria-hidden />
              <span>{error.message}</span>
            </span>
            <div style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
              <button
                type="button"
                className="btn btn-sm btn-soft"
                data-testid="overview-inline-retry"
                onClick={() => void loadAll(false)}
              >
                <RefreshCw size={12} aria-hidden />
                <span>重试</span>
              </button>
              <button
                type="button"
                className="btn btn-icon-sm"
                aria-label="关闭错误提示"
                data-testid="overview-inline-error-dismiss"
                onClick={() => setError(null)}
              >
                <X size={13} aria-hidden />
              </button>
            </div>
          </div>
        )}
        <section className="hero-band" aria-label="项目概况" data-testid="overview-hero">
          <div className="hero-left">
            <div className="hero-title-line">
              <UserText as="h1" className="hero-title" data-testid="overview-project-name">
                {dashboard.projectName}
              </UserText>
              <span className="scale-pill" data-testid="overview-hero-spec">
                {dashboard.sceneCount === 0 ? (
                  "0 场"
                ) : (
                  <span className="meta-pair">
                    <span>{dashboard.sceneCount} 场</span>
                    <span>{formatSeconds(dashboard.totalDurationSec)}</span>
                  </span>
                )}
              </span>
            </div>
            <div className="hero-logline-wrap">
              <p
                className={`hero-logline ${logline.length === 0 ? "hero-logline--empty" : ""}`}
                data-testid="overview-logline"
              >
                {logline.length > 0 ? <UserText>{logline}</UserText> : "暂无梗概"}
              </p>
              {logline.length > 0 ? (
                <button
                  type="button"
                  className="btn btn-icon-sm logline-edit-btn"
                  aria-label="编辑梗概"
                  title="编辑梗概"
                  data-testid="overview-edit-planning"
                  onClick={() => navigate("planning")}
                >
                  <Pencil size={12} />
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn-sm btn-soft"
                  data-testid="overview-fill-planning"
                  onClick={() => navigate("planning")}
                >
                  填写
                </button>
              )}
            </div>
          </div>

          <div className="kpi-strip" aria-label="关键指标">
            <div className="kpi-item" data-testid="overview-kpi-shots">
              <span className="kpi-lbl">镜头</span>
              <span className="kpi-val">{dashboard.shotCount}</span>
            </div>
            <div className="kpi-item" data-testid="overview-kpi-kf">
              <span className="kpi-lbl">关键帧</span>
              <span className="kpi-val">
                {dashboard.keyframes.total === 0 ? (
                  "0"
                ) : (
                  <>
                    {dashboard.keyframes.ready}
                    <span className="kpi-denom">/{dashboard.keyframes.total}</span>
                  </>
                )}
              </span>
              <div className="kpi-bar">
                <div
                  className="kpi-bar-fill kpi-bar-fill--green"
                  style={{ inlineSize: `${kfPct}%`, display: kfPct === 0 ? "none" : "block" }}
                />
              </div>
            </div>
            <div className="kpi-item" data-testid="overview-kpi-vid">
              <span className="kpi-lbl">视频</span>
              <span className="kpi-val">
                {dashboard.videos.total === 0 ? (
                  "0"
                ) : (
                  <>
                    {dashboard.videos.ready}
                    <span className="kpi-denom">/{dashboard.videos.total}</span>
                  </>
                )}
              </span>
              <div className="kpi-bar">
                <div
                  className="kpi-bar-fill kpi-bar-fill--cyan"
                  style={{ inlineSize: `${vidPct}%`, display: vidPct === 0 ? "none" : "block" }}
                />
              </div>
            </div>
            <div className="kpi-item" data-testid="overview-kpi-todos">
              <span className="kpi-lbl">待处理</span>
              <span className={`kpi-val ${hasTodos ? "kpi-val--warn" : dashboard.shotCount > 0 ? "kpi-val--ok" : ""}`}>
                {dashboard.todos.length}
              </span>
            </div>
          </div>
        </section>

        {diag.visible && (
          <section
            className={`diag-band ${diagPanelCompact ? "diag-band--compact" : ""}`}
            aria-label="项目体检"
            data-testid="overview-diagnostics-panel"
          >
            <div className="diag-band__head">
              <div className="diag-band__title-wrap">
                {diagTotal === 0 ? (
                  <ShieldCheck size={15} className="diag-ico diag-ico--ok" aria-hidden="true" />
                ) : (
                  <AlertTriangle size={15} className="diag-ico diag-ico--warn" aria-hidden="true" />
                )}
                <h2 className="diag-band__title">项目体检</h2>
                {diagTotal > 0 ? (
                  <span className="diag-band__counts" data-testid="overview-diagnostics-counts">
                    {`错误 ${diag.errorCount} · 提醒 ${diag.warningCount} · 过期 ${diag.staleCount}`}
                  </span>
                ) : (
                  <span className="diag-band__counts">无待核对提醒</span>
                )}
              </div>
              <div className="diag-band__actions">
                {compactViewport && diagTotal > 0 && (
                  <button
                    type="button"
                    className="btn btn-sm btn-soft diag-compact-toggle"
                    data-testid="overview-diagnostics-compact-toggle"
                    aria-expanded={compactDiagOpen}
                    onClick={() => setCompactDiagOpen((prev) => !prev)}
                  >
                    {compactDiagOpen ? "收起明细" : `查看明细（${diagTotal}）`}
                  </button>
                )}
                {dashboard.workflowProfile && (
                  <button
                    type="button"
                    className="diag-band__mode"
                    aria-label="修改流程与关键帧策略"
                    title="修改流程与关键帧策略"
                    data-testid="overview-workflow-summary"
                    onClick={() => navigate("project-config", { tab: "specs" })}
                  >
                    <SlidersHorizontal size={12} aria-hidden="true" />
                    <span>
                      {dashboard.workflowProfile === "agile" ? "敏捷模式" : "标准模式"}
                      {dashboard.keyframeMode === "skip"
                        ? " · 跳过关键帧"
                        : dashboard.keyframeMode === "on_demand"
                          ? " · 按需关键帧"
                          : " · 全关键帧"}
                      {dashboard.maxShotSeconds ? ` · 单镜上限 ${dashboard.maxShotSeconds}s` : ""}
                    </span>
                  </button>
                )}
              </div>
            </div>
            {diagTotal > 0 && !diagCompactCollapsed && (
              <div className="diag-list" data-testid="overview-diagnostics-list">
                {visibleDiagRows.map((row) => {
                  const jumpLabel = diagnosticJumpLabel(row.item.route, row.item.shotId);
                  if (row.kind === "lint") {
                    const item = row.item;
                    return (
                      <div
                        key={row.key}
                        className={`diag-row diag-row--${item.severity}`}
                        data-testid="overview-diagnostic-lint-item"
                      >
                        <span className={`diag-badge diag-badge--${item.severity}`}>
                          {item.severity === "error" ? "错误" : "提醒"}
                        </span>
                        <div className="diag-row__body">
                          <strong className="diag-row__target">{item.targetLabel ?? "提示词文档"}</strong>
                          <span className="diag-row__msg">{item.message}</span>
                        </div>
                        {jumpLabel !== null && (
                          <button
                            type="button"
                            className="btn btn-soft btn-sm diag-jump-btn"
                            data-testid="overview-diagnostic-jump"
                            onClick={() => navigateToTarget(item.route, item.params, { shotId: item.shotId })}
                          >
                            {jumpLabel}
                            <ArrowRight size={12} aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    );
                  }
                  const item = row.item;
                  return (
                    <div
                      key={row.key}
                      className="diag-row diag-row--stale"
                      data-testid="overview-diagnostic-freshness-item"
                    >
                      <span className="diag-badge diag-badge--stale">
                        <Clock size={11} aria-hidden="true" />
                        过期
                      </span>
                      <div className="diag-row__body">
                        <strong className="diag-row__target">{item.targetLabel ?? "下游文档"}</strong>
                        <span className="diag-row__msg">{item.reason}</span>
                      </div>
                      {jumpLabel !== null && (
                        <button
                          type="button"
                          className="btn btn-soft btn-sm diag-jump-btn"
                          data-testid="overview-diagnostic-jump"
                          onClick={() => navigateToTarget(item.route, item.params, { shotId: item.shotId })}
                        >
                          {jumpLabel}
                          <ArrowRight size={12} aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  );
                })}
                {allDiagRows.length > 3 && (
                  <button
                    type="button"
                    className="btn btn-sm btn-soft diag-toggle-more"
                    data-testid="overview-diagnostics-toggle"
                    onClick={() => setDiagExpanded((prev) => !prev)}
                  >
                    {diagExpanded ? "收起明细" : `展开其余 ${hiddenDiagCount} 项`}
                  </button>
                )}
              </div>
            )}
          </section>
        )}

        <div className="main-split">
          <section className="pane-left" aria-label="待处理">
            <div className="pane-head">
              <h2 className="pane-title">
                待处理
                <span
                  className={`count-pill ${dashboard.todos.length === 0 ? "count-pill--clean" : ""}`}
                  data-testid="overview-todo-count"
                >
                  {dashboard.todos.length === 0 ? <Check size={11} strokeWidth={2.8} /> : dashboard.todos.length}
                </span>
              </h2>
              <div
                className="anchor-tabs anchor-tabs--todo"
                role="tablist"
                aria-label="筛选待处理"
                hidden={dashboard.todos.length === 0}
              >
                {(
                  [
                    ["all", "全部"],
                    ["proposal", "改词"],
                    ["media", "画面"],
                    ["sync", "同步"],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    role="tab"
                    className="anchor-tab"
                    data-filter={key}
                    aria-selected={todoFilter === key}
                    data-testid={`overview-todo-filter-${key}`}
                    onClick={() => setTodoFilter(key)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <div className="pane-scroll" data-testid="overview-todo-list">
              {dashboard.todos.length === 0 ? (
                dashboard.shotCount === 0 ? (
                  <div className="empty-guide">
                    <span>暂无分镜</span>
                    <button type="button" className="btn btn-soft btn-sm" onClick={() => navigate("planning")}>
                      开始
                    </button>
                  </div>
                ) : (
                  <div className="clean-state">
                    <Check size={15} strokeWidth={2.4} />
                    <span>全部就绪</span>
                  </div>
                )
              ) : filteredTodos.length === 0 ? (
                <div className="empty-guide">暂无</div>
              ) : (
                <ul className="todo-list">
                  {filteredTodos.map((todo) => {
                    const tag = todoTag(todo);
                    return (
                      <li key={todo.id} className="todo-row" data-testid="overview-todo-item">
                        <span className={`tag-kind tag-kind--${tag.tone}`}>
                          <span className="tag-kind__dot" aria-hidden="true" />
                          <span>{tag.text}</span>
                        </span>
                        <div className="todo-main">
                          <div className="todo-subject">
                            <span className="todo-name">{todo.title}</span>
                          </div>
                          <div className="todo-meta">
                            {todo.summary ? <span className="todo-brief">{todo.summary}</span> : null}
                            {todo.shotId ? (
                              <button
                                type="button"
                                className="locate-chip"
                                title="定位到场次结构"
                                data-testid={`todo-locate-${todo.id}`}
                                onClick={() => handleLocateTodo(todo)}
                              >
                                <MapPin size={11} />
                                <span>{todo.locateLabel ?? "定位"}</span>
                              </button>
                            ) : null}
                          </div>
                        </div>
                        <button
                          type="button"
                          className="btn btn-sm btn-soft todo-act"
                          data-testid={`todo-go-${todo.id}`}
                          onClick={() => navigateToTarget(todo.route, todo.params, { shotId: todo.shotId, settingId: todo.settingId })}
                        >
                          {todoActionLabel(todo)}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </section>

          <section className="pane-right" aria-label="场次结构">
            <div className="pane-head">
              <h2 className="pane-title">
                场次结构
                <span className="count-sub" data-testid="overview-scene-count">
                  {dashboard.scenes.length === 0 ? "0 场" : `${dashboard.sceneCount} 场`}
                </span>
              </h2>
              <div className="nav-step-cluster" hidden={dashboard.scenes.length === 0}>
                <button
                  type="button"
                  className="btn btn-icon-sm"
                  aria-label="全部展开"
                  title="展开全部场次"
                  data-testid="overview-toggle-all-scenes"
                  onClick={handleExpandAll}
                >
                  <ChevronRight size={13} style={{ transform: "rotate(90deg)" }} />
                </button>
                <button
                  type="button"
                  className="btn btn-icon-sm"
                  aria-label="全部收起"
                  title="收起全部场次"
                  data-testid="overview-collapse-all-scenes"
                  onClick={handleCollapseAll}
                >
                  <ChevronRight size={13} style={{ transform: "rotate(-90deg)" }} />
                </button>
              </div>
            </div>
            <div className="pane-scroll" data-testid="overview-scene-tree">
              {dashboard.scenes.length === 0 ? (
                <div className="empty-guide">
                  <span>暂无场次</span>
                  <button type="button" className="btn btn-soft btn-sm" onClick={() => navigate("storyboard")}>
                    建分镜
                  </button>
                </div>
              ) : (
                <div className="scene-list">
                  {dashboard.scenes.map((scene: OverviewSceneNode) => {
                    const total = scene.shots.length;
                    const pct = Number.isFinite(scene.readyPct)
                      ? scene.readyPct
                      : total === 0
                        ? 0
                        : Math.round((scene.readyUnits / (total * 2)) * 100);
                    const expanded = expandedScenes.has(scene.sceneId);
                    return (
                      <div
                        key={scene.sceneId}
                        className={`scene-group${expanded ? "" : " is-collapsed"}`}
                        data-scene-id={scene.sceneId}
                        data-testid={`overview-scene-${scene.sceneId}`}
                      >
                        <button
                          type="button"
                          className="scene-head"
                          aria-expanded={expanded}
                          data-testid={`overview-scene-toggle-${scene.sceneId}`}
                          onClick={() => handleToggleScene(scene.sceneId)}
                        >
                          <ChevronRight className="scene-chevron" size={13} />
                          <span className="scene-tag">{sceneTag(scene.number)}</span>
                          <UserText as="span" className="scene-name">{scene.title}</UserText>
                          <span className="scene-right">
                            {pct > 0 && (
                              <span className="mini-progress" title={`就绪度 ${pct}%`}>
                                <span className="mini-progress__fill" style={{ inlineSize: `${pct}%` }} />
                              </span>
                            )}
                            <span className="scene-count">{total} 镜</span>
                          </span>
                        </button>
                        <div className="scene-shots" {...(expanded ? {} : { inert: true })}>
                          {scene.shots.map((shot) => (
                            <div
                              key={shot.shotId}
                              ref={(node) => {
                                if (node) shotRefs.current.set(shot.shotId, node);
                                else shotRefs.current.delete(shot.shotId);
                              }}
                              className={`shot-row${highlightedShotId === shot.shotId ? " is-highlighted" : ""}`}
                              data-shot-id={shot.shotId}
                              data-testid={`overview-shot-${shot.shotId}`}
                            >
                              <button
                                type="button"
                                className="shot-main-btn"
                                title={shot.name}
                                {...USER_TEXT_ATTR}
                                onClick={() => navigate("storyboard", { shot: shot.shotId })}
                              >
                                <span className="shot-num">{shot.shotNumberLabel ?? shot.number}</span>
                                <span className="shot-name">{shot.name}</span>
                                <span className="shot-dur">{shot.durationSec > 0 ? formatSeconds(shot.durationSec) : "-"}</span>
                              </button>
                              <span className="shot-icons">
                                <span
                                  className={mediaClass(shot.kf)}
                                  title={mediaLabel("kf", shot.kf)}
                                  aria-label={mediaLabel("kf", shot.kf)}
                                  data-testid={`shot-kf-lamp-${shot.shotId}`}
                                >
                                  <ImageIcon size={13} />
                                </span>
                                <span
                                  className={mediaClass(shot.vid)}
                                  title={mediaLabel("vid", shot.vid)}
                                  aria-label={mediaLabel("vid", shot.vid)}
                                  data-testid={`shot-vid-lamp-${shot.shotId}`}
                                >
                                  <VideoIcon size={13} />
                                </span>
                              </span>
                              <button
                                type="button"
                                className="btn btn-icon-sm shot-go-btn"
                                aria-label={`进入 ${shot.name}`}
                                title="分镜详情"
                                onClick={() => navigate("storyboard", { shot: shot.shotId })}
                              >
                                <ArrowRight size={12} />
                              </button>
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </section>
        </div>
      </div>

      {healthDialogOpen && health !== null && (
        <div
          className="wb-modal-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setHealthDialogOpen(false);
          }}
          data-testid="overview-health-dialog"
          role="presentation"
        >
          <FocusTrapDialog
            label="项目体检明细"
            onClose={() => setHealthDialogOpen(false)}
            returnFocusRef={healthBadgeRef}
            className="wb-dialog"
          >
            <div className="wb-dialog-head">
              <h2 className="wb-dialog-title">项目体检明细</h2>
              <button type="button" className="btn btn-icon-sm" aria-label="关闭体检明细" onClick={() => setHealthDialogOpen(false)}>
                <X size={13} aria-hidden />
              </button>
            </div>
            <div className="wb-dialog-body">
              <p className="ws-muted" data-testid="overview-health-meta">
                {health.checkedAt ? formatTimestamp(health.checkedAt, effectiveLocale) : ""} · {WRITE_MODE_CN_LABELS[health.writeMode] ?? health.writeMode} · {badgeText}
              </p>
              {diagTotal > 0 && (
                <div>
                  <p className="field-label">时效与提示词提醒</p>
                  <p className="ws-muted">
                    {`另有 ${diagTotal} 项待核对提醒（错误 ${diag.errorCount} · 提醒 ${diag.warningCount} · 过期 ${diag.staleCount}），详见项目体检面板。`}
                  </p>
                </div>
              )}
              {health.details.autoFixedItems.length > 0 && (
                <div>
                  <p className="field-label">已自动补齐</p>
                  {health.details.autoFixedItems.map((item, idx) => (
                    <p key={idx} className="ws-muted">· {item}</p>
                  ))}
                  {health.details.snapshotRelPath ? <p className="ws-subtle">修复前已本地备份</p> : null}
                </div>
              )}
              {health.details.warnings.length > 0 && (
                <div>
                  <p className="field-label">提醒事项</p>
                  {health.details.warnings.map((item, idx) => (
                    <p key={idx} className="ws-muted">· {item}</p>
                  ))}
                </div>
              )}
              {health.details.issues.length > 0 ? (
                <div>
                  <p className="field-label">待核查（{health.details.issues.length}）</p>
                  {health.details.issues.map((issue, idx) => (
                    <p key={idx} className="ws-muted">
                      · {issue.message}
                      {issue.path ? `（${issue.path}）` : ""}
                    </p>
                  ))}
                </div>
              ) : (
                <div>
                  <p className="field-label">无结构冲突</p>
                </div>
              )}
            </div>
            <div className="wb-dialog-foot">
              <button type="button" className="btn btn-sm" disabled={refreshing || healthChecking} onClick={() => void loadAll(true)}>
                <RefreshCw size={13} />
                {refreshing || healthChecking ? "检查中…" : "重检"}
              </button>
              <button type="button" className="btn btn-primary btn-sm" onClick={() => setHealthDialogOpen(false)}>
                关闭
              </button>
            </div>
          </FocusTrapDialog>
        </div>
      )}
    </section>
  );
}
