/**
 * 全屏创作画廊、提示词配方库、磁盘盘点、参考资产板、ffmpeg 剪辑与新路由测试。
 *
 * @module test/gallery.test.js
 */
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, test } from 'node:test'

import { createMediaStudio } from '../src/media-jobs.js'
import { planMontage, probeFfmpeg, runMontage } from '../src/montage.js'
import { createRecipeStore, enhanceMediaPrompt, fillRecipePrompt } from '../src/recipes.js'
import {
  MEDIA_ASSETS_ROUTE_PATH,
  MEDIA_GENERATE_ROUTE_PATH,
  MEDIA_MONTAGE_ROUTE_PATH,
  MEDIA_MUTATE_ROUTE_PATH,
  MEDIA_RECIPES_ROUTE_PATH,
  MEDIA_REVEAL_ROUTE_PATH,
  registerQuotaRoute,
} from '../src/routes.js'

const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d])
const MP4_BYTES = Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32])

describe('创作配方库（Recipes）与正向提示词增强', () => {
  test('内置配方槽位替换、可选镜头/光影增强及自定义配方持久化 CRUD', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'dsh-recipes-'))
    try {
      const store = createRecipeStore(path.join(dir, 'recipes.json'))
      const init = store.listRecipes()
      assert.ok(init.recipes.length >= 18)
      assert.ok(init.recipes.some(r => r.id === 'comfy-character-sheet-360'))
      assert.ok(init.recipes.some(r => r.id === 'comfy-portrait-relight'))
      assert.ok(init.recipes.some(r => r.id === 'comfy-rmbg-isolated'))
      assert.ok(init.recipes.some(r => r.id === 'comfy-product-360-video'))
      assert.ok(init.cameras.length >= 5)
      assert.ok(init.lightings.length >= 4)

      const fig = init.recipes.find(r => r.id === 'desk-figurine')
      assert.ok(fig)
      assert.match(fillRecipePrompt(fig, { scene: '赛博朋克黑色金属桌面' }), /赛博朋克黑色金属桌面/)
      assert.match(fillRecipePrompt(fig, {}), /阳光照进的整洁书桌/)

      const enhanced = enhanceMediaPrompt({
        prompt: '白瓷咖啡杯',
        kind: 'video',
        camera: 'slow steady dolly-in push toward subject',
        lighting: 'golden hour warm rim sunlight, soft volumetric rays',
        aspectRatio: '16:9',
      })
      assert.match(enhanced, /^白瓷咖啡杯/)
      assert.match(enhanced, /dolly-in/)
      assert.match(enhanced, /golden hour/)
      assert.match(enhanced, /16:9/)

      const saved = store.saveCustomRecipe({
        title: '水墨武侠大片',
        kind: 'image',
        prompt: '黑衣剑客立于竹林巅峰，{{weather}}',
        slots: [{ name: 'weather', label: '天气', default: '风雪交加' }],
      })
      assert.ok(saved.id.startsWith('custom-'))
      assert.equal(store.listRecipes().recipes[0].id, saved.id)
      assert.equal(store.deleteCustomRecipe(saved.id), true)
      assert.equal(store.listRecipes().recipes.some(r => r.id === saved.id), false)
    } finally {
      rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
    }
  })
})

describe('画廊磁盘盘点、收藏删改、参考资产板与多变体出图', () => {
  test('syncDiskMedia、queryGallery、mutateJob（含磁盘安全删除）与 saveAsset 全流程', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'dsh-gallery-'))
    const mediaDir = path.join(dir, 'media')
    mkdirSync(mediaDir, { recursive: true })
    const outsideFile = path.join(dir, 'secret-outside.png')
    try {
      const studio = createMediaStudio({
        engine: { async *streamChat() {} },
        museEngine: {
          async generateMedia(opts) {
            const p = path.join(opts.outputDir, `muse-gen-${Math.random().toString(16).slice(2, 6)}.png`)
            writeFileSync(p, PNG_BYTES)
            return { ok: true, kind: 'image', items: [{ kind: 'image', localPath: p, url: `file://${p}`, ext: 'png', bytes: PNG_BYTES.length }] }
          },
        },
        jobsFile: path.join(dir, 'media-jobs.json'),
        config: { persistJobs: true, mediaOutputDir: mediaDir },
      })

      // 1) 提前在媒体目录放入未入库的媒体文件，以及目录外文件
      const diskImg = path.join(mediaDir, 'local-shot.png')
      const diskVid = path.join(mediaDir, 'muse-vid-sample.mp4')
      writeFileSync(outsideFile, PNG_BYTES)
      writeFileSync(diskImg, PNG_BYTES)
      writeFileSync(diskVid, MP4_BYTES)

      const q1 = studio.queryGallery({ refresh: true })
      assert.equal(q1.total, 2)
      assert.equal(studio.queryGallery({ kind: 'video' }).total, 1)
      assert.equal(studio.queryGallery({ source: 'muse' }).total, 1)

      // 2) 多变体（count=2）生图
      const multi = await studio.generateImage({ prompt: '两只赛博柯基', model: 'muse-image', count: 2, outputDir: mediaDir })
      assert.equal(multi.items.length, 2)

      // 3) 收藏、过滤、参考资产保存
      const firstId = q1.items[0].id
      const favRes = studio.mutateJob(firstId, { favorite: true, tags: ['封面'] })
      assert.equal(favRes.ok, true)
      assert.equal(studio.queryGallery({ favorite: true }).total, 1)

      const asset = studio.saveAsset({ name: '主角定妆照', path: diskImg, jobId: firstId })
      assert.equal(studio.listAssets().length, 1)
      assert.equal(studio.deleteAsset(asset.id), true)

      // 4) 拒绝把磁盘根目录加为扫描目录
      const rootDir = path.parse(dir).root
      const dirsAfter = studio.setExtraScanDirs([rootDir, dir])
      assert.ok(!dirsAfter.includes(rootDir))

      // 5) 删除记录与媒体目录内文件，但不得删除媒体目录外的文件
      const vidRow = studio.queryGallery({ kind: 'video' }).items[0]
      const delRes = studio.mutateJob(vidRow.id, { delete: true, deleteFile: true })
      assert.equal(delRes.ok, true)
      assert.equal(delRes.unlinked, 1)
      assert.equal(existsSync(diskVid), false)
      assert.equal(existsSync(outsideFile), true)

      // 已隐藏的磁盘文件重新扫描时不再复活
      assert.equal(studio.queryGallery({ refresh: true, kind: 'video' }).total, 0)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('短片拼接（ffmpeg Montage）与 Loopback 画廊控制路由', () => {
  test('planMontage 构造合理参数且 runMontage 正常处理缺失 ffmpeg 与 Mock 合成', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'dsh-montage-test-'))
    try {
      const f1 = path.join(dir, 'a.png')
      const f2 = path.join(dir, 'b.mp4')
      writeFileSync(f1, PNG_BYTES)
      writeFileSync(f2, MP4_BYTES)

      const plan = planMontage({
        segments: [{ path: f1, kind: 'image', seconds: 4 }, { path: f2, kind: 'video' }],
        aspectRatio: '9:16',
        scratchDir: dir,
        outputFile: path.join(dir, 'out.mp4'),
      })
      assert.equal(plan.segmentCommands.length, 2)
      assert.ok(plan.segmentCommands[0].args.includes('-loop'))
      assert.ok(plan.concatFileContent.includes("file '"))

      const noFf = await probeFfmpeg({ runner: async () => ({ code: 127, stdout: '', stderr: '' }) })
      assert.equal(noFf.ok, false)

      const fakeRunner = async (_bin, args) => {
        const outTarget = args[args.length - 1]
        if (String(outTarget).endsWith('.mp4')) writeFileSync(outTarget, MP4_BYTES)
        return { code: 0, stdout: 'ffmpeg version test-7.0', stderr: '' }
      }
      const res = await runMontage({
        segments: [{ path: f1, kind: 'image', seconds: 3 }, { path: f2, kind: 'video' }],
        aspectRatio: '16:9',
        outputDir: dir,
        runner: fakeRunner,
      })
      assert.equal(res.ok, true)
      assert.ok(existsSync(res.path))
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('routes.js 注册全部画廊端点并强校验 loopback / method / origin', async () => {
    const routes = new Map()
    registerQuotaRoute(
      { effect: fn => fn() },
      {
        webServer: { register: entry => { routes.set(entry.path, entry.handler); return () => routes.delete(entry.path) } },
        readQuota: async () => ({ ok: true, total: 1 }),
        generateGalleryMedia: async b => ({ ok: true, prompt: b.prompt }),
        mutateGalleryMedia: async b => ({ ok: true, id: b.id }),
        revealGalleryMedia: async b => ({ ok: true, path: b.path }),
        readMediaRecipes: () => ({ recipes: [] }),
        mutateMediaRecipes: async b => ({ ok: true, action: b.action }),
        readMediaAssets: () => ({ assets: [] }),
        mutateMediaAssets: async b => ({ ok: true, action: b.action }),
        runMediaMontage: async b => ({ ok: true, action: b.action }),
      },
    )

    const srv = createServer(async (req, res) => {
      const p = req.url.split('?', 1)[0]
      const h = routes.get(p)
      if (!h) { res.writeHead(404); res.end(); return }
      await h(req, res)
    })
    srv.listen(0, '127.0.0.1')
    await once(srv, 'listening')
    try {
      const origin = `http://127.0.0.1:${srv.address().port}`
      assert.equal((await fetch(origin + MEDIA_RECIPES_ROUTE_PATH)).status, 200)
      assert.equal((await fetch(origin + MEDIA_ASSETS_ROUTE_PATH)).status, 200)
      assert.equal((await fetch(origin + MEDIA_GENERATE_ROUTE_PATH, { method: 'GET' })).status, 405)
      assert.equal((await fetch(origin + MEDIA_GENERATE_ROUTE_PATH, {
        method: 'POST',
        headers: { origin: 'https://evil.example', 'content-type': 'application/json' },
        body: '{}',
      })).status, 403)
      for (const [routePath, payload] of [
        [MEDIA_GENERATE_ROUTE_PATH, { prompt: 'hi' }],
        [MEDIA_MUTATE_ROUTE_PATH, { id: 'j1', favorite: true }],
        [MEDIA_REVEAL_ROUTE_PATH, { path: 'C:\\demo.png' }],
        [MEDIA_RECIPES_ROUTE_PATH, { action: 'enhance' }],
        [MEDIA_ASSETS_ROUTE_PATH, { action: 'saveAsset' }],
        [MEDIA_MONTAGE_ROUTE_PATH, { action: 'probe' }],
      ]) {
        const res = await fetch(origin + routePath, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(payload),
        })
        assert.equal(res.status, 200, `${routePath} 应返回 200`)
      }
    } finally {
      srv.close()
      srv.closeAllConnections?.()
    }
  })
})
