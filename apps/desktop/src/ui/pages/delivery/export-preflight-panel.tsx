// Step 6 导出检查与三条零转场路线选择面板：
// - 分级展示红灯阻断 vs 黄灯确认；
// - 缺视频策略选项（静图顶位完整粗剪 vs 跳过缺片仅拼已有视频并输出缺口清单）严格仅在 missingCount > 0 时渲染；
// - 若检测到内置视频组件或中文字体缺失，在「烧录双语字幕」开关旁显示琥珀提醒与前往设置入口；
// - 严格保留 1 个主导出按钮 + 1 个「导出前检查」次级按钮。
import { AlertTriangle, CheckCircle2, Film, Settings, XCircle } from "lucide-react";

import { Badge } from "../../components/ui/badge.js";
import { Button } from "../../components/ui/button.js";
import { Input } from "../../components/ui/input.js";
import type { ExportPreflightReport, ExportRouteId, MissingClipStrategy } from "../../lib/delivery-client.js";
import { useT } from "../../lib/i18n.js";
import type { AboutFfmpegStatus } from "../../lib/types.js";

export interface ExportRouteSelection {
  routes: ExportRouteId[];
  missingStrategy: MissingClipStrategy;
  burnSubtitles: boolean;
  ffmpegPath: string;
}

export function ExportPreflightPanel({
  selection,
  onChangeSelection,
  preflight,
  preflightLoading,
  preflightError = null,
  onRunPreflight,
  onTriggerExport,
  exportDisabled,
  triggerTitle,
  ffmpegStatus = null,
  onOpenSettings,
  quickExportCount,
  quickExportBusy = false,
  quickExportDisabled = false,
  onTriggerQuickExport,
  onBurnSubtitlesToggle,
}: {
  selection: ExportRouteSelection;
  onChangeSelection: (next: ExportRouteSelection) => void;
  preflight: ExportPreflightReport | null;
  preflightLoading: boolean;
  preflightError?: string | null;
  onRunPreflight: () => void;
  onTriggerExport: () => void;
  exportDisabled: boolean;
  triggerTitle?: string;
  ffmpegStatus?: AboutFfmpegStatus | null;
  onOpenSettings?: () => void;
  quickExportCount?: number;
  quickExportBusy?: boolean;
  quickExportDisabled?: boolean;
  onTriggerQuickExport?: () => void;
  onBurnSubtitlesToggle?: (checked: boolean) => void;
}) {
  const { t } = useT();
  const toggleRoute = (route: ExportRouteId) => {
    const exists = selection.routes.includes(route);
    const nextRoutes = exists ? selection.routes.filter((r) => r !== route) : [...selection.routes, route];
    if (nextRoutes.length === 0) return;
    onChangeSelection({ ...selection, routes: nextRoutes });
  };

  const blockedByPreflight =
    preflightLoading || preflightError !== null || (preflight !== null && !preflight.canProceed);
  const audioWarnings = preflight?.audioWarnings ?? [];
  const audioWarningIds = new Set(audioWarnings.map((w) => w.id));
  const generalWarnings = (preflight?.warnings ?? []).filter((w) => !audioWarningIds.has(w.id));
  const audioSummary = preflight?.audioSummary;
  const audioIssueCount = (audioSummary?.missing ?? 0) + (audioSummary?.unreadable ?? 0);
  const ffmpegDependencyMissing =
    ffmpegStatus !== null && (!ffmpegStatus.available || !ffmpegStatus.fontsAvailable);
  const useQuickExport =
    quickExportCount !== undefined && quickExportCount > 0 && onTriggerQuickExport !== undefined;

  return (
    <div className="space-y-4" data-testid="export-preflight-panel">
      {/* 三路线勾选 */}
      <div className="prod-export-routes text-body-sm">
        <label
          className="prod-export-route-item"
          title={
            selection.routes.includes("cross-platform") && selection.routes.length <= 1
              ? "至少保留一条导出路线"
              : "包含通用剪辑工程文件与双语字幕"
          }
        >
          <input
            checked={selection.routes.includes("cross-platform")}
            data-testid="route-cross-platform"
            disabled={selection.routes.includes("cross-platform") && selection.routes.length <= 1}
            onChange={() => toggleRoute("cross-platform")}
            type="checkbox"
          />
          <span className="prod-export-route-copy">
            <strong>跨平台交付包</strong>
            <small>含通用剪辑工程文件、素材与双语字幕</small>
          </span>
        </label>
        <label
          className="prod-export-route-item"
          title={selection.routes.includes("ffmpeg-mp4") && selection.routes.length <= 1 ? "至少保留一条导出路线" : undefined}
        >
          <input
            checked={selection.routes.includes("ffmpeg-mp4")}
            data-testid="route-ffmpeg-mp4"
            disabled={selection.routes.includes("ffmpeg-mp4") && selection.routes.length <= 1}
            onChange={() => toggleRoute("ffmpeg-mp4")}
            type="checkbox"
          />
          <span className="prod-export-route-copy">
            <strong>直出 MP4</strong>
            <small>合成可直接预览分享的成片视频文件</small>
          </span>
        </label>
        <label
          className="prod-export-route-item"
          title={selection.routes.includes("jianying-draft") && selection.routes.length <= 1 ? "至少保留一条导出路线" : undefined}
        >
          <input
            checked={selection.routes.includes("jianying-draft")}
            data-testid="route-jianying-draft"
            disabled={selection.routes.includes("jianying-draft") && selection.routes.length <= 1}
            onChange={() => toggleRoute("jianying-draft")}
            type="checkbox"
          />
          <span className="prod-export-route-copy">
            <strong>剪映草稿</strong>
            <small>生成后尚未在剪映内实测打开，请打开核对</small>
          </span>
        </label>
      </div>

      {/* 路线 2 专属：字幕烧录依赖诚实提醒 + 默认折叠高级转码设置 */}
      {selection.routes.includes("ffmpeg-mp4") && (
        <div className="space-y-2.5 pt-3 border-t border-[var(--wb-hairline)] text-body-sm">
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                checked={selection.burnSubtitles}
                data-testid="ffmpeg-burn-subtitles"
                onChange={(e) => {
                  const checked = e.target.checked;
                  onBurnSubtitlesToggle?.(checked);
                  onChangeSelection({ ...selection, burnSubtitles: checked });
                }}
                type="checkbox"
              />
              <span>烧录双语字幕</span>
            </label>
            {ffmpegDependencyMissing && (
              <span
                className="prod-ffmpeg-warn-pill"
                data-testid="ffmpeg-subtitle-warning-badge"
              >
                <AlertTriangle aria-hidden size={13} />
                <span>{t("缺少视频组件或中文字体")}</span>
              </span>
            )}
          </div>

          {ffmpegDependencyMissing && (
            <div
              className="prod-ffmpeg-warning"
              data-testid="ffmpeg-subtitle-warning"
              role="status"
            >
              <AlertTriangle aria-hidden className="shrink-0 mt-0.5" size={14} />
              <div className="min-w-0 flex-1 space-y-1.5">
                <p>{t("本机未检测到中文字体或视频组件，烧录字幕可能缺失或报错，建议先不勾选或前往设置配置。")}</p>
                {onOpenSettings && (
                  <button
                    className="prod-ghost-btn prod-ghost-btn--sm"
                    data-testid="ffmpeg-warning-open-settings"
                    onClick={onOpenSettings}
                    type="button"
                  >
                    <Settings aria-hidden size={12} />
                    <span>{t("前往设置")}</span>
                  </button>
                )}
              </div>
            </div>
          )}

          <details className="prod-advanced-details" data-testid="ffmpeg-advanced-details">
            <summary>{t("高级转码设置")}</summary>
            <div className="prod-advanced-body">
              <label className="flex flex-col gap-1.5 text-[12px]">
                <span className="text-[var(--wb-ink-2)] flex items-center gap-1.5">
                  <Film aria-hidden className="text-ink-muted shrink-0" size={14} />
                  <span>{t("自定义视频组件路径")}</span>
                </span>
                <Input
                  aria-label="自定义 FFmpeg 可执行路径"
                  className="h-8 text-[12px]"
                  data-testid="ffmpeg-path-input"
                  onChange={(e) => onChangeSelection({ ...selection, ffmpegPath: e.target.value })}
                  placeholder="留空使用内置视频组件"
                  value={selection.ffmpegPath}
                />
              </label>
            </div>
          </details>
        </div>
      )}

      {/* 导出前检查分级结果 */}
      {preflight !== null && (
        <div className="space-y-2.5 border-t border-[var(--wb-hairline)] pt-3 text-body-sm" data-testid="preflight-report">
          <div className="flex flex-wrap items-center gap-2">
            {preflight.canProceed ? (
              <Badge variant="secondary" data-testid="preflight-status-badge">
                <CheckCircle2 aria-hidden className="mr-1 inline" size={12} />
                可导出
              </Badge>
            ) : (
              <Badge variant="destructive" data-testid="preflight-status-badge">
                <XCircle aria-hidden className="mr-1 inline" size={12} />
                有阻断
              </Badge>
            )}
            <span className="text-ink-secondary text-[12px]">
              {preflight.totalUsages} 段 · 视频 {preflight.summary?.readyVideoCount ?? 0} · 静图 {preflight.summary?.stillCount ?? 0} · 缺片 {preflight.missingCount}
            </span>
          </div>

          {audioSummary !== undefined && audioSummary.total > 0 && (
            <div className="flex flex-wrap items-center gap-2 text-[12px] text-ink-secondary" data-testid="preflight-audio-summary">
              <span>{t("音轨 {active}/{total}", { active: audioSummary.active, total: audioSummary.total })}</span>
              <span>
                {t("配音 {dubbing} · 配乐 {bgm} · 音效 {sfx}", {
                  dubbing: audioSummary.byKind.dubbing,
                  bgm: audioSummary.byKind.bgm,
                  sfx: audioSummary.byKind.sfx,
                })}
              </span>
              {audioSummary.muted > 0 && <span>{t("静音 {count}", { count: audioSummary.muted })}</span>}
              {audioIssueCount > 0 && (
                <span className="text-[var(--wb-warn)]">{t("异常 {count}", { count: audioIssueCount })}</span>
              )}
            </div>
          )}

          {preflight.blockers.length > 0 && (
            <ul className="space-y-1" data-testid="preflight-blockers">
              {preflight.blockers.map((b) => (
                <li className="text-destructive flex items-start gap-1.5 text-body-sm" key={b.id}>
                  <XCircle className="mt-0.5 shrink-0" size={14} />
                  <span>{b.message}</span>
                </li>
              ))}
            </ul>
          )}

          {generalWarnings.length > 0 && (
            <ul className="space-y-1" data-testid="preflight-warnings">
              {generalWarnings.map((w) => (
                <li className="flex items-start gap-1.5 text-[var(--wb-warn)] text-body-sm" key={w.id}>
                  <AlertTriangle className="mt-0.5 shrink-0" size={14} />
                  <span>{w.message}</span>
                </li>
              ))}
            </ul>
          )}

          {audioWarnings.length > 0 && (
            <div className="space-y-1 border-t border-[var(--wb-hairline)] pt-2" data-testid="preflight-audio-warnings">
              <p className="text-[12px] font-medium text-[var(--wb-warn)]">{t("音轨提醒")}</p>
              <ul className="space-y-1">
                {audioWarnings.map((w) => (
                  <li className="flex items-start gap-1.5 text-[var(--wb-warn)] text-body-sm" key={w.id}>
                    <AlertTriangle className="mt-0.5 shrink-0" size={14} />
                    <span>{w.message}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* 严格门槛：只有确实存在缺视频时才展示缺片处理选择；无缺片仅未审/待重看不冗余展示 */}
          {preflight.needsMissingStrategyChoice && (
            <div className="space-y-2 border-t border-[var(--wb-hairline)] pt-3" data-testid="preflight-missing-strategy">
              <p className="text-[12px] font-semibold">缺视频处理</p>
              <div className="flex flex-wrap gap-4 text-body-sm">
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    checked={selection.missingStrategy === "still-placeholder"}
                    data-testid="strategy-still-placeholder"
                    name="missingStrategy"
                    onChange={() => onChangeSelection({ ...selection, missingStrategy: "still-placeholder" })}
                    type="radio"
                  />
                  <span>静图/黑卡占位</span>
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    checked={selection.missingStrategy === "skip-missing"}
                    data-testid="strategy-skip-missing"
                    name="missingStrategy"
                    onChange={() => onChangeSelection({ ...selection, missingStrategy: "skip-missing" })}
                    type="radio"
                  />
                  <span>跳过缺片并列清单</span>
                </label>
              </div>
            </div>
          )}
        </div>
      )}

      {preflightError !== null && (
        <div
          className="rounded-md border border-[var(--wb-danger)]/40 bg-[var(--diff-del-bg)] px-3 py-2 text-[12px] text-[var(--wb-danger)]"
          data-testid="preflight-error"
          role="alert"
        >
          检查失败：{preflightError}
        </div>
      )}

      {/* 唯一操作行：1 个次级「导出前检查」+ 1 个主导出按钮 */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--wb-hairline)]">
        <span className="text-[12px] text-[var(--wb-ink-2)]">
          {useQuickExport ? t("将按 {count} 个镜头生成顺序并导出", { count: quickExportCount }) : ""}
        </span>
        <div className="flex flex-wrap items-center gap-2 ml-auto">
          <Button data-testid="export-preflight-btn" disabled={preflightLoading} onClick={onRunPreflight} size="sm" variant="outline">
            {preflightLoading ? "检查中…" : "导出前检查"}
          </Button>
          {useQuickExport ? (
            <Button
              data-testid="sequence-populate-export"
              disabled={quickExportDisabled}
              onClick={onTriggerQuickExport}
              size="sm"
              title={triggerTitle}
              variant="default"
            >
              {quickExportBusy ? "准备中…" : "按镜头导出"}
            </Button>
          ) : (
            <Button
              data-testid="export-trigger"
              disabled={exportDisabled || blockedByPreflight}
              onClick={onTriggerExport}
              size="sm"
              title={triggerTitle}
              variant="default"
            >
              开始导出
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
