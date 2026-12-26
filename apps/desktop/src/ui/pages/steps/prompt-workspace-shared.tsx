// Step 4 / Step 5 共享工具函数与轻量界面片段：
// - 集中维护两步重复的模型名映射、占位符/实体编号清洗、槽位转换与同步徽标逻辑；
// - 严守 Step 3/4 帧对齐语义：仅做展示与纯转换，不改动 segmentIdentityKey / keyframe.id 归属。
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  CheckCircle2,
  Eye,
  FolderPlus,
  ImagePlus,
  MoreHorizontal,
  ShieldCheck,
  ThumbsUp,
  X,
} from "lucide-react";

import type { AttachedReferenceSlot } from "../../components/references/index.js";
import { Button } from "../../components/ui/button.js";
import type { PromptReferenceSlot } from "../../lib/prompt-client.js";
import { IMAGE_MODEL_CHOICES, VIDEO_MODEL_CHOICES } from "../../lib/references-client.js";

const IMAGE_MODEL_NAME_MAP = new Map(IMAGE_MODEL_CHOICES.map((m) => [m.key.toLowerCase(), m.name]));
const VIDEO_MODEL_NAME_MAP = new Map(VIDEO_MODEL_CHOICES.map((m) => [m.key.toLowerCase(), m.name]));

const EXTRA_MODEL_DISPLAY_NAMES: Readonly<Record<string, string>> = {
  "gpt-image-2": "GPT Image 2",
  "gpt-image-1": "GPT Image 1",
  "midjourney": "Midjourney",
  "star-video2.5": "Seedance 2.5",
  "seedance-2.5": "Seedance 2.5",
  "seedance-2.0": "Seedance 2.0",
};

/** 统一把内部模型 key 转成面向创作者的可读名称（如 star-video2.5 → Seedance 2.5）。 */
export function friendlyModelName(
  modelKey: string | undefined,
  modality: "image" | "video",
  fallback = "默认模型",
): string {
  const raw = modelKey?.trim() ?? "";
  if (!raw) return fallback;
  const lower = raw.toLowerCase();
  const catalogMatch = modality === "video" ? VIDEO_MODEL_NAME_MAP.get(lower) : IMAGE_MODEL_NAME_MAP.get(lower);
  if (catalogMatch) return catalogMatch;
  const extraMatch = EXTRA_MODEL_DISPLAY_NAMES[lower];
  if (extraMatch) return extraMatch;
  return raw;
}

export function isLegacyMissingEndpointError(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { status?: unknown }).status === 404;
}

export function normalizePromptTextForCompare(text: string): string {
  return text.replace(/\r\n/gu, "\n").trim();
}

export function stripTechnicalEntityCodes(text: string): string {
  return text.replace(/\b(?:chr|scn|sta|ang|prop|sty)-[0-9a-f]{24}\b/giu, "已绑定设定");
}

export function friendlySceneLabel(sceneId: string): string {
  const num = sceneId.match(/(\d+)/u)?.[1];
  return num ? `第 ${Number.parseInt(num, 10)} 场` : "当前场次";
}

export function friendlyGroupLabel(groupId: string): string {
  const num = groupId.match(/(\d+)/u)?.[1];
  return num ? `镜头组 ${num}` : "镜头组";
}

export function formatUnlinkedRefLabel(token: string, name: string): string {
  const mdMatch = token.match(/^\[([^\]]+)\]\(ref:[^)]*\)$/u);
  if (mdMatch) {
    const inner = stripTechnicalEntityCodes(mdMatch[1]!).replace(/^@/u, "").trim();
    const cleanName = stripTechnicalEntityCodes(name).trim();
    return cleanName || inner || "设定";
  }
  if (/\b(?:chr|scn|sta|ang|prop|sty)-[0-9a-f]{24}\b/iu.test(token)) {
    const cleanName = stripTechnicalEntityCodes(name).trim();
    return cleanName || stripTechnicalEntityCodes(token).trim() || "设定";
  }
  return stripTechnicalEntityCodes(token).trim() || stripTechnicalEntityCodes(name).trim() || "设定";
}

export function promptSlotsEqual(a: readonly PromptReferenceSlot[], b: readonly PromptReferenceSlot[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((slot, idx) => {
    const other = b[idx];
    return other !== undefined && slot.id === other.id && slot.path === other.path && slot.sha256 === other.sha256;
  });
}

export function toAttachedSlots(slots: readonly PromptReferenceSlot[]): AttachedReferenceSlot[] {
  return slots.map((s) => ({
    id: s.id,
    ...(s.referenceId ? { referenceId: s.referenceId } : {}),
    ...(s.cropId ? { cropId: s.cropId } : {}),
    path: s.path,
    sha256: s.sha256,
    title: stripTechnicalEntityCodes(s.title),
    intent: s.intent,
    ...(s.characterSubtype ? { characterSubtype: s.characterSubtype } : {}),
    strength: s.strength,
    ...(s.realisticFaceNotice ? { realisticFaceNotice: s.realisticFaceNotice } : {}),
  }));
}

export function toPromptSlots(slots: readonly AttachedReferenceSlot[]): PromptReferenceSlot[] {
  return slots.map((s) => ({
    id: s.id,
    ...(s.referenceId ? { referenceId: s.referenceId } : {}),
    ...(s.cropId ? { cropId: s.cropId } : {}),
    path: s.path,
    sha256: s.sha256,
    title: s.title,
    intent: s.intent,
    ...(s.characterSubtype ? { characterSubtype: s.characterSubtype } : {}),
    strength: s.strength,
    ...(s.realisticFaceNotice ? { realisticFaceNotice: s.realisticFaceNotice } : {}),
  }));
}

export function candidateStateBadge(
  humanState: string,
  fallbackLabel?: string,
  selected?: boolean,
  reviewStatusLabel?: string,
): { label: string; tone: string } {
  if (fallbackLabel === "已淘汰" || reviewStatusLabel === "不采用") {
    return { label: "已淘汰", tone: "m4-mini-tag--bad" };
  }
  if (humanState === "needs-recheck") {
    return { label: "待重看", tone: "m4-mini-tag--warn" };
  }
  if (selected === true) {
    return { label: "已选用", tone: "m4-mini-tag--ok" };
  }
  if (humanState === "accepted") {
    return { label: "已通过", tone: "m4-mini-tag--accent" };
  }
  if (humanState === "waiting" || humanState === "unreviewed") {
    return { label: "待审", tone: "" };
  }
  return { label: fallbackLabel || "待审", tone: "" };
}

export function syncBadgeText(
  state: "auto" | "manual-locked" | "manual-upstream-changed",
): { text: string; tone: string } {
  if (state === "manual-upstream-changed") {
    return { text: "上游有新变动", tone: "m4-mini-tag m4-mini-tag--warn" };
  }
  if (state === "manual-locked") {
    return { text: "手改锁定", tone: "m4-mini-tag m4-mini-tag--accent" };
  }
  return { text: "自动同步", tone: "m4-toolbar-meta" };
}

/** 把 v1c2 等研发版本号转为中文可读标签，保留原始版本与候选序号便于对应。 */
export function formatHumanCandidateTag(version: number, candidate: number): string {
  return `第 ${version} 版 · 候选 ${candidate}`;
}

/** 把展示文本里的 {{Image N}} / {{Mixed N}} 转成可读的「参考图 N」（不改写实际提示词）。 */
export function formatReadablePlaceholderHint(text: string): string {
  return text.replace(/\{\{\s*(?:Image|Mixed)\s+(\d+)\s*\}\}/gu, (_, num: string) => `参考图 ${num}`);
}

export interface PromptCandidateActionsMenuProps {
  idPrefix: "step4" | "step5";
  version: number;
  candidate: number;
  selected: boolean;
  accepted: boolean;
  disabled: boolean;
  canPromoteRef?: boolean;
  onSelect: () => void;
  onAccept: () => void;
  onRecheck: () => void;
  onReject: () => void;
  onPromoteRef?: () => void;
  onSaveLibrary: () => void;
  extraTrigger?: ReactNode;
}

/**
 * Step 4 / Step 5 候选卡片统一动作条：
 * 默认仅保留 1 个高辨识主按钮「选用」（CheckCircle2）+ 轻量「放大」+「⋯ 更多」菜单；
 * 「通过」改用 ThumbsUp 图标，彻底消除与「选用」撞用同一勾选图标的问题。
 */
export function PromptCandidateActionsBar({
  idPrefix,
  version,
  candidate,
  selected,
  accepted,
  disabled,
  canPromoteRef = false,
  onSelect,
  onAccept,
  onRecheck,
  onReject,
  onPromoteRef,
  onSaveLibrary,
  extraTrigger,
}: PromptCandidateActionsMenuProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const handlePointerDown = (event: MouseEvent): void => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [menuOpen]);

  return (
    <div className="m4-cand-tile__ops">
      <Button
        size="sm"
        disabled={disabled}
        variant={selected ? "default" : "outline"}
        data-testid={`${idPrefix}-select-candidate-${version}-${candidate}`}
        onClick={onSelect}
      >
        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden />
        <span>选用</span>
      </Button>
      {extraTrigger}
      <div className="m4-cand-more" ref={menuRef}>
        <Button
          size="sm"
          variant="outline"
          aria-label="更多操作"
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          title="更多操作"
          data-testid={`${idPrefix}-cand-more-${version}-${candidate}`}
          onClick={() => setMenuOpen((prev) => !prev)}
        >
          <MoreHorizontal className="h-3.5 w-3.5" aria-hidden />
          <span>更多</span>
        </Button>
        <div
          className="popover-menu m4-cand-more__menu"
          role="menu"
          aria-label="候选更多操作"
          hidden={!menuOpen}
        >
          <button
            type="button"
            role="menuitem"
            className={accepted ? "menu-item is-active" : "menu-item"}
            disabled={disabled}
            data-testid={`${idPrefix}-review-accept-${version}-${candidate}`}
            onClick={() => {
              setMenuOpen(false);
              onAccept();
            }}
          >
            <ThumbsUp className="h-3.5 w-3.5" aria-hidden />
            <span>通过</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="menu-item"
            disabled={disabled}
            data-testid={`${idPrefix}-review-recheck-${version}-${candidate}`}
            onClick={() => {
              setMenuOpen(false);
              onRecheck();
            }}
          >
            <Eye className="h-3.5 w-3.5" aria-hidden />
            <span>重看</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="menu-item"
            disabled={disabled}
            data-testid={`${idPrefix}-review-reject-${version}-${candidate}`}
            onClick={() => {
              setMenuOpen(false);
              onReject();
            }}
          >
            <X className="h-3.5 w-3.5" aria-hidden />
            <span>淘汰</span>
          </button>
          {canPromoteRef && onPromoteRef ? (
            <button
              type="button"
              role="menuitem"
              className="menu-item"
              disabled={disabled}
              data-testid={`${idPrefix}-promote-ref-${version}-${candidate}`}
              onClick={() => {
                setMenuOpen(false);
                onPromoteRef();
              }}
            >
              <ImagePlus className="h-3.5 w-3.5" aria-hidden />
              <span>设为参考</span>
            </button>
          ) : null}
          <button
            type="button"
            role="menuitem"
            className="menu-item"
            disabled={disabled}
            data-testid={`${idPrefix}-save-library-${version}-${candidate}`}
            onClick={() => {
              setMenuOpen(false);
              onSaveLibrary();
            }}
          >
            <FolderPlus className="h-3.5 w-3.5" aria-hidden />
            <span>存素材</span>
          </button>
        </div>
      </div>
    </div>
  );
}

/** 统一空态三要素卡片：用途说明 + 数据安全说明 + 至少一个直接行动按钮。 */
export function PromptWorkspaceEmptyCard({
  icon,
  title,
  description,
  safetyNote = "已有项目文件与历史记录不会受到影响。",
  actions,
  compact = false,
  testId,
}: {
  icon?: ReactNode;
  title: string;
  description: string;
  safetyNote?: string;
  actions?: ReactNode;
  compact?: boolean;
  testId?: string;
}) {
  return (
    <div
      className={compact ? "m4-empty-card m4-empty-card--compact" : "m4-empty-card"}
      data-testid={testId}
    >
      {icon}
      <p className="m4-empty-card__title">{title}</p>
      <p className="m4-empty-card__desc">{description}</p>
      <p className="m4-empty-card__safety">
        <ShieldCheck className="h-3.5 w-3.5 shrink-0" aria-hidden />
        <span>{safetyNote}</span>
      </p>
      {actions ? <div className="m4-empty-card__actions">{actions}</div> : null}
    </div>
  );
}
