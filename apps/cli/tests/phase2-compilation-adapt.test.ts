import fs from "fs-extra";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import YAML from "yaml";

import {
  assembleContentTree,
  collectShotNegativeConstraints,
  loadMaterialIndex,
  shotReferenceAssets
} from "../src/lib/content-assemble.js";
import { buildContentTree, renderAutoBlock, renderManualBlock } from "../src/lib/content-tree.js";
import { createProject } from "../src/lib/init.js";
import { extractEdlEntries } from "../src/lib/jianying-edl.js";
import { discoverAnchorAssets } from "../src/lib/libtv/assets.js";
import { extractReferenceAssets, findMissingCharacterTriViews } from "../src/lib/reference-assets.js";
import type { Platform } from "../src/lib/types.js";
import { verifyProject } from "../src/lib/verify.js";

const tempRoots: string[] = [];

afterEach(async () => {
  await Promise.all(tempRoots.splice(0).map((dir) => fs.remove(dir)));
});

const MINIMAL_PNG = Buffer.from(
  "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082",
  "hex"
);

async function createTempProject(options: {
  name: string;
  imagePlatform?: Platform;
  videoPlatform?: Platform;
  keyframeMode?: "all" | "on_demand" | "skip";
  extraConfig?: Record<string, unknown>;
}): Promise<string> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "cranefilm-phase2-adapt-"));
  tempRoots.push(root);
  const projectRoot = await createProject({
    targetRoot: root,
    projectName: options.name,
    pack: "official-ai-video",
    ide: "codex",
    imagePlatform: options.imagePlatform ?? "openai",
    videoPlatform: options.videoPlatform ?? "seedance",
    startFrom: "script",
    ...(options.keyframeMode ? { keyframeMode: options.keyframeMode } : {})
  });
  if (options.extraConfig) {
    const configPath = path.join(projectRoot, "project.config.yaml");
    const parsed = YAML.parse(await fs.readFile(configPath, "utf8")) as Record<string, unknown>;
    await fs.writeFile(configPath, YAML.stringify({ ...parsed, ...options.extraConfig }), "utf8");
  }
  return projectRoot;
}

describe("Phase 2 compilation & data-driven adaptation regressions", () => {
  test("non-face Step 2 assets (背影图/比例尺图/设定图) are recognized, indexed, and discovered without tri-view errors", async () => {
    const projectRoot = await createTempProject({ name: "non-face-refs" });
    const explorerDir = path.join(projectRoot, "02_世界设定", "角色", "探险者");
    await fs.ensureDir(explorerDir);
    await fs.writeFile(path.join(explorerDir, "探险者背影图.png"), MINIMAL_PNG);
    await fs.writeFile(path.join(explorerDir, "探险者比例尺图.png"), MINIMAL_PNG);
    await fs.writeFile(path.join(explorerDir, "世界观设定图.png"), MINIMAL_PNG);

    const explorerMd = [
      "# 探险者",
      "",
      "- ID：chr-111111111111111111111111",
      "- 主角色：否",
      "- 参考图：",
      "  - `@探险者背影图` → [探险者背影图.png](./探险者背影图.png)",
      "  - `@探险者比例尺图` → [探险者比例尺图.png](./探险者比例尺图.png)",
      "  - `@世界观设定图` → [世界观设定图.png](./世界观设定图.png)",
      "- 画面中必须避免的内容：禁止改变原画构图、画风、笔触和主体造型",
      ""
    ].join("\n");
    await fs.writeFile(path.join(explorerDir, "00_探险者.md"), explorerMd, "utf8");

    expect(findMissingCharacterTriViews(explorerMd)).toEqual([]);
    const tokens = extractReferenceAssets(explorerMd);
    expect(tokens.map((item) => item.token)).toEqual([
      "@探险者背影图",
      "@探险者比例尺图",
      "@世界观设定图"
    ]);
    expect(tokens.every((item) => item.kind === "reference-image")).toBe(true);

    const assembled = await assembleContentTree(projectRoot);
    expect(assembled.ok).toBe(true);

    const overview = await fs.readFile(path.join(projectRoot, "02_世界设定", "00_设定总表.md"), "utf8");
    expect(overview).toContain("探险者");
    expect(overview).toContain("@探险者背影图");
    expect(overview).toContain("@探险者比例尺图");

    const anchors = await discoverAnchorAssets(projectRoot);
    const anchorTokens = anchors.map((item) => item.token);
    expect(anchorTokens).toContain("@探险者背影图");
    expect(anchorTokens).toContain("@探险者比例尺图");
    expect(anchorTokens).toContain("@世界观设定图");
  });

  test("all 8 config fields, style->风格图 defects, compound prohibition, and group shared blocks flow cleanly into Step 4/5 and pass verify", async () => {
    const projectRoot = await createTempProject({
      name: "config-and-group-blocks",
      imagePlatform: "openai",
      videoPlatform: "seedance",
      extraConfig: {
        style_mode: "reference",
        image_avoid_words: ["荧光紫边框", "现代路灯"],
        turnaround_keep_white_bg: false,
        video_no_music: false,
        video_no_subtitle: false,
        video_keep_ambient: true,
        video_style_limit: ["避免赛博朋克霓虹"],
        video_include_seg_duration: true
      }
    });

    // Style entity with known defect + character tri-view to exercise turnaround_keep_white_bg: false
    const styleDir = path.join(projectRoot, "02_世界设定", "风格", "水墨博物");
    await fs.ensureDir(styleDir);
    await fs.writeFile(path.join(styleDir, "水墨博物风格图.png"), MINIMAL_PNG);
    await fs.writeFile(
      path.join(styleDir, "00_水墨博物.md"),
      [
        "# 水墨博物",
        "",
        "- ID：sty-222222222222222222222222",
        "- 风格参考图：`@水墨博物风格图` → [水墨博物风格图.png](./水墨博物风格图.png)",
        "- 画面中必须避免的内容：宣纸污渍过多",
        ""
      ].join("\n"),
      "utf8"
    );

    const charDir = path.join(projectRoot, "02_世界设定", "角色", "观测者");
    await fs.ensureDir(charDir);
    await fs.writeFile(path.join(charDir, "观测者三视图.png"), MINIMAL_PNG);
    await fs.writeFile(
      path.join(charDir, "00_观测者.md"),
      [
        "# 观测者",
        "",
        "- ID：chr-333333333333333333333333",
        "- 主角色：是",
        "- 三视图引用：`@观测者三视图` → [观测者三视图.png](./观测者三视图.png)",
        "- 画面中必须避免的内容：禁止改变原画构图、画风、笔触和主体造型",
        ""
      ].join("\n"),
      "utf8"
    );

    const sceneDir = path.join(projectRoot, "03_分镜与镜头", "场-001_巨兽盘点");
    const groupDir = path.join(sceneDir, "镜头组-001_北欧冰原");
    const shotDir = path.join(groupDir, "镜头-001_芬里尔");
    await fs.ensureDir(shotDir);
    await fs.writeFile(path.join(sceneDir, "00_场总览.md"), "# 场-001：巨兽盘点\n\n" + renderAutoBlock("场镜头组表", "（待刷新）") + "\n", "utf8");
    await fs.writeFile(
      path.join(groupDir, "00_镜头组总览.md"),
      [
        "# 镜头组-001：北欧冰原",
        "",
        renderAutoBlock("组镜头表", "（待刷新）"),
        "",
        renderManualBlock("组公共前段", "组级公共前段：统一冷青色北欧博物画风，@观测者三视图 作为前景比例尺。"),
        "",
        renderManualBlock("组公共后段", "组级公共后段：空气透视自然，风雪颗粒细腻。"),
        "",
        renderManualBlock("组公共负面约束", "组级排除现代铁塔"),
        ""
      ].join("\n"),
      "utf8"
    );
    await fs.writeFile(
      path.join(shotDir, "00_镜头-001.md"),
      [
        "# 镜头 001：芬里尔",
        "",
        "- 观看顺序：1",
        "- 目标时长：8 秒",
        "",
        renderAutoBlock("分镜速览", "（待刷新）"),
        "",
        renderAutoBlock("图片提示词", "（待刷新）"),
        "",
        renderManualBlock("视频提示词前段", ""),
        "",
        renderManualBlock("整镜介绍", "巨狼伏于冰崖前方。"),
        "",
        renderAutoBlock("镜头段拼装", "（待刷新）"),
        "",
        renderManualBlock("视频提示词后段", ""),
        "",
        renderManualBlock("自定义负面约束", ""),
        "",
        renderAutoBlock("完整视频提示词预览", "（待刷新）"),
        ""
      ].join("\n"),
      "utf8"
    );
    await fs.writeFile(
      path.join(shotDir, "分镜-01.md"),
      [
        "# 分镜-01",
        "",
        "## 一、本段正文（画面与动作）",
        "",
        "- **画面与动作**：风雪中 @观测者三视图 仰望巨大的冰原巨狼。",
        "- **分镜时长**：8 秒",
        "",
        "## 二、关键帧",
        "",
        "#### 关键帧 01",
        "",
        "- 对应分镜：分镜 1",
        "- 关键时刻：巨狼低头凝视",
        "",
        "```text",
        "冰原悬崖上寒风呼啸，远景巨狼伏地凝视，前景 @观测者三视图 静立做体型比例参考，整体遵循冷青色水墨博物笔触，厚重云层透出冷光，岩壁覆满积雪与冰棱，空气中飘散细雪，画面安静辽阔。",
        "```",
        "",
        "```text",
        "冰原悬崖上寒风呼啸，远景巨狼伏地凝视，前景 @观测者三视图 静立做体型比例参考，冷青色水墨博物笔触，厚重云层透出冷光。避免：现代建筑、荧光色。",
        "```",
        "",
        "## 三、视频提示词片段",
        "",
        "```text",
        "镜头1：广角固定低机位缓缓推进，前景 @观测者三视图 保持静止，巨狼缓缓呼出白雾，细雪飘落，风声低沉。",
        "```",
        ""
      ].join("\n"),
      "utf8"
    );

    const assembled = await assembleContentTree(projectRoot);
    expect(assembled.ok).toBe(true);

    const index = await loadMaterialIndex(projectRoot);
    const tree = await buildContentTree(projectRoot);
    const shot = tree.scenes[0]!.groups[0]!.shots[0]!;
    expect(shotReferenceAssets(shot, index).map((token) => token.token)).toContain("@观测者三视图");
    const negs = collectShotNegativeConstraints(shot, index);
    expect(negs.merged).toContain("组级排除现代铁塔");
    expect(negs.merged).toContain("禁止改变原画构图、画风、笔触和主体造型");
    expect(negs.merged.some((item) => item === "画风")).toBe(false);

    const step4 = await fs.readFile(path.join(projectRoot, "04_关键帧生成", "00_图片发片提示词总单.md"), "utf8");
    // style_mode: reference appends @水墨博物风格图
    expect(step4).toContain("@水墨博物风格图");
    // image_avoid_words & 风格 -> 风格图 defects propagated into Step 4 负面约束
    expect(step4).toContain("荧光紫边框");
    expect(step4).toContain("现代路灯");
    expect(step4).toContain("宣纸污渍过多");
    // turnaround_keep_white_bg: false noted
    expect(step4).toContain("turnaround_keep_white_bg: false");

    const shotSummary = await fs.readFile(path.join(shotDir, "00_镜头-001.md"), "utf8");
    expect(shotSummary).toContain("组级公共前段：统一冷青色北欧博物画风");
    expect(shotSummary).toContain("组级公共后段：空气透视自然");
    // video_include_seg_duration: true appends duration marker to segment prefix
    expect(shotSummary).toContain("镜头1：（约 8 秒）");

    const step5 = await fs.readFile(path.join(projectRoot, "05_视频生成", "00_视频发片提示词总单.md"), "utf8");
    expect(step5).toContain("组级公共前段：统一冷青色北欧博物画风");
    expect(step5).toContain("组级公共后段：空气透视自然");
    expect(step5).toContain("组级排除现代铁塔");
    expect(step5).toContain("保留环境声");
    expect(step5).not.toContain("无配乐、无字幕。");
    expect(step5).toContain("风格限制：避免赛博朋克霓虹");
    expect(step5).toContain("- 禁止改变原画构图、画风、笔触和主体造型");
    expect(step5).not.toContain("- 排除：画风");

    // verify --step 5 passes even though video_no_music/video_no_subtitle are false and prompt omits 无配乐/无字幕
    const verification = await verifyProject({
      projectRoot,
      ide: "codex",
      pack: "official-ai-video",
      step: 5
    });
    expect(
      verification.issues.filter(
        (issue) =>
          issue.code === "invalid-step5-contract" &&
          (issue.message.includes("无配乐") || issue.message.includes("无字幕"))
      )
    ).toEqual([]);
  });

  test("Midjourney Step 4 copyable prompt rewrites ASCII 避免: to --no and appends inline --v 8.2 --ar 21:9 --style raw, passing verify --step 4", async () => {
    const projectRoot = await createTempProject({
      name: "mj-inline-params",
      imagePlatform: "midjourney",
      videoPlatform: "seedance",
      extraConfig: { aspect_ratio: "21:9" }
    });

    const sceneDir = path.join(projectRoot, "03_分镜与镜头", "场-001_长卷");
    const groupDir = path.join(sceneDir, "镜头组-001_山水");
    const shotDir = path.join(groupDir, "镜头-001_晨雾");
    await fs.ensureDir(shotDir);
    await fs.writeFile(path.join(sceneDir, "00_场总览.md"), "# 场-001：长卷\n\n" + renderAutoBlock("场镜头组表", "（待刷新）") + "\n", "utf8");
    await fs.writeFile(path.join(groupDir, "00_镜头组总览.md"), "# 镜头组-001：山水\n\n" + renderAutoBlock("组镜头表", "（待刷新）") + "\n", "utf8");
    await fs.writeFile(
      path.join(shotDir, "00_镜头-001.md"),
      [
        "# 镜头 001：晨雾",
        "",
        "- 观看顺序：1",
        "- 目标时长：6 秒",
        "",
        renderAutoBlock("分镜速览", "（待刷新）"),
        "",
        renderAutoBlock("图片提示词", "（待刷新）"),
        "",
        renderManualBlock("视频提示词前段", ""),
        "",
        renderManualBlock("整镜介绍", "晨雾山谷静景。"),
        "",
        renderAutoBlock("镜头段拼装", "（待刷新）"),
        "",
        renderManualBlock("视频提示词后段", "无配乐、无字幕。"),
        "",
        renderAutoBlock("完整视频提示词预览", "（待刷新）"),
        ""
      ].join("\n"),
      "utf8"
    );
    await fs.writeFile(
      path.join(shotDir, "分镜-01.md"),
      [
        "# 分镜-01",
        "",
        "## 一、本段正文（画面与动作）",
        "",
        "- **画面与动作**：山谷晨雾弥漫，松林层叠。",
        "- **分镜时长**：6 秒",
        "",
        "## 二、关键帧",
        "",
        "#### 关键帧 01",
        "",
        "- 对应分镜：分镜 1",
        "- 关键时刻：雾气初散",
        "",
        "```text",
        "清晨的高山深谷被乳白色晨雾轻笼，远山层叠如淡墨轮廓，前景陡峭青岩上几株古松斜伸而出，针叶挂着微凉晨露，山间溪流在谷底隐约反光。冷调天光从厚重云层缝隙缓缓洒下，形成清晰的前中后三层空气透视。石面湿润粗糙，树皮纹理苍劲，画面整体呈现克制静谧的东方山水质感，构图舒展宽阔，没有人物活动，保留充足呼吸感与自然留白，呈现平静深远的自然景象与柔和明暗层次，云雾边界柔软舒展，远峰在淡灰蓝空气中逐层退远。",
        "```",
        "",
        "```text",
        "A tranquil ancient mountain valley shrouded in pale morning mist, layered pine ridges receding into cool blue-gray haze, weathered foreground boulders with gnarled pine branches, soft diffused dawn light breaking through low clouds, wet stone texture, serene ink-painting atmosphere, wide cinematic composition, balanced negative space",
        "避免: text, watermark, modern buildings",
        "```",
        "",
        "## 三、视频提示词片段",
        "",
        "```text",
        "镜头1：宽幅远景缓慢横移，谷中晨雾轻缓流动，松针轻微摇曳，隐约溪水声。",
        "```",
        ""
      ].join("\n"),
      "utf8"
    );

    const assembled = await assembleContentTree(projectRoot);
    expect(assembled.ok).toBe(true);

    const step4 = await fs.readFile(path.join(projectRoot, "04_关键帧生成", "00_图片发片提示词总单.md"), "utf8");
    expect(step4).toContain("--no text, watermark, modern buildings --v 8.2 --ar 21:9 --style raw");

    const verification = await verifyProject({
      projectRoot,
      ide: "codex",
      pack: "official-ai-video",
      step: 4
    });
    expect(verification.issues).toEqual([]);
    expect(verification.ok).toBe(true);
  });

  test("extractEdlEntries detects compilation markers and attributes unreferenced overview entries to 全局", async () => {
    const projectRoot = await createTempProject({ name: "edl-compilation" });
    const sceneDir = path.join(projectRoot, "03_分镜与镜头", "场-001_四时");
    const groupDir = path.join(sceneDir, "镜头组-001_古画");
    const shotDir = path.join(groupDir, "镜头-001_春山");
    await fs.ensureDir(shotDir);
    await fs.writeFile(
      path.join(sceneDir, "00_场总览.md"),
      [
        "# 场-001：四时",
        "",
        "## 后期剪辑说明",
        "",
        "- 全局统一铺设轻柔古琴 BGM，并在每段开头叠加章节标题字卡。",
        "- 镜头-001 片尾做淡入淡出黑场淡入过渡。",
        "",
        renderAutoBlock("场镜头组表", "（待刷新）"),
        ""
      ].join("\n"),
      "utf8"
    );
    await fs.writeFile(
      path.join(groupDir, "00_镜头组总览.md"),
      [
        "# 镜头组-001：古画",
        "",
        "## 后期说明",
        "",
        "- 全组统一加左下角朝代角标与背景音乐。",
        "",
        renderAutoBlock("组镜头表", "（待刷新）"),
        ""
      ].join("\n"),
      "utf8"
    );
    await fs.writeFile(
      path.join(shotDir, "00_镜头-001.md"),
      [
        "# 镜头 001：春山",
        "",
        "- 观看顺序：1",
        "- 目标时长：5 秒",
        "",
        "## 六、共同要求",
        "",
        "- 本镜采用静图微推效果。",
        "",
        renderAutoBlock("分镜速览", "（待刷新）"),
        "",
        renderAutoBlock("图片提示词", "（待刷新）"),
        "",
        renderManualBlock("视频提示词前段", ""),
        "",
        renderAutoBlock("镜头段拼装", "（待刷新）"),
        "",
        renderManualBlock("视频提示词后段", "无配乐、无字幕。"),
        ""
      ].join("\n"),
      "utf8"
    );
    await fs.writeFile(
      path.join(shotDir, "分镜-01.md"),
      [
        "# 分镜-01",
        "",
        "## 一、本段正文（画面与动作）",
        "",
        "- **画面与动作**：春山云雾。",
        "",
        "## 二、关键帧",
        "",
        "无。",
        "",
        "## 三、视频提示词片段",
        "",
        "```text",
        "镜头1：微推。",
        "```",
        ""
      ].join("\n"),
      "utf8"
    );

    const tree = await buildContentTree(projectRoot);
    const entries = await extractEdlEntries(projectRoot, tree);

    const overviewGlobalEntries = entries.filter((entry) => entry.shotId === "全局");
    expect(entries.map((entry) => ({ shotId: entry.shotId, category: entry.category, description: entry.description }))).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ shotId: "全局", description: expect.stringContaining("章节标题") }),
        expect.objectContaining({ shotId: "全局", description: expect.stringContaining("角标") }),
        expect.objectContaining({ shotId: "shot-001", description: expect.stringContaining("淡入淡出") }),
        expect.objectContaining({ shotId: "shot-001", description: expect.stringContaining("静图微推") })
      ])
    );
    expect(overviewGlobalEntries.length).toBeGreaterThanOrEqual(2);
  });
});
