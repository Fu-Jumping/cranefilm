// 非破坏局部裁切弹窗：支持可视化拖拽框选、四角缩放与常用比例一键切换；像素数字退居折叠区。
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { Crop } from "lucide-react";
import { FocusTrapDialog } from "../focus-trap-dialog.js";
import { mediaFileUrl } from "../../lib/media-files.js";
import { referencesClient, type ReferenceViewItem } from "../../lib/references-client.js";

type AspectPreset = { id: string; label: string; ratio: number | null };

const ASPECT_PRESETS: readonly AspectPreset[] = [
  { id: "free", label: "自由", ratio: null },
  { id: "16:9", label: "16:9", ratio: 16 / 9 },
  { id: "9:16", label: "9:16", ratio: 9 / 16 },
  { id: "1:1", label: "1:1", ratio: 1 },
  { id: "4:3", label: "4:3", ratio: 4 / 3 },
];

type DragMode =
  | { kind: "move"; startClientX: number; startClientY: number; origX: number; origY: number; origW: number; origH: number }
  | { kind: "draw"; startX: number; startY: number }
  | { kind: "nw" | "ne" | "sw" | "se"; origX: number; origY: number; origW: number; origH: number };

export function CropDialog({
  item,
  projectRoot,
  onClose,
  onCropped,
}: {
  item: ReferenceViewItem;
  projectRoot?: string | null;
  onClose: () => void;
  onCropped: (updated: ReferenceViewItem, crop?: { id: string; relativePath: string; sha256: string }) => void;
}) {
  const safeItemWidth = Number.isFinite(item.width) && item.width > 0 ? Math.floor(item.width) : 1;
  const safeItemHeight = Number.isFinite(item.height) && item.height > 0 ? Math.floor(item.height) : 1;
  const [xInput, setXInput] = useState("0");
  const [yInput, setYInput] = useState("0");
  const [widthInput, setWidthInput] = useState(String(Math.max(1, Math.floor(safeItemWidth / 2))));
  const [heightInput, setHeightInput] = useState(String(Math.max(1, Math.floor(safeItemHeight / 2))));
  const [activePreset, setActivePreset] = useState<string>("free");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submitLockRef = useRef(false);
  const mountedRef = useRef(true);
  const requestSeqRef = useRef(0);
  const itemIdRef = useRef(item.id);
  itemIdRef.current = item.id;
  const imgRef = useRef<HTMLImageElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<DragMode | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      requestSeqRef.current += 1;
    };
  }, []);

  useEffect(() => {
    requestSeqRef.current += 1;
    submitLockRef.current = false;
    setBusy(false);
    setError(null);
    setActivePreset("free");
    setXInput("0");
    setYInput("0");
    setWidthInput(String(Math.max(1, Math.floor(safeItemWidth / 2))));
    setHeightInput(String(Math.max(1, Math.floor(safeItemHeight / 2))));
  }, [item.id, safeItemWidth, safeItemHeight]);

  const setCropRect = (nx: number, ny: number, nw: number, nh: number): void => {
    const cx = Math.max(0, Math.min(Math.max(0, safeItemWidth - 1), Math.round(nx)));
    const cy = Math.max(0, Math.min(Math.max(0, safeItemHeight - 1), Math.round(ny)));
    const cw = Math.max(1, Math.min(Math.max(1, safeItemWidth - cx), Math.round(nw)));
    const ch = Math.max(1, Math.min(Math.max(1, safeItemHeight - cy), Math.round(nh)));
    setXInput(String(cx));
    setYInput(String(cy));
    setWidthInput(String(cw));
    setHeightInput(String(ch));
  };

  const applyAspectPreset = (preset: AspectPreset): void => {
    setActivePreset(preset.id);
    if (preset.ratio === null) return;
    let targetW = safeItemWidth;
    let targetH = Math.round(targetW / preset.ratio);
    if (targetH > safeItemHeight) {
      targetH = safeItemHeight;
      targetW = Math.round(targetH * preset.ratio);
    }
    const nextW = Math.max(1, Math.min(safeItemWidth, targetW));
    const nextH = Math.max(1, Math.min(safeItemHeight, targetH));
    const nextX = Math.floor((safeItemWidth - nextW) / 2);
    const nextY = Math.floor((safeItemHeight - nextH) / 2);
    setCropRect(nextX, nextY, nextW, nextH);
  };

  const presetRatio = ASPECT_PRESETS.find((p) => p.id === activePreset)?.ratio ?? null;

  const clientToImageCoords = (clientX: number, clientY: number): { x: number; y: number } | null => {
    const el = stageRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const rx = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const ry = Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
    return { x: rx * safeItemWidth, y: ry * safeItemHeight };
  };

  const handleStagePointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (busy || event.button !== 0) return;
    const pos = clientToImageCoords(event.clientX, event.clientY);
    if (!pos) return;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    dragRef.current = { kind: "draw", startX: pos.x, startY: pos.y };
  };

  const handleBoxPointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (busy || event.button !== 0) return;
    event.stopPropagation();
    const targetStage = stageRef.current;
    targetStage?.setPointerCapture?.(event.pointerId);
    dragRef.current = {
      kind: "move",
      startClientX: event.clientX,
      startClientY: event.clientY,
      origX: parsedX,
      origY: parsedY,
      origW: parsedW,
      origH: parsedH,
    };
  };

  const handleCornerPointerDown = (
    corner: "nw" | "ne" | "sw" | "se",
    event: ReactPointerEvent<HTMLButtonElement>,
  ): void => {
    if (busy || event.button !== 0) return;
    event.stopPropagation();
    const targetStage = stageRef.current;
    targetStage?.setPointerCapture?.(event.pointerId);
    dragRef.current = {
      kind: corner,
      origX: parsedX,
      origY: parsedY,
      origW: parsedW,
      origH: parsedH,
    };
  };

  const handleStagePointerMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const drag = dragRef.current;
    const el = stageRef.current;
    if (!drag || !el || busy) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    if (drag.kind === "move") {
      const dx = ((event.clientX - drag.startClientX) / rect.width) * safeItemWidth;
      const dy = ((event.clientY - drag.startClientY) / rect.height) * safeItemHeight;
      const maxX = Math.max(0, safeItemWidth - drag.origW);
      const maxY = Math.max(0, safeItemHeight - drag.origH);
      setCropRect(
        Math.max(0, Math.min(maxX, drag.origX + dx)),
        Math.max(0, Math.min(maxY, drag.origY + dy)),
        drag.origW,
        drag.origH,
      );
      return;
    }

    const pos = clientToImageCoords(event.clientX, event.clientY);
    if (!pos) return;

    if (drag.kind === "draw") {
      const left = Math.min(drag.startX, pos.x);
      const top = Math.min(drag.startY, pos.y);
      let w = Math.max(1, Math.abs(pos.x - drag.startX));
      let h = Math.max(1, Math.abs(pos.y - drag.startY));
      if (presetRatio !== null) {
        h = Math.max(1, w / presetRatio);
        if (top + h > safeItemHeight) {
          h = Math.max(1, safeItemHeight - top);
          w = Math.max(1, h * presetRatio);
        }
      }
      setCropRect(left, top, w, h);
      return;
    }

    const rightEdge = drag.origX + drag.origW;
    const bottomEdge = drag.origY + drag.origH;
    let nextX = drag.origX;
    let nextY = drag.origY;
    let nextW = drag.origW;
    let nextH = drag.origH;
    if (drag.kind === "nw") {
      nextX = Math.max(0, Math.min(rightEdge - 1, pos.x));
      nextY = Math.max(0, Math.min(bottomEdge - 1, pos.y));
      nextW = rightEdge - nextX;
      nextH = bottomEdge - nextY;
    } else if (drag.kind === "ne") {
      nextY = Math.max(0, Math.min(bottomEdge - 1, pos.y));
      nextW = Math.max(1, Math.min(safeItemWidth - drag.origX, pos.x - drag.origX));
      nextH = bottomEdge - nextY;
    } else if (drag.kind === "sw") {
      nextX = Math.max(0, Math.min(rightEdge - 1, pos.x));
      nextW = rightEdge - nextX;
      nextH = Math.max(1, Math.min(safeItemHeight - drag.origY, pos.y - drag.origY));
    } else {
      nextW = Math.max(1, Math.min(safeItemWidth - drag.origX, pos.x - drag.origX));
      nextH = Math.max(1, Math.min(safeItemHeight - drag.origY, pos.y - drag.origY));
    }
    if (presetRatio !== null) {
      const constrainedH = Math.max(1, Math.round(nextW / presetRatio));
      if (nextY + constrainedH <= safeItemHeight) {
        nextH = constrainedH;
      } else {
        nextH = Math.max(1, safeItemHeight - nextY);
        nextW = Math.max(1, Math.round(nextH * presetRatio));
      }
    }
    setCropRect(nextX, nextY, nextW, nextH);
  };

  const handleStagePointerUp = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (dragRef.current) {
      event.currentTarget.releasePointerCapture?.(event.pointerId);
      dragRef.current = null;
    }
  };

  const parseFiniteInt = (raw: string, fallback: number, minVal: number, maxVal: number): number => {
    const trimmed = raw.trim();
    if (!trimmed) return Math.max(minVal, Math.min(maxVal, fallback));
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) return Math.max(minVal, Math.min(maxVal, fallback));
    return Math.max(minVal, Math.min(maxVal, Math.round(parsed)));
  };

  const imgSrc = mediaFileUrl(item.relativePath, projectRoot);

  const dataUrlToBlob = (dataUrl: string): Blob | null => {
    const commaIdx = dataUrl.indexOf(",");
    if (commaIdx < 0) return null;
    const header = dataUrl.slice(0, commaIdx);
    const body = dataUrl.slice(commaIdx + 1);
    const mimeMatch = header.match(/^data:([^;]+)/iu);
    const mime = mimeMatch?.[1] ?? item.mime ?? "image/jpeg";
    if (!/;base64$/iu.test(header)) {
      return new Blob([decodeURIComponent(body)], { type: mime });
    }
    const binary = atob(body);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new Blob([bytes], { type: mime });
  };

  const extractCroppedPngBase64 = async (
    sx: number,
    sy: number,
    sw: number,
    sh: number,
  ): Promise<string | undefined> => {
    const { dataUrl: sourceDataUrl } = await referencesClient.readDataUrl(item.id);
    const canvas = document.createElement("canvas");
    canvas.width = sw;
    canvas.height = sh;
    const ctx = canvas.getContext("2d");
    if (ctx === null) return undefined;

    let drewWithBitmap = false;
    if (typeof createImageBitmap === "function") {
      try {
        const blob = dataUrlToBlob(sourceDataUrl);
        if (blob !== null) {
          const bitmap = await createImageBitmap(blob, { imageOrientation: "none" });
          try {
            ctx.drawImage(bitmap, sx, sy, sw, sh, 0, 0, sw, sh);
            drewWithBitmap = true;
          } finally {
            if (typeof bitmap.close === "function") bitmap.close();
          }
        }
      } catch {
        drewWithBitmap = false;
      }
    }

    if (!drewWithBitmap) {
      const cleanImg = new Image();
      const loaded = await new Promise<boolean>((resolve) => {
        const onLoad = () => {
          cleanup();
          resolve(true);
        };
        const onError = () => {
          cleanup();
          resolve(false);
        };
        const cleanup = () => {
          cleanImg.removeEventListener("load", onLoad);
          cleanImg.removeEventListener("error", onError);
        };
        cleanImg.addEventListener("load", onLoad);
        cleanImg.addEventListener("error", onError);
        cleanImg.src = sourceDataUrl;
        if (cleanImg.complete && cleanImg.naturalWidth > 0) {
          cleanup();
          resolve(true);
        }
      });
      if (!loaded) return undefined;
      ctx.drawImage(cleanImg, sx, sy, sw, sh, 0, 0, sw, sh);
    }

    const dataUrl = canvas.toDataURL("image/png");
    const commaIdx = dataUrl.indexOf(",");
    return commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
  };

  const applyCrop = async (): Promise<void> => {
    if (submitLockRef.current) return;
    submitLockRef.current = true;
    const seq = ++requestSeqRef.current;
    const targetItemId = item.id;
    setBusy(true);
    setError(null);
    try {
      const sx = parseFiniteInt(xInput, 0, 0, Math.max(0, safeItemWidth - 1));
      const sy = parseFiniteInt(yInput, 0, 0, Math.max(0, safeItemHeight - 1));
      const sw = parseFiniteInt(widthInput, 1, 1, Math.max(1, safeItemWidth - sx));
      const sh = parseFiniteInt(heightInput, 1, 1, Math.max(1, safeItemHeight - sy));
      const isPng = item.mime.toLowerCase() === "image/png";
      const croppedPngBase64 = isPng ? undefined : await extractCroppedPngBase64(sx, sy, sw, sh);
      if (!mountedRef.current || seq !== requestSeqRef.current || itemIdRef.current !== targetItemId) {
        return;
      }
      if (!isPng && !croppedPngBase64) {
        throw new Error("图片未加载完成，无法裁切");
      }
      const res = await referencesClient.crop(targetItemId, { x: sx, y: sy, width: sw, height: sh }, croppedPngBase64);
      if (!mountedRef.current || seq !== requestSeqRef.current || itemIdRef.current !== targetItemId) {
        return;
      }
      onCropped(res.item, res.crop);
      onClose();
    } catch (err: unknown) {
      if (!mountedRef.current || seq !== requestSeqRef.current || itemIdRef.current !== targetItemId) {
        return;
      }
      setError(err instanceof Error ? err.message : "裁切失败");
    } finally {
      if (mountedRef.current && seq === requestSeqRef.current) {
        submitLockRef.current = false;
        setBusy(false);
      }
    }
  };

  const parsedX = parseFiniteInt(xInput, 0, 0, Math.max(0, safeItemWidth - 1));
  const parsedY = parseFiniteInt(yInput, 0, 0, Math.max(0, safeItemHeight - 1));
  const maxCropWidth = Math.max(1, safeItemWidth - parsedX);
  const maxCropHeight = Math.max(1, safeItemHeight - parsedY);
  const parsedW = parseFiniteInt(widthInput, maxCropWidth, 1, maxCropWidth);
  const parsedH = parseFiniteInt(heightInput, maxCropHeight, 1, maxCropHeight);

  const leftPct = (parsedX / safeItemWidth) * 100;
  const topPct = (parsedY / safeItemHeight) * 100;
  const widthPct = (parsedW / safeItemWidth) * 100;
  const heightPct = (parsedH / safeItemHeight) * 100;

  return (
    <FocusTrapDialog
      label="裁切参考图"
      testId="reference-crop-dialog"
      onClose={() => {
        if (!busy) onClose();
      }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
      className="fixed inset-0 z-[80] flex items-center justify-center bg-black/60 p-4 pt-11"
    >
      <div className="wb-dialog max-h-[88dvh] w-full max-w-xl overflow-y-auto p-4 text-[var(--wb-ink)]">
        <header className="mb-3 flex items-center justify-between gap-2 border-b border-[var(--wb-hairline)] pb-2">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <Crop className="h-4 w-4" aria-hidden />
            <span>裁切参考图</span>
          </div>
          <span className="text-xs text-[var(--wb-ink-2)]">
            {`原图 ${item.width} × ${item.height} · 选区 ${parsedW} × ${parsedH}`}
          </span>
        </header>

        <div className="mb-2.5 flex flex-wrap items-center gap-1.5" role="group" aria-label="裁切比例">
          <span className="mr-1 text-xs text-[var(--wb-ink-2)]">比例</span>
          {ASPECT_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              disabled={busy}
              aria-pressed={activePreset === preset.id}
              data-testid={`crop-preset-${preset.id}`}
              onClick={() => applyAspectPreset(preset)}
              className={activePreset === preset.id ? "btn btn-sm btn-primary" : "btn btn-sm btn-soft"}
            >
              {preset.label}
            </button>
          ))}
        </div>

        <p className="mb-2 text-xs text-[var(--wb-ink-2)]">
          在画面上拖动可重新框选，拖动框内可移动，拖动四角可调整大小。原图不会被改动。
        </p>

        {imgSrc ? (
          <div className="mb-3 flex items-center justify-center overflow-hidden rounded bg-[var(--wb-stage)] p-2">
            <div
              ref={stageRef}
              className="relative inline-block max-h-64 cursor-crosshair select-none touch-none"
              data-testid="crop-interactive-stage"
              onPointerDown={handleStagePointerDown}
              onPointerMove={handleStagePointerMove}
              onPointerUp={handleStagePointerUp}
              onPointerCancel={handleStagePointerUp}
            >
              <img
                ref={imgRef}
                src={imgSrc}
                alt={item.fileName}
                draggable={false}
                className="block max-h-64 max-w-full object-contain"
                style={{ imageOrientation: "none" }}
              />
              <div
                data-testid="crop-selection-box"
                onPointerDown={handleBoxPointerDown}
                className="absolute cursor-move border-2 border-[var(--wb-accent)] shadow-[0_0_0_9999px_rgba(0,0,0,0.48)]"
                style={{
                  left: `${leftPct}%`,
                  top: `${topPct}%`,
                  width: `${widthPct}%`,
                  height: `${heightPct}%`,
                }}
              >
                {(["nw", "ne", "sw", "se"] as const).map((corner) => {
                  const posCls =
                    corner === "nw"
                      ? "-left-2 -top-2 cursor-nwse-resize"
                      : corner === "ne"
                        ? "-right-2 -top-2 cursor-nesw-resize"
                        : corner === "sw"
                          ? "-bottom-2 -left-2 cursor-nesw-resize"
                          : "-bottom-2 -right-2 cursor-nwse-resize";
                  return (
                    <button
                      key={corner}
                      type="button"
                      tabIndex={-1}
                      aria-label={`调整${corner === "nw" ? "左上" : corner === "ne" ? "右上" : corner === "sw" ? "左下" : "右下"}角`}
                      data-testid={`crop-handle-${corner}`}
                      onPointerDown={(e) => handleCornerPointerDown(corner, e)}
                      className={`absolute h-4 w-4 rounded-full border-2 border-white bg-[var(--wb-accent)] p-0 ${posCls}`}
                    />
                  );
                })}
              </div>
            </div>
          </div>
        ) : null}

        <details className="rounded border border-[var(--wb-hairline)] bg-[var(--wb-panel-2)] px-3 py-2 text-xs" data-testid="crop-exact-details">
          <summary className="cursor-pointer font-medium text-[var(--wb-ink-2)]">精确像素调整</summary>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <label className="flex flex-col gap-1">
              <span>X</span>
              <input
                type="number"
                min={0}
                max={Math.max(0, safeItemWidth - 1)}
                value={xInput}
                onChange={(e) => {
                  const raw = e.target.value;
                  if (raw === "" || Number.isFinite(Number(raw))) {
                    setXInput(raw);
                  }
                }}
                onBlur={() => {
                  const nextX = parseFiniteInt(xInput, 0, 0, Math.max(0, safeItemWidth - 1));
                  setXInput(String(nextX));
                  const nextMaxW = Math.max(1, safeItemWidth - nextX);
                  setWidthInput((prev) => String(parseFiniteInt(prev, 1, 1, nextMaxW)));
                }}
                className="field-input"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span>Y</span>
              <input
                type="number"
                min={0}
                max={Math.max(0, safeItemHeight - 1)}
                value={yInput}
                onChange={(e) => {
                  const raw = e.target.value;
                  if (raw === "" || Number.isFinite(Number(raw))) {
                    setYInput(raw);
                  }
                }}
                onBlur={() => {
                  const nextY = parseFiniteInt(yInput, 0, 0, Math.max(0, safeItemHeight - 1));
                  setYInput(String(nextY));
                  const nextMaxH = Math.max(1, safeItemHeight - nextY);
                  setHeightInput((prev) => String(parseFiniteInt(prev, 1, 1, nextMaxH)));
                }}
                className="field-input"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span>宽度</span>
              <input
                type="number"
                min={1}
                max={maxCropWidth}
                value={widthInput}
                onChange={(e) => {
                  const raw = e.target.value;
                  if (raw === "" || Number.isFinite(Number(raw))) {
                    setWidthInput(raw);
                  }
                }}
                onBlur={() => setWidthInput(String(parseFiniteInt(widthInput, 1, 1, maxCropWidth)))}
                className="field-input"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span>高度</span>
              <input
                type="number"
                min={1}
                max={maxCropHeight}
                value={heightInput}
                onChange={(e) => {
                  const raw = e.target.value;
                  if (raw === "" || Number.isFinite(Number(raw))) {
                    setHeightInput(raw);
                  }
                }}
                onBlur={() => setHeightInput(String(parseFiniteInt(heightInput, 1, 1, maxCropHeight)))}
                className="field-input"
              />
            </label>
          </div>
        </details>

        {error ? (
          <p role="alert" className="mt-3 rounded border border-[var(--wb-error)] bg-[var(--wb-error-bg)] px-2.5 py-1.5 text-xs text-[var(--wb-on-error-container)]">
            {error}
          </p>
        ) : null}

        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="btn btn-sm btn-soft"
          >
            取消
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void applyCrop()}
            className="btn btn-sm btn-primary"
          >
            <Crop className="h-3.5 w-3.5" aria-hidden />
            <span>{busy ? "裁切中…" : "裁切"}</span>
          </button>
        </div>
      </div>
    </FocusTrapDialog>
  );
}
