// 参考图槽位排序条（支持拖拽重排、紧凑态与按需展开调整意图/范围/强度/裁切/左右移动）。
import { useState } from "react";
import { ArrowLeft, ArrowRight, ChevronDown, Crop, GripVertical, Lock, X } from "lucide-react";
import { mediaFileUrl } from "../../lib/media-files.js";
import { UserText } from "../user-text.js";
import type {
  CharacterReferenceSubtype,
  ReferenceAdherenceStrength,
  ReferenceIntentTag,
} from "../../lib/references-client.js";

export interface AttachedReferenceSlot {
  id: string;
  referenceId?: string;
  cropId?: string;
  path: string;
  sha256: string;
  title: string;
  intent: ReferenceIntentTag;
  characterSubtype?: CharacterReferenceSubtype;
  strength: ReferenceAdherenceStrength;
  realisticFaceNotice?: boolean;
}

const INTENT_OPTIONS: ReadonlyArray<{ value: ReferenceIntentTag; label: string }> = [
  { value: "character", label: "人物" },
  { value: "outfit", label: "服装" },
  { value: "scene_mood", label: "场景" },
  { value: "object_shape", label: "道具" },
  { value: "composition", label: "构图" },
  { value: "color_style", label: "色调" },
];

const STRENGTH_OPTIONS: ReadonlyArray<{ value: ReferenceAdherenceStrength; label: string }> = [
  { value: "light", label: "轻度" },
  { value: "balanced", label: "均衡" },
  { value: "strict", label: "严格" },
];

/** 槽位顺序调换后同步改写提示词里的 {{Image N}} 与 {{Mixed N}} 序号，绝不让编号与图文错位。 */
export function remapPromptPlaceholders(
  prompt: string,
  slotCount: number,
  oldIndex: number,
  newIndex: number,
  indexOffset = 0,
): string {
  if (oldIndex === newIndex || oldIndex < 0 || newIndex < 0 || oldIndex >= slotCount || newIndex >= slotCount) {
    return prompt;
  }
  const order = Array.from({ length: slotCount }, (_, idx) => idx);
  const [moved] = order.splice(oldIndex, 1);
  if (moved === undefined) return prompt;
  order.splice(newIndex, 0, moved);

  const oldSlotToNewSlot = new Map<number, number>();
  order.forEach((origIdx, nextIdx) => {
    oldSlotToNewSlot.set(origIdx + 1 + indexOffset, nextIdx + 1 + indexOffset);
  });

  return prompt.replace(/\{\{\s*(Image|Mixed)\s+(\d+)\s*\}\}/gu, (full, kind: string, numStr: string) => {
    const oldSlot = Number.parseInt(numStr, 10);
    const nextSlot = oldSlotToNewSlot.get(oldSlot);
    return nextSlot === undefined ? full : `{{${kind} ${nextSlot}}}`;
  });
}

/** 移除某个槽位后同步收紧并重排提示词占位符序号，并清理残余括号与顿号。 */
export function reindexPromptAfterRemoval(prompt: string, removedIndex: number, indexOffset = 0): string {
  const removedSlot = removedIndex + 1 + indexOffset;
  return prompt
    .replace(
      /\{\{\s*(Image|Mixed)\s+(\d+)\s*\}\}(?:\s*[（(](?:(?!\{\{|\}\})[^）)])*[）)])?/gu,
      (full, kind: string, numStr: string) => {
        const slot = Number.parseInt(numStr, 10);
        if (!Number.isFinite(slot)) return full;
        if (slot === removedSlot) return "";
        if (slot > removedSlot) {
          return full.replace(/\{\{\s*(?:Image|Mixed)\s+\d+\s*\}\}/u, `{{${kind} ${slot - 1}}}`);
        }
        return full;
      },
    )
    .replace(/、(?:\s*、)+/gu, "、")
    .replace(/,(?:\s*,)+/gu, ",")
    .replace(/((?:参考|对应|：|:)\s*)[、,]+[\s、,]*/gu, "$1")
    .replace(/(^|\n)[ 、,]+(?=\{\{)/gu, "$1")
    .replace(/(Reference)[,\s]+(?=\{\{)/gu, "$1 ")
    .replace(/[ 、,]+(?=[。.\n]|$)/gu, "")
    .trim();
}

export function ReferenceSlotBar({
  slots,
  projectRoot,
  onChangeSlots,
  onPromptRemap,
  indexOffset = 0,
  frames2VideoLock = false,
  placeholderKind = "Image",
  aspectRatio,
  onCropSlot,
  cropBtnTestIdPrefix,
  readOnly = false,
  disabled = false,
}: {
  slots: AttachedReferenceSlot[];
  projectRoot?: string | null;
  onChangeSlots: (next: AttachedReferenceSlot[]) => void;
  onPromptRemap?: (transform: (currentPrompt: string) => string) => void;
  indexOffset?: number;
  frames2VideoLock?: boolean;
  placeholderKind?: "Image" | "Mixed";
  aspectRatio?: string;
  onCropSlot?: (slot: AttachedReferenceSlot, index: number) => void;
  cropBtnTestIdPrefix?: string;
  readOnly?: boolean;
  disabled?: boolean;
}) {
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [expandedKeys, setExpandedKeys] = useState<Record<string, boolean>>({});
  const isLocked = Boolean(readOnly || disabled);

  const toggleExpanded = (key: string): void => {
    setExpandedKeys((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const moveSlot = (from: number, to: number): void => {
    if (isLocked) return;
    if (to < 0 || to >= slots.length || from === to) return;
    const next = slots.slice();
    const [moved] = next.splice(from, 1);
    if (moved === undefined) return;
    next.splice(to, 0, moved);
    onChangeSlots(next);
    onPromptRemap?.((curr) => remapPromptPlaceholders(curr, slots.length, from, to, indexOffset));
  };

  const removeSlot = (index: number): void => {
    if (isLocked) return;
    const next = slots.filter((_, idx) => idx !== index);
    onChangeSlots(next);
    onPromptRemap?.((curr) => reindexPromptAfterRemoval(curr, index, indexOffset));
  };

  const patchSlot = (index: number, patch: Partial<AttachedReferenceSlot>): void => {
    if (isLocked) return;
    const next = slots.map((item, idx) => {
      if (idx !== index) return item;
      const merged = { ...item, ...patch };
      if (merged.intent !== "character") delete merged.characterSubtype;
      return merged;
    });
    onChangeSlots(next);
  };

  if (slots.length === 0) {
    return (
      <div
        className="rounded-md border border-dashed border-[var(--wb-hairline)] bg-[var(--wb-stage)] px-2.5 py-2 text-xs text-[var(--wb-ink-2)]"
        data-testid="reference-slot-empty"
      >
        <p className="m-0">暂无参考图。添加后可拖动排序，用于保持人物和画风稳定。</p>
        <p className="m-0 mt-1 text-[12px] text-[var(--wb-ink-3)]">未添加也不影响先编辑提示词或保存草稿。</p>
      </div>
    );
  }

  return (
    <div className="flex min-w-0 flex-col gap-2" data-testid="reference-slot-bar">
      {frames2VideoLock ? (
        <div
          className="rounded border border-[var(--wb-warn-border,var(--wb-warning-border))] bg-[var(--wb-warn-bg,var(--wb-warning-bg))] px-2.5 py-1.5 text-[12px] text-[var(--wb-warn,var(--wb-warning))]"
          data-testid="frames2video-lock-hint"
        >
          {`#1 首帧、#2 尾帧，建议保持 ${aspectRatio || "当前"} 比例`}
        </div>
      ) : null}
      {(() => {
        const seenKeys = new Map<string, number>();
        return slots.map((slot, index) => {
          const baseKey = slot.cropId ? `${slot.id}:${slot.cropId}` : `${slot.id}:${slot.path}`;
          const dupCount = seenKeys.get(baseKey) ?? 0;
          seenKeys.set(baseKey, dupCount + 1);
          const slotKey = dupCount === 0 ? baseKey : `${baseKey}#${dupCount}`;
          const expanded = expandedKeys[slotKey] === true;
          const previewSrc = mediaFileUrl(slot.path, projectRoot);
          const lockRole =
            frames2VideoLock && index === 0
              ? "#1 首帧"
              : frames2VideoLock && index === 1
                ? "#2 尾帧"
                : null;
          const humanSlotLabel = `参考图 ${index + 1 + indexOffset}`;
          const rawPlaceholder = `{{${placeholderKind} ${index + 1 + indexOffset}}}`;
          const intentLabel = INTENT_OPTIONS.find((opt) => opt.value === slot.intent)?.label ?? "人物";
          return (
            <div
              key={slotKey}
              draggable={!isLocked}
              onDragStart={() => {
                if (!isLocked) setDragIndex(index);
              }}
              onDragEnd={() => setDragIndex(null)}
              onDragOver={(e) => {
                if (!isLocked && dragIndex !== null) e.preventDefault();
              }}
              onDrop={(e) => {
                if (!isLocked && dragIndex !== null) {
                  e.preventDefault();
                  if (dragIndex !== index) {
                    moveSlot(dragIndex, index);
                  }
                }
                setDragIndex(null);
              }}
              data-testid={`reference-slot-${index + 1}`}
              data-expanded={expanded ? "true" : "false"}
              className="flex min-w-0 flex-col gap-1.5 rounded-md border border-[var(--wb-hairline)] bg-[var(--wb-panel-2)] p-2 text-xs text-[var(--wb-ink)]"
            >
              <div className="flex min-w-0 items-center gap-2">
                <span
                  className="inline-flex shrink-0 cursor-grab items-center gap-0.5 rounded border border-[var(--wb-hairline-strong)] bg-[var(--wb-panel-3)] px-1.5 py-0.5 text-[12px] font-medium"
                  title={`提示词编号：${rawPlaceholder}（拖动可调顺序）`}
                >
                  <GripVertical className="h-3.5 w-3.5 text-[var(--wb-ink-3)]" aria-hidden />
                  <span>{index + 1 + indexOffset}</span>
                </span>
                {previewSrc ? (
                  <img
                    src={previewSrc}
                    alt={slot.title}
                    draggable={false}
                    className="h-9 w-9 shrink-0 rounded object-cover"
                  />
                ) : null}
                <div className="min-w-0 flex-1">
                  <UserText as="div" className="truncate font-medium text-[var(--wb-ink)]">{slot.title}</UserText>
                  <div className="flex flex-wrap items-center gap-1 text-[12px] text-[var(--wb-ink-3)]">
                    <span>{humanSlotLabel}</span>
                    <span>·</span>
                    <span>{intentLabel}</span>
                    {lockRole !== null ? (
                      <span
                        className="inline-flex items-center gap-0.5 rounded bg-[var(--wb-accent-wash)] px-1 text-[12px] font-medium text-[var(--wb-accent)]"
                        data-testid={index === 0 ? "ref-role-first-frame" : "ref-role-last-frame"}
                      >
                        <Lock className="h-3 w-3" aria-hidden />
                        {lockRole}
                      </span>
                    ) : null}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => toggleExpanded(slotKey)}
                  aria-expanded={expanded}
                  aria-label={expanded ? `收起第${index + 1}张详情` : `展开第${index + 1}张详情`}
                  title={expanded ? "收起调整项" : "调整意图、强度与裁切"}
                  data-testid={`reference-slot-expand-${index + 1}`}
                  className="icon-btn icon-btn--sm shrink-0"
                >
                  <ChevronDown
                    className={expanded ? "h-3.5 w-3.5 rotate-180 transition-transform" : "h-3.5 w-3.5 transition-transform"}
                    aria-hidden
                  />
                </button>
                <button
                  type="button"
                  disabled={isLocked}
                  onClick={() => removeSlot(index)}
                  aria-label={`移除第${index + 1}张`}
                  title="移除参考图"
                  className="icon-btn icon-btn--sm shrink-0"
                >
                  <X className="h-3.5 w-3.5" aria-hidden />
                </button>
              </div>

              <div
                hidden={!expanded}
                className="flex flex-col gap-2 border-t border-[var(--wb-hairline)] pt-2"
                data-testid={`reference-slot-details-${index + 1}`}
              >
                <div className="flex flex-wrap gap-1">
                  {onCropSlot && (slot.referenceId || slot.id) ? (
                    <button
                      type="button"
                      disabled={isLocked}
                      onClick={() => onCropSlot(slot, index)}
                      data-testid={cropBtnTestIdPrefix ? `${cropBtnTestIdPrefix}${slot.id}` : `crop-slot-${index + 1}`}
                      aria-label={`裁切第${index + 1}张`}
                      className="btn btn-sm btn-soft"
                    >
                      <Crop className="h-3 w-3" aria-hidden />
                      <span>裁切</span>
                    </button>
                  ) : null}
                  <button
                    type="button"
                    disabled={isLocked || index === 0}
                    onClick={() => moveSlot(index, index - 1)}
                    aria-label={`前移第${index + 1}张`}
                    className="btn btn-sm btn-soft"
                  >
                    <ArrowLeft className="h-3 w-3" aria-hidden />
                    <span>左移</span>
                  </button>
                  <button
                    type="button"
                    disabled={isLocked || index === slots.length - 1}
                    onClick={() => moveSlot(index, index + 1)}
                    aria-label={`后移第${index + 1}张`}
                    className="btn btn-sm btn-soft"
                  >
                    <ArrowRight className="h-3 w-3" aria-hidden />
                    <span>右移</span>
                  </button>
                </div>

                <div className="grid min-w-0 gap-2 [grid-template-columns:repeat(auto-fit,minmax(84px,1fr))]">
                  <label className="flex min-w-0 flex-col gap-1 text-[12px] text-[var(--wb-ink-2)]">
                    <span>意图</span>
                    <select
                      value={slot.intent}
                      disabled={isLocked}
                      onChange={(e) => patchSlot(index, { intent: e.target.value as ReferenceIntentTag })}
                      className="field-select min-w-0 text-xs"
                    >
                      {INTENT_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>{opt.label}</option>
                      ))}
                    </select>
                  </label>

                  {slot.intent === "character" ? (
                    <label className="flex min-w-0 flex-col gap-1 text-[12px] text-[var(--wb-ink-2)]">
                      <span>范围</span>
                      <select
                        value={slot.characterSubtype ?? "full_outfit"}
                        disabled={isLocked}
                        onChange={(e) => patchSlot(index, { characterSubtype: e.target.value as CharacterReferenceSubtype })}
                        className="field-select min-w-0 text-xs"
                      >
                        <option value="face_only">仅五官</option>
                        <option value="full_outfit">全身穿搭</option>
                      </select>
                    </label>
                  ) : null}

                  <label className="flex min-w-0 flex-col gap-1 text-[12px] text-[var(--wb-ink-2)]">
                    <span>强度</span>
                    <select
                      value={slot.strength}
                      disabled={isLocked}
                      onChange={(e) => patchSlot(index, { strength: e.target.value as ReferenceAdherenceStrength })}
                      className="field-select min-w-0 text-xs"
                    >
                      {STRENGTH_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>{opt.label}</option>
                      ))}
                    </select>
                  </label>
                </div>
              </div>

              {slot.realisticFaceNotice ? (
                <div
                  className="rounded border border-[var(--wb-warning-border)] bg-[var(--wb-warning-bg)] px-2 py-1 text-[12px] text-[var(--wb-warning)]"
                  data-testid="realistic-face-notice"
                >
                  写实人脸可能受平台限制，建议选轻度或风格化图
                </div>
              ) : null}
            </div>
          );
        });
      })()}
    </div>
  );
}
