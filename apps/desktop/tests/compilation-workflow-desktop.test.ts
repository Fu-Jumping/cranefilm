// 并列多镜头合集工作流 —— 桌面端服务与接口专项测试（真实临时项目 + 真实路由，全程零外呼、零额度消耗）。
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { assembleContentTree } from "cranefilm/lib/content-assemble";
import { buildContentTree } from "cranefilm/lib/content-tree";
import { extractEdlEntries, step6EdlRelPath } from "cranefilm/lib/jianying-edl";
import { describeMediaFile, mediaOutputDirectory, writeMediaRecord, type MediaIdentity } from "cranefilm/lib/media-records";
import { createRequestHandler } from "../src/service/main.js";
import { runBatchShotsFromImages } from "../src/service/project/batch-from-images.js";
import { createProjectAt } from "../src/service/project/create-project.js";
import { listExternalReviewQueue } from "../src/service/project/external-review-service.js";
import { buildOverviewDashboard } from "../src/service/project/overview-aggregator.js";
import { readStep5Workspace, saveStep5Prompt } from "../src/service/project/prompt-workspace.js";
import { createProjectSession } from "../src/service/project/session.js";
import { readStep2SettingsWorkspace } from "../src/service/project/setting-entities-service.js";
import { readStoryboardReview } from "../src/service/project/storyboard-review.js";
import { saveGroupSharedBlocks, StoryboardEditError } from "../src/service/project/storyboard-write.js";
import { createSettingsRuntime } from "../src/service/settings/store.js";
import { createHealthCheckFixture, seedShot, type HealthCheckFixture } from "./helpers/project-fixture.js";

const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

const tempDirs: string[] = [];
const fixtures: HealthCheckFixture[] = [];
const servers: Server[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function startServer(
  handler: ReturnType<typeof createRequestHandler>,
): Promise<{ base: string; server: Server }> {
  const srv = createServer(handler as never);
  servers.push(srv);
  const port = await new Promise<number>((resolve) => {
    srv.listen(0, "127.0.0.1", () => resolve((srv.address() as { port: number }).port));
  });
  return { base: `http://127.0.0.1:${port}`, server: srv };
}

async function callJson<T = unknown>(
  base: string,
  token: string,
  method: "GET" | "POST",
  reqPath: string,
  body?: unknown,
): Promise<{ status: number; body: { ok: boolean; data?: T; error?: { code?: string; message?: string } } }> {
  const res = await fetch(`${base}${reqPath}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  return {
    status: res.status,
    body: (await res.json()) as { ok: boolean; data?: T; error?: { code?: string; message?: string } },
  };
}

afterEach(async () => {
  for (const srv of servers.splice(0)) {
    srv.closeAllConnections();
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
  for (const fixture of fixtures.splice(0)) {
    fixture.cleanup();
  }
  for (const dir of tempDirs.splice(0)) {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // 忽略 Windows 临时句柄释放延迟
    }
  }
});

describe("并列多镜头合集工作流 —— 桌面端服务与接口专项测试", () => {
  it("总览按数据跳过第 1 步：有镜头且第 1 步为空模板时标记 skipped 并跳过规划，0 镜空项目保持 idle", async () => {
    // 1. 新建 0 镜空项目 -> planning 保持 idle
    const emptyParent = makeTempDir("avw-comp-empty-");
    const emptyRoot = path.join(emptyParent, "empty-proj");
    mkdirSync(emptyRoot, { recursive: true });
    await createProjectAt({ path: emptyRoot, projectName: "空项目", starterMode: "idea" });

    const emptySession = createProjectSession();
    expect((await emptySession.openProject(emptyRoot)).ok).toBe(true);
    expect(emptySession.dataSource?.snapshot.step1Skipped).toBe(false);
    expect(emptySession.dataSource?.getOverview().step1Skipped).toBe(false);
    const emptyDash = await buildOverviewDashboard(emptySession);
    expect(emptyDash.ok).toBe(true);
    if (emptyDash.ok) {
      const planning = emptyDash.data.steps.find((s) => s.key === "planning");
      expect(planning?.status).toBe("idle");
      expect(planning?.statusText).toBe("未开始");
    }

    // 2. 有镜头但第 1 步仍为未编辑空模板且无 logline -> step1Skipped 为 true
    const shotParent = makeTempDir("avw-comp-skip-");
    const shotRoot = path.join(shotParent, "myth-skip");
    mkdirSync(shotRoot, { recursive: true });
    await createProjectAt({ path: shotRoot, projectName: "北欧神话盘点", starterMode: "idea" });
    seedShot(shotRoot);
    await assembleContentTree(shotRoot, { force: true, skipBackup: true });

    const shotSession = createProjectSession();
    expect((await shotSession.openProject(shotRoot)).ok).toBe(true);
    expect(shotSession.dataSource?.snapshot.step1Skipped).toBe(true);
    expect(shotSession.dataSource?.getOverview().step1Skipped).toBe(true);

    const shotDash = await buildOverviewDashboard(shotSession);
    expect(shotDash.ok).toBe(true);
    if (shotDash.ok) {
      const planning = shotDash.data.steps.find((s) => s.key === "planning");
      expect(planning?.status).toBe("skipped");
      expect(planning?.statusText).toBe("已跳过");
      expect(shotDash.data.nextAction.route).not.toBe("planning");
    }
  });

  it("第 2/3 步支持非人脸参考图（背影图）、道具图与风格图，并能识别 CLI 收编的参考素材记录", async () => {
    const fixture = await createHealthCheckFixture("comp-refs");
    fixtures.push(fixture);
    const root = fixture.projectRoot;

    const charDir = path.join(root, "02_世界设定", "角色", "雪原比例尺人");
    const propDir = path.join(root, "02_世界设定", "道具", "冰霜战斧");
    const styleDir = path.join(root, "02_世界设定", "风格", "暗黑史诗");
    for (const dir of [charDir, propDir, styleDir]) mkdirSync(dir, { recursive: true });

    writeFileSync(
      path.join(charDir, "00_雪原比例尺人.md"),
      [
        "# 雪原比例尺人",
        "- ID：chr-222222222222222222222201",
        "- 核心身份：前景对比剪影",
        "- 主角色：否",
        "- 背影图引用：@雪原比例尺人背影图",
        "- 外观特征：身着深灰斗篷的背影",
        "- 基础外观提示词：雪原旅人背影全身剪影，无正脸",
        "",
      ].join("\n"),
      "utf8",
    );
    writeFileSync(
      path.join(propDir, "00_冰霜战斧.md"),
      [
        "# 冰霜战斧",
        "- ID：prop-222222222222222222222201",
        "- 道具概述：覆霜符文双刃战斧",
        "- 道具图引用：@冰霜战斧道具图",
        "- 外观与材质提示词：寒铁刃口与北欧符文手柄",
        "",
      ].join("\n"),
      "utf8",
    );
    writeFileSync(
      path.join(styleDir, "00_暗黑史诗.md"),
      [
        "# 暗黑史诗",
        "- ID：sty-222222222222222222222201",
        "- 风格概述：冷灰厚涂电影概念风",
        "- 风格图引用：@暗黑史诗风格图",
        "- 统一风格提示词：冷色调、厚重雾气、史诗巨物尺度感",
        "",
      ].join("\n"),
      "utf8",
    );

    // 写入一条 CLI 风格收编的参考素材记录（按对象名而非稳定 ID）
    const identity: MediaIdentity = {
      category: "character",
      objectId: "雪原比例尺人",
      purpose: "背影图",
    };
    const outRelDir = mediaOutputDirectory(identity);
    const outAbsDir = path.join(root, ...outRelDir.split("/"));
    mkdirSync(outAbsDir, { recursive: true });
    const fileName = "雪原比例尺人_v001_c01.png";
    const fileAbs = path.join(outAbsDir, fileName);
    writeFileSync(fileAbs, TINY_PNG);
    const desc = await describeMediaFile(fileAbs);
    await writeMediaRecord(root, {
      identity,
      displayName: "雪原比例尺人背影图",
      source: "imported",
      currentSelection: fileName,
      createdAt: "2026-12-30T00:00:00.000Z",
      updatedAt: "2026-12-30T00:00:00.000Z",
      candidates: [
        {
          version: 1,
          candidate: 1,
          fileName,
          relativePath: path.posix.join(outRelDir, fileName),
          ...(desc ?? {}),
          platformStatus: "completed",
          downloadStatus: "downloaded",
          reviewStatus: "accepted",
          selected: true,
          note: "CLI 收编背影参考图",
        },
      ],
    });

    // 在第 3 步镜头分镜正文引用这三张参考图
    const sbPath = path.join(root, "03_分镜与镜头", "场-001", "镜头组-001", "镜头-001", "分镜-01.md");
    const sbRaw = readFileSync(sbPath, "utf8").replace(
      "- 画面与动作：主角推开工作室的门，阳光从百叶窗缝隙切进来。",
      "- 画面与动作：@雪原比例尺人背影图 站在冰原前景仰望巨兽，手持 @冰霜战斧道具图，整体采用 @暗黑史诗风格图。",
    );
    writeFileSync(sbPath, sbRaw, "utf8");
    await assembleContentTree(root, { force: true, skipBackup: true });

    const session = createProjectSession();
    expect((await session.openProject(root)).ok).toBe(true);
    const step2 = await readStep2SettingsWorkspace(root, session.dataSource!.snapshot);
    const allEntities = step2.groups.flatMap((g) => g.entities);
    const scaleChar = allEntities.find((e) => e.name === "雪原比例尺人");
    const propEnt = allEntities.find((e) => e.name === "冰霜战斧");
    const styleEnt = allEntities.find((e) => e.name === "暗黑史诗");
    expect(scaleChar?.referenceToken).toBe("@雪原比例尺人背影图");
    expect(scaleChar?.media.candidateCount).toBeGreaterThanOrEqual(1);
    expect(scaleChar?.media.acceptedCount).toBeGreaterThanOrEqual(1);
    expect(scaleChar?.linkedShots.length).toBeGreaterThanOrEqual(1);
    expect(propEnt?.referenceToken).toBe("@冰霜战斧道具图");
    expect(styleEnt?.referenceToken).toBe("@暗黑史诗风格图");

    const review = await readStoryboardReview(root, session.dataSource!.snapshot);
    await session.close();
    const shot = review.scenes[0]!.groups[0]!.shots[0]!;
    const charCat = shot.referenceCategories.find((c) => c.category === "character");
    expect(charCat?.items.some((item) => item.referenceToken === "@雪原比例尺人背影图")).toBe(true);
    const charRef = shot.settingReferences.find((r) => r.token === "@雪原比例尺人背影图");
    const propRef = shot.settingReferences.find((r) => r.token === "@冰霜战斧道具图");
    const styleRef = shot.settingReferences.find((r) => r.token === "@暗黑史诗风格图");
    expect(charRef).toMatchObject({ category: "character", dangling: false, missingImage: false });
    expect(propRef).toMatchObject({ category: "prop", dangling: false, statusKind: "missing-image" });
    expect(styleRef).toMatchObject({ category: "style", dangling: false, statusKind: "missing-image" });
  });

  it("组公共设定写回、防过期、只读拦截、第 5 步继承与风格参考卡对齐，且未手改保存保持 auto", async () => {
    const fixture = await createHealthCheckFixture("comp-group-shared");
    fixtures.push(fixture);
    const root = fixture.projectRoot;

    // 切换为 reference 风格模式以核对第 5 步执行卡对齐
    const cfgPath = path.join(root, "project.config.yaml");
    const cfgRaw = readFileSync(cfgPath, "utf8");
    const patchedCfg = /^style_mode:/mu.test(cfgRaw)
      ? cfgRaw.replace(/^style_mode:\s*.+/mu, "style_mode: reference")
      : `${cfgRaw.trimEnd()}\nstyle_mode: reference\n`;
    writeFileSync(cfgPath, patchedCfg, "utf8");

    const session = createProjectSession();
    expect((await session.openProject(root)).ok).toBe(true);
    const token = "comp-gs-token";
    const { base } = await startServer(createRequestHandler({ token, allowedOrigins: [] }, session));

    const beforeReview = await readStoryboardReview(root, session.dataSource!.snapshot);
    const group = beforeReview.scenes[0]!.groups[0]!;
    expect(group.overviewSha256).toMatch(/^[0-9a-f]{64}$/u);

    // 通过真实 HTTP POST 保存组公共设定
    const saveRes = await callJson<{
      overviewSha256: string;
      sharedPromptBefore: string;
      sharedPromptAfter: string;
      sharedNegatives: string;
    }>(base, token, "POST", "/api/project/storyboard/group-shared", {
      sceneId: "scene-001",
      groupId: "group-001",
      expectedOverviewSha256: group.overviewSha256,
      sharedPromptBefore: "统一冷灰史诗比例尺构图，前景固定一名背影旅人。",
      sharedPromptAfter: "冷调胶片颗粒，巨物压迫感",
      sharedNegatives: "不要出现卡通Q版比例",
    });
    expect(saveRes.status).toBe(200);
    expect(saveRes.body.ok).toBe(true);
    expect(saveRes.body.data?.sharedPromptBefore).toContain("统一冷灰史诗比例尺构图");

    const groupOverviewText = readFileSync(path.join(root, group.overviewRelPath), "utf8");
    expect(groupOverviewText).toContain("统一冷灰史诗比例尺构图");
    expect(groupOverviewText).toContain("冷调胶片颗粒，巨物压迫感");
    expect(groupOverviewText).toContain("不要出现卡通Q版比例");

    const afterReview = await readStoryboardReview(root, session.dataSource!.snapshot);
    const updatedGroup = afterReview.scenes[0]!.groups[0]!;
    expect(updatedGroup.sharedPromptBefore).toContain("统一冷灰史诗比例尺构图");
    expect(updatedGroup.sharedPromptAfter).toContain("冷调胶片颗粒");
    expect(updatedGroup.sharedNegatives).toContain("不要出现卡通Q版比例");

    // 过期 sha256 拒绝覆盖
    await expect(
      saveGroupSharedBlocks(root, session.dataSource!.snapshot, {
        sceneId: "scene-001",
        groupId: "group-001",
        expectedOverviewSha256: group.overviewSha256,
        sharedPromptBefore: "不应写入",
        sharedPromptAfter: "",
        sharedNegatives: "",
      }),
    ).rejects.toSatisfy((err: unknown) => err instanceof StoryboardEditError && err.code === "storyboard-stale");
    expect(readFileSync(path.join(root, group.overviewRelPath), "utf8")).not.toContain("不应写入");

    // 第 5 步工作区应继承组公共设定
    const step5 = await readStep5Workspace(root);
    const shot5 = step5.shots[0]!;
    expect(shot5.groupSharedInherited?.before).toContain("统一冷灰史诗比例尺构图");
    expect(shot5.groupSharedInherited?.after).toContain("冷调胶片颗粒");
    expect(shot5.groupSharedInherited?.negatives).toContain("不要出现卡通Q版比例");
    expect(shot5.assembledPrompt).toContain("统一冷灰史诗比例尺构图");
    expect(shot5.styleLimit).toContain("冷调胶片颗粒");
    expect(shot5.negativeConstraints?.some((n) => n.includes("不要出现卡通Q版比例"))).toBe(true);
    expect(shot5.canvasCardText).toBeTruthy();

    // 未手改直接保存仍保持 auto 状态
    const savedShot5 = await saveStep5Prompt(root, { shotId: shot5.shotId });
    expect(savedShot5.shot.syncState).toBe("auto");

    // 只读模式拦截 POST /api/project/storyboard/group-shared
    await session.close();
    const settingsDir = makeTempDir("avw-comp-ro-gs-");
    const roSettings = createSettingsRuntime({ directory: settingsDir });
    await roSettings.save({ writeMode: "readonly" });
    const roSession = createProjectSession({ settings: roSettings });
    expect((await roSession.openProject(root)).ok).toBe(true);
    const roSrv = await startServer(createRequestHandler({ token: "ro-gs-token", allowedOrigins: [] }, roSession));
    const roRes = await callJson(roSrv.base, "ro-gs-token", "POST", "/api/project/storyboard/group-shared", {
      sceneId: "scene-001",
      groupId: "group-001",
      sharedPromptBefore: "只读模式不应写入",
    });
    expect(roRes.body).toMatchObject({ ok: false, error: { code: "write-mode-readonly" } });
    await roSession.close();
  });

  it("批量导入图片建镜：预演不改盘、正式导入同步外部审阅基线、拦截非法参数与只读模式", async () => {
    const parent = makeTempDir("avw-comp-batch-");
    const root = path.join(parent, "guhua-proj");
    const imgDir = path.join(parent, "source-imgs");
    mkdirSync(root, { recursive: true });
    mkdirSync(imgDir, { recursive: true });
    writeFileSync(path.join(imgDir, "01_春.png"), TINY_PNG);
    writeFileSync(path.join(imgDir, "02_夏.png"), TINY_PNG);
    await createProjectAt({ path: root, projectName: "四时古画动起来", starterMode: "idea" });

    // 预演模式不写入镜头
    const dryRes = await runBatchShotsFromImages(root, {
      sourceDir: imgDir,
      durationSeconds: 6,
      motionText: "缓慢推进",
      approve: true,
      dryRun: true,
    });
    expect(dryRes.dryRun).toBe(true);
    expect(dryRes.created.length).toBe(2);
    const treeBefore = await buildContentTree(root);
    expect(treeBefore.shots.length).toBe(0);

    // 正式导入（经真实 HTTP 路由）
    const session = createProjectSession();
    expect((await session.openProject(root)).ok).toBe(true);
    const { base } = await startServer(createRequestHandler({ token: "batch-token", allowedOrigins: [] }, session));

    const badRes = await callJson(base, "batch-token", "POST", "/api/project/storyboard/batch-from-images", {});
    expect(badRes.body.ok).toBe(false);

    const importRes = await callJson<{ created: Array<{ shotId: string }> }>(
      base,
      "batch-token",
      "POST",
      "/api/project/storyboard/batch-from-images",
      {
        sourceDir: imgDir,
        durationSeconds: 6,
        motionText: "缓慢推进",
        approve: true,
      },
    );
    expect(importRes.body.ok).toBe(true);
    expect(importRes.body.data?.created).toHaveLength(2);

    const treeAfter = await buildContentTree(root);
    expect(treeAfter.shots.length).toBe(2);

    // 外部审阅基线已同步，不应出现虚假的待审核改稿项
    const queue = await listExternalReviewQueue(root);
    expect(queue.pendingCount).toBe(0);

    // 只读模式拦截正式导入
    await session.close();
    const settingsDir = makeTempDir("avw-comp-ro-batch-");
    const roSettings = createSettingsRuntime({ directory: settingsDir });
    await roSettings.save({ writeMode: "readonly" });
    const roSession = createProjectSession({ settings: roSettings });
    expect((await roSession.openProject(root)).ok).toBe(true);
    const roSrv = await startServer(createRequestHandler({ token: "ro-batch-token", allowedOrigins: [] }, roSession));
    const roRes = await callJson(roSrv.base, "ro-batch-token", "POST", "/api/project/storyboard/batch-from-images", {
      sourceDir: imgDir,
      durationSeconds: 6,
    });
    expect(roRes.body).toMatchObject({ ok: false, error: { code: "write-mode-readonly" } });
    await roSession.close();
  });

  it("第 6 步 EDL 核对清单保留「配乐/BGM」类别与「全局」作用域", async () => {
    const fixture = await createHealthCheckFixture("comp-edl");
    fixtures.push(fixture);
    const root = fixture.projectRoot;

    // 写入含「配乐/BGM」与「全局」行的剪映清单 Markdown（验证 Markdown 兜底解析与合并）
    const edlRel = step6EdlRelPath();
    const edlAbs = path.join(root, ...edlRel.split("/"));
    mkdirSync(path.dirname(edlAbs), { recursive: true });
    writeFileSync(
      edlAbs,
      [
        "# 剪映后期剪辑清单",
        "",
        "## 后期剪辑明细表",
        "",
        "| 观看顺序 | 场 | 镜头 | 类别 | 操作说明 | 来源 |",
        "| --- | --- | --- | --- | --- | --- |",
        "| 1 | 全局 | — | 配乐/BGM | 全片铺设史诗低音管弦乐，音量保持 -18dB | [说明](00_说明.md) |",
        "",
        "## 剪映核对清单",
        "",
        "- [ ] 【配乐/BGM】全局：全片铺设史诗低音管弦乐，音量保持 -18dB",
        "",
      ].join("\n"),
      "utf8",
    );

    const session = createProjectSession();
    expect((await session.openProject(root)).ok).toBe(true);
    const { base } = await startServer(createRequestHandler({ token: "edl-token", allowedOrigins: [] }, session));

    const res = await callJson<{
      items: Array<{ sceneId: string; shotId: string; category: string; description: string }>;
    }>(base, "edl-token", "GET", "/api/delivery/edl-checklist");
    expect(res.body.ok).toBe(true);
    const bgmItem = res.body.data?.items.find((item) => item.category === "配乐/BGM");
    expect(bgmItem).toBeDefined();
    expect(bgmItem?.sceneId).toBe("全局");
    expect(bgmItem?.shotId).toBe("—");
    expect(bgmItem?.description).toContain("史诗低音管弦乐");

    // 同时确认 CLI extractEdlEntries 可正常调用不抛错
    const tree = await buildContentTree(root);
    const extracted = await extractEdlEntries(root, tree);
    expect(Array.isArray(extracted)).toBe(true);
  });
});
