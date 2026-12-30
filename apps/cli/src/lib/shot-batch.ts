import fs from "fs-extra";
import path from "node:path";

import { CliUserError } from "./cli-errors.js";
import {
  CONTENT_BLOCK_NAMES,
  CONTENT_ROOT_DIRECTORY,
  SCENE_OVERVIEW_FILE,
  SHOT_GROUP_OVERVIEW_FILE,
  effectiveMaxShotSeconds
} from "./constants.js";
import { assembleContentTree } from "./content-assemble.js";
import {
  buildContentTree,
  findContentBlock,
  idNumber,
  renderAutoBlock,
  renderManualBlock,
  replaceContentBlockBody,
  resolveContentMode,
  safeShortTitle,
  sceneDirectoryName,
  shotDirectoryName,
  shotGroupDirectoryName
} from "./content-tree.js";
import { compareCodePoints, writeTextAtomic } from "./fs-utils.js";
import {
  BATCH_IMAGE_EXTENSIONS,
  ingestMediaFiles,
  selectMediaCandidate,
  validateExternalSourcePath,
  validateMediaPayload
} from "./media-ingest.js";
import { readProjectConfig, type ExtendedProjectConfig } from "./project-config.js";

export const DEFAULT_BATCH_MOTION_TEXT = "镜头极其缓慢平稳向前微推，主体与画面结构保持稳定克制";

export interface BatchShotsFromImagesOptions {
  projectRoot: string;
  sourceDir?: string;
  files?: string[];
  sceneId?: string;
  groupId?: string;
  durationSeconds?: number;
  motionText?: string;
  groupPrefix?: string;
  groupSuffix?: string;
  approve?: boolean;
  dryRun?: boolean;
}

export interface BatchShotCreatedItem {
  shotId: string;
  title: string;
  sourceFile: string;
  shotDirRelPath: string;
  shotSummaryRelPath: string;
  storyboardRelPath: string;
  keyframeTarget: string;
  approved: boolean;
  archivedRelativePath?: string;
}

export interface BatchShotsFromImagesResult {
  dryRun: boolean;
  sceneId: string;
  groupId: string;
  sceneDirectory: string;
  groupDirectory: string;
  durationSeconds: number;
  motionText: string;
  created: BatchShotCreatedItem[];
  skipped: string[];
  assembleOk?: boolean;
}

function normalizeUnitId(raw: string | undefined, prefix: "scene" | "group"): string | undefined {
  if (!raw?.trim()) return undefined;
  const trimmed = raw.trim();
  const label = prefix === "scene" ? "场" : "镜头组";
  const matched = trimmed.match(new RegExp(`^(?:${prefix}|${label})?[-_ ]?(\\d{1,4})$`, "iu"));
  if (!matched) {
    throw new CliUserError(`Invalid ${prefix} id: ${raw}. Expected e.g. ${prefix}-001 or 1.`);
  }
  return `${prefix}-${String(Number(matched[1])).padStart(3, "0")}`;
}

function titleFromImageFileName(filePath: string, fallbackIndex: number): string {
  const rawStem = path.basename(filePath, path.extname(filePath)).trim();
  const stripped = rawStem
    .replace(/^@/u, "")
    .replace(/^\d{1,4}[_\-\s.·]+/u, "")
    .replace(/_v\d{1,4}_c\d{1,3}$/iu, "")
    .trim();
  const candidate = safeShortTitle(stripped || rawStem || `画面${String(fallbackIndex).padStart(2, "0")}`);
  return candidate.length > 0 ? candidate : `画面${String(fallbackIndex).padStart(2, "0")}`;
}

async function collectInputImages(
  projectRoot: string,
  sourceDir?: string,
  files?: string[]
): Promise<{ images: string[]; skipped: string[] }> {
  const rawPaths: string[] = [];
  const skipped: string[] = [];

  if (sourceDir?.trim()) {
    const validatedDir = await validateExternalSourcePath(projectRoot, sourceDir, "directory");
    if (validatedDir === null) {
      const checkPath = path.isAbsolute(sourceDir) ? path.resolve(sourceDir) : path.resolve(projectRoot, sourceDir);
      if (!(await fs.pathExists(checkPath))) {
        throw new CliUserError(`图片目录不存在：${sourceDir}`);
      }
      throw new CliUserError(`图片目录为项目根目录、符号链接或受保护托管目录，禁止自我倍增入库：${sourceDir}`);
    }
    const entries = (await fs.readdir(validatedDir, { withFileTypes: true })).sort((a, b) =>
      compareCodePoints(a.name, b.name)
    );
    for (const entry of entries) {
      if (entry.isSymbolicLink() || !entry.isFile() || entry.name.startsWith(".")) continue;
      const ext = path.extname(entry.name).toLowerCase();
      if (!BATCH_IMAGE_EXTENSIONS.has(ext)) {
        skipped.push(entry.name);
        continue;
      }
      rawPaths.push(path.join(validatedDir, entry.name));
    }
  }

  for (const file of files ?? []) {
    const resolved = path.isAbsolute(file) ? path.resolve(file) : path.resolve(file);
    rawPaths.push(resolved);
  }

  const seen = new Set<string>();
  const images: string[] = [];
  for (const rawPath of rawPaths) {
    const dedupKey = process.platform === "win32" ? rawPath.toLowerCase() : rawPath;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);
    const validated = await validateExternalSourcePath(projectRoot, rawPath, "file");
    if (validated === null) {
      throw new CliUserError(`图片文件不存在、为符号链接或位于受保护托管目录：${rawPath}`);
    }
    const ext = path.extname(validated).toLowerCase();
    if (!BATCH_IMAGE_EXTENSIONS.has(ext)) {
      throw new CliUserError(`不支持的图片格式（仅支持 png/jpg/jpeg/webp/gif/bmp）：${rawPath}`);
    }
    const payload = await validateMediaPayload(validated, ext);
    if (!payload.ok) {
      throw new CliUserError(`图片文件校验失败（${payload.reason}）：${rawPath}`);
    }
    images.push(validated);
  }

  if (images.length === 0) {
    throw new CliUserError("未找到可用的本地图片文件；请传入图片目录或使用 --file 指定图片。");
  }
  return { images, skipped };
}

function buildSoundConstraintClause(config: ExtendedProjectConfig | null, groupSuffix?: string): string {
  const suffix = groupSuffix ?? "";
  const parts: string[] = [];
  if (config?.video_keep_ambient === true && !suffix.includes("环境声")) parts.push("保留自然环境声");
  if (config?.video_no_music !== false && !suffix.includes("无配乐")) parts.push("无配乐");
  if (config?.video_no_subtitle !== false && !suffix.includes("无字幕")) parts.push("无字幕");
  return parts.length > 0 ? `。${parts.join("、")}。` : "。";
}

function renderSceneOverviewDoc(sceneId: string): string {
  const sceneNum = sceneId.replace(/^scene-/u, "");
  return [
    `# 场-${sceneNum} 场总览`,
    "",
    "## 文件用途",
    "",
    "- 汇总本场下辖镜头组；由 `shot batch-from-images` 自动创建或复用。",
    "",
    "## 场镜头组表",
    "",
    renderAutoBlock(
      CONTENT_BLOCK_NAMES.sceneGroups,
      "| 镜头组 | 内容 | 镜头数 | 打开 |\n| --- | --- | --- | --- |"
    ),
    ""
  ].join("\n");
}

function renderGroupOverviewDoc(
  groupId: string,
  groupPrefix?: string,
  groupSuffix?: string
): string {
  const groupNum = groupId.replace(/^group-/u, "");
  const lines = [
    `# 镜头组-${groupNum} 镜头组总览`,
    "",
    "## 文件用途",
    "",
    "- 汇总本组并列镜头；如需全组共用的前段、后段或负面约束，可在下方可选人工区块维护。",
    "",
    "## 组镜头表",
    "",
    renderAutoBlock(
      CONTENT_BLOCK_NAMES.groupShots,
      "| 顺序 | 镜头 | 内容 | 分镜数 | 打开 |\n| --- | --- | --- | --- | --- |"
    ),
    ""
  ];
  if (groupPrefix?.trim()) {
    lines.push("## 组公共前段", "", renderManualBlock(CONTENT_BLOCK_NAMES.groupPromptBefore, groupPrefix.trim()), "");
  }
  if (groupSuffix?.trim()) {
    lines.push("## 组公共后段", "", renderManualBlock(CONTENT_BLOCK_NAMES.groupPromptAfter, groupSuffix.trim()), "");
  }
  return lines.join("\n");
}

function upsertGroupSharedManualBlock(raw: string, heading: string, blockName: string, body: string): string {
  if (findContentBlock(raw, blockName, "manual")) {
    return replaceContentBlockBody(raw, blockName, body, "manual") ?? raw;
  }
  const suffix = `\n\n## ${heading}\n\n${renderManualBlock(blockName, body)}\n`;
  return raw.replace(/\s*$/u, "") + suffix;
}

function renderShotSummaryDoc(input: {
  shotNumPadded: string;
  title: string;
  watchOrder: number;
  durationSeconds: number;
}): string {
  return [
    `# 镜头-${input.shotNumPadded}：${input.title}`,
    "",
    `- 观看顺序：${String(input.watchOrder)}`,
    `- 目标时长：${String(input.durationSeconds)} 秒`,
    "",
    "## 分镜速览",
    "",
    renderAutoBlock(CONTENT_BLOCK_NAMES.shotSegmentDigest, "（待整理）"),
    "",
    "## 图片提示词",
    "",
    renderAutoBlock(CONTENT_BLOCK_NAMES.shotImagePrompts, "（待整理）"),
    "",
    "## 镜头段拼装",
    "",
    renderAutoBlock(CONTENT_BLOCK_NAMES.shotSegments, "（待整理）"),
    "",
    "## 视频提示词前段",
    "",
    renderManualBlock(CONTENT_BLOCK_NAMES.shotPromptBefore, ""),
    "",
    "## 整镜介绍",
    "",
    renderManualBlock(CONTENT_BLOCK_NAMES.shotIntroduction, ""),
    "",
    "## 视频提示词后段",
    "",
    renderManualBlock(CONTENT_BLOCK_NAMES.shotPromptAfter, ""),
    "",
    "## 自定义负面约束",
    "",
    renderManualBlock(CONTENT_BLOCK_NAMES.customNegatives, ""),
    "",
    "## 完整视频提示词预览",
    "",
    renderAutoBlock(CONTENT_BLOCK_NAMES.shotVideoPromptPreview, "```text\n（待整理）\n```"),
    ""
  ].join("\n");
}

function renderStoryboardDoc(input: {
  title: string;
  durationSeconds: number;
  motionText: string;
  soundClause: string;
}): string {
  return [
    `# 分镜-01：${input.title}`,
    "",
    "## 一、本段正文（画面与动作）",
    "",
    "- **景别**：中景",
    `- **画面与动作**：以已选本地成品图「${input.title}」为画面基础，保持原有构图与主体形态稳定，${input.motionText}`,
    `- **分镜时长**：${String(input.durationSeconds)} 秒`,
    "",
    "## 二、关键帧",
    "",
    "#### 关键帧 01",
    "",
    "- 对应分镜：1",
    `- 关键时刻：${input.title}（本地成品图已就绪，直绑图生视频）`,
    "",
    "```text",
    "（画布对话直接生成：本镜已直接导入本地成品图作为关键帧，无需再次生图）",
    "```",
    "",
    "## 三、视频提示词片段",
    "",
    "```text",
    `镜头1：${input.motionText}${input.soundClause}`,
    "```",
    ""
  ].join("\n");
}

/**
 * 一键把一组本地成品图片导入现有四层骨架（场/镜头组/镜头-NNN/分镜-01），
 * 不伪造任何 Step 2 设定实体，直接收编并（默认）审过选用为本地关键帧后刷新总单，
 * 让项目直接落到 Step 5 视频就绪状态。
 */
export async function createShotsFromImages(
  options: BatchShotsFromImagesOptions
): Promise<BatchShotsFromImagesResult> {
  const projectRoot = path.resolve(options.projectRoot);
  if (!(await fs.pathExists(projectRoot))) {
    throw new CliUserError(`项目目录不存在：${projectRoot}`);
  }
  const resolution = await resolveContentMode(projectRoot);
  if (!resolution.supported || resolution.mode !== "content-tree") {
    throw new CliUserError("当前项目不是受支持的内容树格式（content.format_version: 1），无法批量创建镜头。");
  }
  const { config, issues: configIssues } = await readProjectConfig(projectRoot);
  if (!config) {
    throw new CliUserError(configIssues[0]?.message ?? "项目缺少有效的 project.config.yaml。");
  }
  const extConfig = config as ExtendedProjectConfig;
  const maxSeconds = effectiveMaxShotSeconds(config);
  const durationSeconds = options.durationSeconds ?? 5;
  if (!Number.isInteger(durationSeconds) || durationSeconds < 1) {
    throw new CliUserError(`--duration 必须是 >= 1 的整数秒（收到：${String(durationSeconds)}）。`);
  }
  if (durationSeconds > maxSeconds) {
    throw new CliUserError(
      `--duration (${String(durationSeconds)} 秒) 超过项目上限 platforms.video.max_shot_seconds (${String(maxSeconds)} 秒)。`
    );
  }
  const rawMotionText = options.motionText?.trim() || DEFAULT_BATCH_MOTION_TEXT;
  const motionText = rawMotionText.replace(/[。！？.!?;；]+$/u, "").trim() || DEFAULT_BATCH_MOTION_TEXT;
  const shouldApprove = options.approve !== false;
  const dryRun = options.dryRun === true;
  const soundClause = buildSoundConstraintClause(extConfig, options.groupSuffix);

  const { images, skipped } = await collectInputImages(projectRoot, options.sourceDir, options.files);

  const tree = (await fs.pathExists(resolution.contentRoot))
    ? await buildContentTree(projectRoot)
    : null;
  const requestedSceneId = normalizeUnitId(options.sceneId, "scene");
  const requestedGroupId = normalizeUnitId(options.groupId, "group");
  const existingScene = requestedSceneId
    ? tree?.scenes.find((s) => s.sceneId === requestedSceneId)
    : tree?.scenes[0];
  const sceneId = requestedSceneId ?? existingScene?.sceneId ?? "scene-001";
  const sceneDirectory = existingScene?.directoryName ?? sceneDirectoryName(sceneId);
  const existingGroup = requestedGroupId
    ? existingScene?.groups.find((g) => g.groupId === requestedGroupId)
    : existingScene?.groups[0];
  const groupId = requestedGroupId ?? existingGroup?.groupId ?? "group-001";
  const groupDirectory = existingGroup?.directoryName ?? shotGroupDirectoryName(groupId);

  const existingMaxShotNum = (tree?.shots ?? []).reduce((max, shot) => {
    const num = idNumber(shot.shotId) ?? 0;
    return num > max ? num : max;
  }, 0);

  const sceneDirAbs = path.join(projectRoot, CONTENT_ROOT_DIRECTORY, sceneDirectory);
  const groupDirAbs = path.join(sceneDirAbs, groupDirectory);
  const sceneOverviewAbs = path.join(sceneDirAbs, SCENE_OVERVIEW_FILE);
  const groupOverviewAbs = path.join(groupDirAbs, SHOT_GROUP_OVERVIEW_FILE);

  const created: BatchShotCreatedItem[] = [];
  for (let idx = 0; idx < images.length; idx += 1) {
    const imagePath = images[idx]!;
    const shotNum = existingMaxShotNum + idx + 1;
    const shotNumPadded = String(shotNum).padStart(3, "0");
    const shotId = `shot-${shotNumPadded}`;
    const title = titleFromImageFileName(imagePath, shotNum);
    const shotDirName = shotDirectoryName(shotId, title);
    const shotDirRelPath = path.posix.join(CONTENT_ROOT_DIRECTORY, sceneDirectory, groupDirectory, shotDirName);
    const summaryFileName = `00_${shotDirName}.md`;
    const shotSummaryRelPath = path.posix.join(shotDirRelPath, summaryFileName);
    const storyboardRelPath = path.posix.join(shotDirRelPath, "分镜-01.md");
    const keyframeTarget = `镜头-${shotNumPadded}/关键帧-01`;

    if (!dryRun) {
      if (!(await fs.pathExists(sceneOverviewAbs))) {
        await writeTextAtomic(sceneOverviewAbs, renderSceneOverviewDoc(sceneId));
      }
      if (!(await fs.pathExists(groupOverviewAbs))) {
        await writeTextAtomic(
          groupOverviewAbs,
          renderGroupOverviewDoc(groupId, options.groupPrefix, options.groupSuffix)
        );
      } else if (options.groupPrefix?.trim() || options.groupSuffix?.trim()) {
        let groupRaw = await fs.readFile(groupOverviewAbs, "utf8");
        if (options.groupPrefix?.trim()) {
          groupRaw = upsertGroupSharedManualBlock(
            groupRaw,
            "组公共前段",
            CONTENT_BLOCK_NAMES.groupPromptBefore,
            options.groupPrefix.trim()
          );
        }
        if (options.groupSuffix?.trim()) {
          groupRaw = upsertGroupSharedManualBlock(
            groupRaw,
            "组公共后段",
            CONTENT_BLOCK_NAMES.groupPromptAfter,
            options.groupSuffix.trim()
          );
        }
        await writeTextAtomic(groupOverviewAbs, groupRaw);
      }
      const shotDirAbs = path.join(groupDirAbs, shotDirName);
      await writeTextAtomic(
        path.join(shotDirAbs, summaryFileName),
        renderShotSummaryDoc({ shotNumPadded, title, watchOrder: shotNum, durationSeconds })
      );
      await writeTextAtomic(
        path.join(shotDirAbs, "分镜-01.md"),
        renderStoryboardDoc({ title, durationSeconds, motionText, soundClause })
      );
    }

    const ingestRes = await ingestMediaFiles({
      projectRoot,
      targets: [keyframeTarget],
      files: [imagePath],
      dryRun,
      note: "由 shot batch-from-images 批量导入为本地成品关键帧"
    });
    const ext = path.extname(imagePath).toLowerCase() || ".png";
    const archivedRelativePath = dryRun
      ? path.posix.join(
          "04_关键帧生成",
          sceneDirectory,
          groupDirectory,
          shotDirName,
          `${shotDirName}_关键帧-01_v001_c01${ext}`
        )
      : ingestRes.items[0]?.relativePath;

    let approved = false;
    if (shouldApprove && !dryRun) {
      await selectMediaCandidate({
        projectRoot,
        target: keyframeTarget,
        note: "shot batch-from-images 默认确认选用"
      });
      approved = true;
    } else if (shouldApprove && dryRun) {
      approved = true;
    }

    created.push({
      shotId,
      title,
      sourceFile: imagePath,
      shotDirRelPath,
      shotSummaryRelPath,
      storyboardRelPath,
      keyframeTarget,
      approved,
      ...(archivedRelativePath ? { archivedRelativePath } : {})
    });
  }

  let assembleOk: boolean | undefined;
  if (!dryRun) {
    const assembled = await assembleContentTree(projectRoot, { skipBackup: true });
    assembleOk = assembled.ok;
  }

  return {
    dryRun,
    sceneId,
    groupId,
    sceneDirectory,
    groupDirectory,
    durationSeconds,
    motionText,
    created,
    skipped,
    ...(assembleOk !== undefined ? { assembleOk } : {})
  };
}

export function renderBatchShotsSummary(result: BatchShotsFromImagesResult): string {
  const lines = [
    result.dryRun
      ? `批量建镜预览（未写入任何文件）：将创建 ${String(result.created.length)} 个并列镜头`
      : `批量建镜完成：已创建 ${String(result.created.length)} 个并列镜头（${result.sceneDirectory}/${result.groupDirectory}）`
  ];
  for (const item of result.created) {
    const status = item.approved ? "已审选用" : "待人工审选";
    lines.push(
      `  - ${item.shotId}（${item.title}）→ ${item.keyframeTarget} [${status}]${
        item.archivedRelativePath ? ` · ${item.archivedRelativePath}` : ""
      }`
    );
  }
  if (result.skipped.length > 0) {
    lines.push(`  跳过非图片文件：${result.skipped.join("、")}`);
  }
  if (!result.dryRun) {
    lines.push(
      `  内容树整理：${result.assembleOk ? "成功" : "存在提醒（请运行 content check 或 verify 查看）"}`
    );
  }
  return lines.join("\n");
}
