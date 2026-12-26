// 全局快捷命令面板（Ctrl+K / Cmd+K）：
// 模糊筛选并直达 7 个步骤、四大中心、场次镜头、最近项目、项目配置、应用设置与深浅色主题切换。
// 严格遵守中文输入法合成态守卫（isImeComposing）；已有其他弹窗打开时不抢键；Esc 关闭并还回焦点。
import {
  Clapperboard,
  FolderOpen,
  LayoutDashboard,
  Moon,
  Search,
  Settings,
  SlidersHorizontal,
  Sun,
  X,
  type LucideIcon,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import { desktopClient } from "../lib/api-client.js";
import { hasOpenModalDialog, isImeComposing } from "../lib/keyboard-guards.js";
import { getRecentProjects, subscribeRecentProjects } from "../lib/recent-projects.js";
import { navigate, requestWorkspaceNavigation } from "../lib/router.js";
import { getOpenSummary, setOpenSummary, subscribeOpenSummary } from "../lib/session-store.js";
import { applyDocumentTheme } from "../lib/theme.js";
import { resetNavigationMemory, stepLinks } from "./project-navigation.js";

export const OPEN_COMMAND_PALETTE_EVENT = "avw:open-command-palette";

interface PaletteItem {
  id: string;
  group: string;
  title: string;
  subtitle?: string;
  hint?: string;
  keywords: string;
  icon: LucideIcon;
  action: () => void | Promise<void>;
}

function readTheme(): "dark" | "light" {
  if (typeof document === "undefined") return "dark";
  return document.documentElement.dataset.theme === "light" ? "light" : "dark";
}

function fuzzyMatch(item: PaletteItem, rawQuery: string): boolean {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return true;
  const tokens = q.split(/\s+/u).filter(Boolean);
  const haystack = `${item.title} ${item.subtitle ?? ""} ${item.group} ${item.keywords}`.toLowerCase();
  return tokens.every((token) => haystack.includes(token));
}

export function CommandPalette() {
  const summary = useSyncExternalStore(subscribeOpenSummary, getOpenSummary);
  const recent = useSyncExternalStore(subscribeRecentProjects, getRecentProjects);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [openingRoot, setOpeningRoot] = useState<string | null>(null);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const openingRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const closePalette = useCallback(() => {
    setOpen(false);
    setQuery("");
    setActiveIndex(0);
    setError(null);
    const prev = returnFocusRef.current;
    returnFocusRef.current = null;
    if (prev && prev.isConnected) {
      requestAnimationFrame(() => prev.focus());
    }
  }, []);

  const openPalette = useCallback(() => {
    if (hasOpenModalDialog()) return;
    returnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setQuery("");
    setActiveIndex(0);
    setError(null);
    setOpen(true);
  }, []);

  useEffect(() => {
    const onGlobalKeyDown = (event: KeyboardEvent): void => {
      if (isImeComposing(event)) return;
      if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "k") {
        if (open) {
          event.preventDefault();
          closePalette();
        } else if (!hasOpenModalDialog()) {
          event.preventDefault();
          openPalette();
        }
        return;
      }
      if (open && event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        closePalette();
      }
    };
    const onCustomOpen = (): void => {
      if (!open) openPalette();
    };
    window.addEventListener("keydown", onGlobalKeyDown);
    window.addEventListener(OPEN_COMMAND_PALETTE_EVENT, onCustomOpen);
    return () => {
      window.removeEventListener("keydown", onGlobalKeyDown);
      window.removeEventListener(OPEN_COMMAND_PALETTE_EVENT, onCustomOpen);
    };
  }, [closePalette, open, openPalette]);

  useEffect(() => {
    if (!open) return;
    requestAnimationFrame(() => inputRef.current?.focus());
  }, [open]);

  const openRecentProject = useCallback(
    (projectRoot: string) => {
      if (openingRef.current) return;
      if (summary?.projectRoot === projectRoot) {
        closePalette();
        navigate("overview");
        return;
      }
      setError(null);
      const immediate = requestWorkspaceNavigation(() => {
        openingRef.current = true;
        setOpeningRoot(projectRoot);
        void (async () => {
          try {
            const opened = await desktopClient.openProject(projectRoot);
            if (!mountedRef.current) return;
            resetNavigationMemory();
            closePalette();
            navigate("overview", {}, { skipGuards: true });
            setOpenSummary(opened);
          } catch (cause: unknown) {
            if (!mountedRef.current) return;
            setError(cause instanceof Error ? cause.message : String(cause));
          } finally {
            openingRef.current = false;
            if (mountedRef.current) setOpeningRoot(null);
          }
        })();
      });
      if (!immediate) closePalette();
    },
    [closePalette, summary?.projectRoot],
  );

  const toggleTheme = useCallback(() => {
    const next: "dark" | "light" = readTheme() === "dark" ? "light" : "dark";
    applyDocumentTheme(next);
    window.dispatchEvent(new CustomEvent("avw-theme-change", { detail: { themeMode: next } }));
    window.dispatchEvent(new CustomEvent("avw-theme-save-error", { detail: { message: null } }));
    if (typeof window !== "undefined" && window.desktop !== undefined) {
      void desktopClient.saveAppSettings({ themeMode: next }).catch((cause: unknown) => {
        const detail = cause instanceof Error ? cause.message : String(cause);
        window.dispatchEvent(
          new CustomEvent("avw-theme-save-error", {
            detail: { message: `主题设置未保存（下次启动可能恢复）：${detail}` },
          }),
        );
      });
    }
    closePalette();
  }, [closePalette]);

  const allItems = useMemo<PaletteItem[]>(() => {
    const items: PaletteItem[] = [];
    if (summary !== null) {
      for (const step of stepLinks) {
        items.push({
          id: `step:${step.route}`,
          group: "工作流步骤",
          title: step.label,
          subtitle: step.shortLabel,
          hint: "步骤",
          keywords: `${step.route} ${step.shortLabel}`,
          icon: step.icon,
          action: () => {
            closePalette();
            navigate(step.route);
          },
        });
      }
      items.push(
        {
          id: "hub:overview",
          group: "项目视图",
          title: "项目总览",
          keywords: "overview home dashboard",
          icon: LayoutDashboard,
          action: () => {
            closePalette();
            navigate("overview");
          },
        },
        {
          id: "hub:review",
          group: "项目视图",
          title: "改稿确认",
          keywords: "review proposal diff 集中审核 审核 改稿",
          icon: LayoutDashboard,
          action: () => {
            closePalette();
            navigate("review");
          },
        },
        {
          id: "hub:generation",
          group: "项目视图",
          title: "选片与任务",
          keywords: "generation pick task darkroom 暗房选片 暗房 选片 任务 账本",
          icon: LayoutDashboard,
          action: () => {
            closePalette();
            navigate("generation");
          },
        },
        {
          id: "hub:library",
          group: "项目视图",
          title: "素材库",
          keywords: "library assets media",
          icon: LayoutDashboard,
          action: () => {
            closePalette();
            navigate("library");
          },
        },
      );

      for (const scene of summary.scenes) {
        const sceneTitle = scene.overviewName?.trim() || scene.sceneId;
        for (const group of scene.groups) {
          for (const shot of group.shots) {
            const shotTitle = shot.displayName?.trim() || shot.shotId;
            items.push({
              id: `shot:${shot.shotId}`,
              group: "场次与镜头",
              title: shotTitle,
              subtitle: sceneTitle,
              hint: "去分镜",
              keywords: `${sceneTitle} ${shot.shotId}`,
              icon: Clapperboard,
              action: () => {
                closePalette();
                navigate("storyboard", { shot: shot.shotId });
              },
            });
          }
        }
      }
    }

    for (const item of recent) {
      const isCur = summary?.projectRoot === item.projectRoot;
      items.push({
        id: `recent:${item.projectRoot}`,
        group: "最近项目",
        title: openingRoot === item.projectRoot ? "打开中…" : item.projectName,
        subtitle: item.projectRoot,
        hint: isCur ? "当前" : "打开",
        keywords: item.projectRoot,
        icon: FolderOpen,
        action: () => {
          openRecentProject(item.projectRoot);
        },
      });
    }

    if (summary !== null) {
      items.push({
        id: "action:project-config",
        group: "配置与外观",
        title: "项目配置",
        subtitle: "规格、风格、模型与外部协作",
        keywords: "config specs style model collab",
        icon: SlidersHorizontal,
        action: () => {
          closePalette();
          navigate("project-config", { tab: "specs" });
        },
      });
    }
    const isDark = readTheme() === "dark";
    items.push(
      {
        id: "action:app-settings",
        group: "配置与外观",
        title: "应用设置",
        subtitle: "写入档位、语言、主题与诊断",
        keywords: "settings theme locale write mode",
        icon: Settings,
        action: () => {
          closePalette();
          navigate("app-settings");
        },
      },
      {
        id: "action:toggle-theme",
        group: "配置与外观",
        title: isDark ? "切换为浅色主题" : "切换为深色主题",
        keywords: "theme dark light mode",
        icon: isDark ? Sun : Moon,
        action: toggleTheme,
      },
    );
    return items;
  }, [closePalette, openRecentProject, openingRoot, recent, summary, toggleTheme]);

  const filteredItems = useMemo(
    () => allItems.filter((item) => fuzzyMatch(item, query)),
    [allItems, query],
  );

  useEffect(() => {
    setActiveIndex(0);
  }, [query, open]);

  useEffect(() => {
    if (!open || filteredItems.length === 0) return;
    const node = listRef.current?.querySelector<HTMLButtonElement>(`[data-palette-idx="${activeIndex}"]`);
    node?.scrollIntoView?.({ block: "nearest" });
  }, [activeIndex, filteredItems.length, open]);

  const grouped = useMemo(() => {
    const map = new Map<string, Array<{ item: PaletteItem; flatIndex: number }>>();
    filteredItems.forEach((item, flatIndex) => {
      const bucket = map.get(item.group) ?? [];
      bucket.push({ item, flatIndex });
      map.set(item.group, bucket);
    });
    return [...map.entries()];
  }, [filteredItems]);

  const handleInputKeyDown = (event: React.KeyboardEvent<HTMLInputElement>): void => {
    if (isImeComposing(event)) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (filteredItems.length > 0) {
        setActiveIndex((prev) => (prev + 1) % filteredItems.length);
      }
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      if (filteredItems.length > 0) {
        setActiveIndex((prev) => (prev - 1 + filteredItems.length) % filteredItems.length);
      }
    } else if (event.key === "Enter") {
      event.preventDefault();
      const target = filteredItems[activeIndex];
      if (target) void target.action();
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closePalette();
    }
  };

  if (!open) return null;

  return (
    <div
      className="cmd-palette-backdrop"
      role="presentation"
      data-testid="command-palette-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) closePalette();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="快捷命令"
        className="cmd-palette-dialog"
        data-testid="command-palette"
      >
        <div className="cmd-palette-head">
          <Search aria-hidden size={16} />
          <input
            ref={inputRef}
            type="text"
            className="cmd-palette-input"
            data-testid="command-palette-input"
            placeholder="搜索步骤、镜头、最近项目或设置…"
            aria-label="搜索快捷命令"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={handleInputKeyDown}
          />
          <button
            type="button"
            className="icon-btn"
            aria-label="关闭快捷命令"
            data-testid="command-palette-close"
            onClick={closePalette}
          >
            <X aria-hidden size={15} />
          </button>
        </div>

        {error !== null && (
          <p className="cmd-palette-error" role="alert">
            {error}
          </p>
        )}

        <div ref={listRef} className="cmd-palette-list" role="listbox" aria-label="匹配结果">
          {filteredItems.length === 0 ? (
            <div className="cmd-palette-empty" data-testid="command-palette-empty">
              未找到匹配项
              <p>换个关键词试试，或按 Esc 关闭</p>
            </div>
          ) : (
            grouped.map(([groupLabel, entries]) => (
              <div key={groupLabel}>
                <div className="cmd-palette-group-label">{groupLabel}</div>
                {entries.map(({ item, flatIndex }) => {
                  const Icon = item.icon;
                  const active = flatIndex === activeIndex;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="option"
                      aria-selected={active}
                      data-active={active ? "true" : "false"}
                      data-palette-idx={flatIndex}
                      data-testid={`command-palette-item-${item.id}`}
                      className="cmd-palette-item"
                      onMouseEnter={() => setActiveIndex(flatIndex)}
                      onClick={() => void item.action()}
                    >
                      <span className="cmd-palette-item__icon" aria-hidden>
                        <Icon size={15} strokeWidth={1.7} />
                      </span>
                      <span className="cmd-palette-item__main">
                        <span className="cmd-palette-item__title">{item.title}</span>
                        {item.subtitle && <span className="cmd-palette-item__sub">{item.subtitle}</span>}
                      </span>
                      {item.hint && <span className="cmd-palette-item__hint">{item.hint}</span>}
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </div>

        <div className="cmd-palette-foot">
          <span>↑↓ 选择 · Enter 直达</span>
          <span>Esc 关闭</span>
        </div>
      </div>
    </div>
  );
}
