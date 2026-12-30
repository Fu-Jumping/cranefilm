import fs from "fs-extra";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test } from "vitest";

import { createProject } from "../src/lib/init.js";
import { buildLibTvPlan } from "../src/lib/libtv/assets.js";
import { importBatchMediaFiles, renderMediaIngestSummary } from "../src/lib/media-ingest.js";
import { mediaIdentityCanonicalKey } from "../src/lib/media-records.js";
import { createShotsFromImages } from "../src/lib/shot-batch.js";
import { verifyProject } from "../src/lib/verify.js";

const tempRoots: string[] = [];

afterEach(async () => {
  await Promise.all(tempRoots.splice(0).map((dir) => fs.remove(dir)));
});

/** 最小合法 1x1 PNG（无损头+IHDR+IDAT+IEND）。 */
const MINIMAL_PNG = Buffer.from(
  "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082",
  "hex"
);

function buildMinimalMp4Buffer(durationMs = 3000): Buffer {
  const box = (type: string, payload: Buffer): Buffer => {
    const out = Buffer.alloc(8 + payload.length);
    out.writeUInt32BE(out.length, 0);
    out.write(type, 4, "ascii");
    payload.copy(out, 8);
    return out;
  };
  const ftyp = box("ftyp", Buffer.from("isom\x00\x00\x02\x00isomiso2mp41", "latin1"));
  const mvhdPayload = Buffer.alloc(100);
  mvhdPayload.writeUInt32BE(1000, 12);
  mvhdPayload.writeUInt32BE(durationMs, 16);
  const moov = box("moov", box("mvhd", mvhdPayload));
  return Buffer.concat([ftyp, moov]);
}

describe("shot batch-from-images & media import-batch keyframe/video upgrades", () => {
  test("creates 4 parallel shots from local PNGs with zero Step 2 entities, passes verify --step 5, and plans 0 paid keyframes in libtv", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "cranefilm-shot-batch-"));
    tempRoots.push(root);
    const imagesDir = path.join(root, "input-images");
    await fs.ensureDir(imagesDir);
    const names = ["01_春山烟雨.png", "02_夏荷微风.png", "03_秋林晚照.png", "04_寒江独钓.png"];
    for (const [idx, name] of names.entries()) {
      const content = Buffer.from(MINIMAL_PNG);
      await fs.writeFile(path.join(imagesDir, name), content);
      void idx;
    }

    const projectRoot = await createProject({
      targetRoot: root,
      projectName: "四时古画动起来",
      pack: "official-ai-video",
      ide: "codex",
      imagePlatform: "none",
      videoPlatform: "seedance",
      startFrom: "script",
      keyframeMode: "skip"
    });

    const dryRun = await createShotsFromImages({
      projectRoot,
      sourceDir: imagesDir,
      durationSeconds: 5,
      groupPrefix: "保持古画原有笔触与留白。",
      groupSuffix: "整体色彩克制沉静。",
      dryRun: true
    });
    expect(dryRun.created).toHaveLength(4);
    expect(dryRun.created[0]?.archivedRelativePath).toBe(
      "04_关键帧生成/场-001/镜头组-001/镜头-001_春山烟雨/镜头-001_春山烟雨_关键帧-01_v001_c01.png"
    );
    expect(await fs.pathExists(path.join(projectRoot, "03_分镜与镜头/场-001"))).toBe(false);

    const res = await createShotsFromImages({
      projectRoot,
      sourceDir: imagesDir,
      durationSeconds: 5,
      motionText: "镜头缓慢平稳微推，水面与雾气轻缓流动。",
      groupPrefix: "保持古画原有笔触与留白。",
      groupSuffix: "整体色彩克制沉静，无配乐、无字幕。"
    });
    expect(res.dryRun).toBe(false);
    expect(res.assembleOk).toBe(true);
    expect(res.created.map((item) => item.shotId)).toEqual(["shot-001", "shot-002", "shot-003", "shot-004"]);
    expect(res.created.every((item) => item.approved)).toBe(true);
    // Zero fake Step 2 entities created
    expect(await fs.pathExists(path.join(projectRoot, "02_世界设定/场景/春山烟雨"))).toBe(false);

    // Group shared prefix/suffix inherited into Step 5 prompt sheet
    const step5 = await fs.readFile(path.join(projectRoot, "05_视频生成/00_视频发片提示词总单.md"), "utf8");
    expect(step5).toContain("保持古画原有笔触与留白。");
    expect(step5).toContain("整体色彩克制沉静，无配乐、无字幕。");
    expect(step5).not.toContain("。。");
    // No duplicate 无配乐、无字幕 appended into storyboard segment when groupSuffix already includes them
    const sb1 = await fs.readFile(path.join(projectRoot, res.created[0]!.storyboardRelPath), "utf8");
    expect(sb1).not.toContain("。。");
    expect(sb1).not.toContain("无配乐、无字幕");
    // No hardcoded character-triview copy when no character-triview asset is bound
    expect(step5).not.toContain("不得改变角色三视图已定的脸型、发型与服装主色。");
    expect(step5).not.toContain("只使用项目内已登记的角色三视图与场景图");

    const verification = await verifyProject({
      projectRoot,
      ide: "codex",
      pack: "official-ai-video",
      step: 5
    });
    expect(verification.issues).toEqual([]);
    expect(verification.ok).toBe(true);

    const libtvPlan = await buildLibTvPlan(projectRoot);
    expect(libtvPlan.keyframes).toHaveLength(0);
    expect(libtvPlan.videos).toHaveLength(4);
    expect(libtvPlan.videos.every((video) => (video.localKeyframes?.length ?? 0) === 1)).toBe(true);
  });

  test("media import-batch supports --category keyframe and video with --map-by-order and --start-shot, and dry-run reference summary uses future tense", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "cranefilm-import-order-"));
    tempRoots.push(root);
    const kfDir = path.join(root, "kf-dir");
    const vidDir = path.join(root, "vid-dir");
    await fs.ensureDir(kfDir);
    await fs.ensureDir(vidDir);
    await fs.writeFile(path.join(kfDir, "a.png"), MINIMAL_PNG);
    await fs.writeFile(path.join(kfDir, "b.png"), MINIMAL_PNG);
    await fs.writeFile(path.join(vidDir, "clip-1.mp4"), buildMinimalMp4Buffer(3000));

    const projectRoot = await createProject({
      targetRoot: root,
      projectName: "导入顺序测试",
      pack: "official-ai-video",
      ide: "codex",
      imagePlatform: "none",
      videoPlatform: "seedance",
      startFrom: "script",
      keyframeMode: "skip"
    });

    const kfRes = await importBatchMediaFiles({
      projectRoot,
      sourceDir: kfDir,
      category: "keyframe",
      mapByOrder: true,
      startShotNumber: 3
    });
    expect(kfRes.items.map((item) => `${item.identity.objectId}/${item.identity.purpose}`)).toEqual([
      "镜头-003/关键帧-01",
      "镜头-004/关键帧-01"
    ]);
    expect(kfRes.items.map((item) => mediaIdentityCanonicalKey(item.identity))).toEqual([
      "keyframe:shot-003/keyframe-01",
      "keyframe:shot-004/keyframe-01"
    ]);
    expect(kfRes.items.every((item) => item.category === "keyframe" && !item.needsReview)).toBe(true);

    const vidRes = await importBatchMediaFiles({
      projectRoot,
      sourceDir: vidDir,
      category: "video",
      mapByOrder: true,
      startShotNumber: 2
    });
    expect(vidRes.items.map((item) => item.identity.objectId)).toEqual(["镜头-002"]);
    expect(mediaIdentityCanonicalKey(vidRes.items[0]!.identity)).toBe("video:shot-002/视频");
    expect(vidRes.items[0]?.category).toBe("video");

    const drySummary = renderMediaIngestSummary({
      dryRun: true,
      items: [],
      skipped: [],
      references: [
        {
          deduplicated: false,
          kind: "image",
          storageBucket: "references",
          record: {
            id: "ref-1",
            fileName: "demo.png",
            mediaKind: "image",
            mime: "image/png",
            relativePath: "assets/library/references/demo.png",
            title: "demo",
            sha256: "0".repeat(64),
            dHash: "0".repeat(16),
            width: 1,
            height: 1,
            bytes: 1,
            sizeBytes: 1,
            origin: "external",
            sourceNote: "",
            crops: [],
            usages: [],
            createdAt: "",
            updatedAt: ""
          }
        }
      ]
    });
    expect(drySummary).toContain("将登记至 .cranefilm/references.json");
    expect(drySummary).not.toContain("已登记至 .cranefilm/references.json");
  });
});
