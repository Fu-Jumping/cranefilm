// 批量从本地图片建立并列镜头服务：复用 CLI createShotsFromImages，并在写盘后同步外部审阅基线。
import { existsSync } from "node:fs";
import { readdir } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";

import {
  CONTENT_ROOT_DIRECTORY,
  SCENE_OVERVIEW_FILE,
  SHOT_GROUP_OVERVIEW_FILE,
  STEP4_PROMPT_SHEET_REL_PATH,
  STEP5_PROMPT_SHEET_REL_PATH,
} from "cranefilm/lib/constants";
import { mediaRecordsDirectory } from "cranefilm/lib/media-records";
import { createShotsFromImages, type BatchShotsFromImagesResult } from "cranefilm/lib/shot-batch";

import { syncBaselineAfterDesktopWrite } from "./external-review-service.js";
import { withProjectWriteLock } from "./project-write-lock.js";

export const batchFromImagesInputSchema = z.object({
  sourceDir: z.string().trim().min(1).max(1_000).optional(),
  files: z.array(z.string().trim().min(1).max(1_000)).max(200).optional(),
  sceneId: z.string().trim().min(1).max(40).optional(),
  groupId: z.string().trim().min(1).max(40).optional(),
  durationSeconds: z.number().int().min(1).max(300).optional(),
  motionText: z.string().trim().max(1_000).optional(),
  groupPrefix: z.string().trim().max(4_000).optional(),
  groupSuffix: z.string().trim().max(4_000).optional(),
  approve: z.boolean().optional(),
  dryRun: z.boolean().optional(),
}).strict().refine(
  (value) => Boolean(value.sourceDir) || (Array.isArray(value.files) && value.files.length > 0),
  { message: "请至少选择一个图片文件夹或一组图片文件。" },
);

export type BatchFromImagesInput = z.infer<typeof batchFromImagesInputSchema>;
export type { BatchShotsFromImagesResult };

export class BatchFromImagesError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
    this.name = "BatchFromImagesError";
  }
}

async function listMediaRecordRelPaths(projectRoot: string): Promise<string[]> {
  const dirAbs = path.join(projectRoot, ...mediaRecordsDirectory.split("/"));
  if (!existsSync(dirAbs)) return [];
  const entries = await readdir(dirAbs, { withFileTypes: true }).catch(() => []);
  return entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
    .map((entry) => path.posix.join(mediaRecordsDirectory, entry.name));
}

export async function runBatchShotsFromImages(
  projectRoot: string,
  rawInput: unknown,
): Promise<BatchShotsFromImagesResult> {
  const parsed = batchFromImagesInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new BatchFromImagesError(
      "batch-images-invalid-input",
      `批量导入参数不合法：${parsed.error.issues.map((issue) => issue.message).join("；")}`,
    );
  }
  const input = parsed.data;
  const root = path.resolve(projectRoot);

  if (input.dryRun === true) {
    return createShotsFromImages({
      projectRoot: root,
      ...(input.sourceDir !== undefined ? { sourceDir: input.sourceDir } : {}),
      ...(input.files !== undefined ? { files: input.files } : {}),
      ...(input.sceneId !== undefined ? { sceneId: input.sceneId } : {}),
      ...(input.groupId !== undefined ? { groupId: input.groupId } : {}),
      ...(input.durationSeconds !== undefined ? { durationSeconds: input.durationSeconds } : {}),
      ...(input.motionText !== undefined ? { motionText: input.motionText } : {}),
      ...(input.groupPrefix !== undefined ? { groupPrefix: input.groupPrefix } : {}),
      ...(input.groupSuffix !== undefined ? { groupSuffix: input.groupSuffix } : {}),
      ...(input.approve !== undefined ? { approve: input.approve } : {}),
      dryRun: true,
    });
  }

  return withProjectWriteLock(root, async () => {
    const beforeMediaRecords = new Set(await listMediaRecordRelPaths(root));
    const result = await createShotsFromImages({
      projectRoot: root,
      ...(input.sourceDir !== undefined ? { sourceDir: input.sourceDir } : {}),
      ...(input.files !== undefined ? { files: input.files } : {}),
      ...(input.sceneId !== undefined ? { sceneId: input.sceneId } : {}),
      ...(input.groupId !== undefined ? { groupId: input.groupId } : {}),
      ...(input.durationSeconds !== undefined ? { durationSeconds: input.durationSeconds } : {}),
      ...(input.motionText !== undefined ? { motionText: input.motionText } : {}),
      ...(input.groupPrefix !== undefined ? { groupPrefix: input.groupPrefix } : {}),
      ...(input.groupSuffix !== undefined ? { groupSuffix: input.groupSuffix } : {}),
      ...(input.approve !== undefined ? { approve: input.approve } : {}),
      dryRun: false,
    });

    const afterMediaRecords = await listMediaRecordRelPaths(root);
    const createdMediaRecords = afterMediaRecords.filter((relPath) => !beforeMediaRecords.has(relPath));

    const touchedRelPaths = new Set<string>([
      `${CONTENT_ROOT_DIRECTORY}/00_镜头总表.md`,
      `${CONTENT_ROOT_DIRECTORY}/01_分镜总表.md`,
      `${CONTENT_ROOT_DIRECTORY}/${result.sceneDirectory}/${SCENE_OVERVIEW_FILE}`,
      `${CONTENT_ROOT_DIRECTORY}/${result.sceneDirectory}/${result.groupDirectory}/${SHOT_GROUP_OVERVIEW_FILE}`,
      STEP4_PROMPT_SHEET_REL_PATH,
      STEP5_PROMPT_SHEET_REL_PATH,
      ...createdMediaRecords,
    ]);
    for (const item of result.created) {
      touchedRelPaths.add(item.shotSummaryRelPath);
      touchedRelPaths.add(item.storyboardRelPath);
      if (item.archivedRelativePath) {
        touchedRelPaths.add(item.archivedRelativePath);
      }
    }
    await syncBaselineAfterDesktopWrite(root, [...touchedRelPaths]);
    return result;
  });
}
