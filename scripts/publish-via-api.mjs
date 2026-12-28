/**
 * 用 GitHub REST API 发布仓库内容（git 传输被网络挡了时的兜底通道）。
 *
 * 走 Blobs API：每个文件先 POST 成 blob（base64 只在这里用），
 * 再用 blob sha 组 tree。Trees API 的 content 字段要原始文本，别往那儿塞 base64
 * ——那样会把文件写成一坨 base64。
 *
 * token 只在内存里从 git credential helper 拿，不落盘、不打日志。
 *
 * 跑：
 *   node scripts/publish-via-api.mjs [--orphan] [--tag] [--prune-old] [--notes "..."]
 */
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const argv = new Set(process.argv.slice(2))
const argVal = name => {
  const idx = process.argv.indexOf(`--${name}`)
  return idx >= 0 ? process.argv[idx + 1] : undefined
}

const t = (spawnSync('git', ['credential', 'fill'], {
  input: 'protocol=https\nhost=github.com\n\n',
  encoding: 'utf8',
}).stdout.match(/^password=(.*)$/m) || [])[1]
if (!t) throw new Error('git credential helper 没给 token')

const OWNER = 'shuanglongdujian'
const REPO = 'dsh-doubao-signin'
const API = 'https://api.github.com'
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'))
const VERSION = pkg.version
const TAG_NAME = `v${VERSION}`

async function gh(method, route, body) {
  const r = await fetch(API + route, {
    method,
    headers: {
      Authorization: 'Bearer ' + t,
      'User-Agent': 'dsh-publish',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      Accept: 'application/vnd.github+json',
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  const json = await r.json().catch(() => null)
  return { status: r.status, json }
}

function listTrackedFiles() {
  const out = spawnSync('git', ['-C', ROOT, 'ls-files', '-z'], { encoding: 'utf8' })
  if (out.status !== 0) throw new Error(`git ls-files 失败: ${out.stderr}`)
  return out.stdout.split('\0').filter(Boolean).filter(f => f !== 'market-index.json')
}

async function putBlob(rel) {
  const content = fs.readFileSync(path.join(ROOT, rel))
  const r = await gh('POST', `/repos/${OWNER}/${REPO}/git/blobs`, {
    content: content.toString('base64'),
    encoding: 'base64',
  })
  if (r.status !== 201) throw new Error(`blob ${rel} 失败 ${r.status}: ${JSON.stringify(r.json)}`)
  return r.json.sha
}

const IDENTITY = { name: 'shuanglongdujian', email: '250778146+shuanglongdujian@users.noreply.github.com' }
const person = () => ({ ...IDENTITY, date: new Date().toISOString() })

async function headSha() {
  const r = await gh('GET', `/repos/${OWNER}/${REPO}/git/ref/heads/main`)
  if (r.status !== 200) throw new Error(`读 main 失败 ${r.status}: ${JSON.stringify(r.json)}`)
  return r.json.object.sha
}

async function pruneOldReleasesAndTags() {
  const relRes = await gh('GET', `/repos/${OWNER}/${REPO}/releases?per_page=100`)
  if (relRes.status === 200 && Array.isArray(relRes.json)) {
    const oldReleases = relRes.json.filter(x => x.tag_name !== TAG_NAME)
    for (const rel of oldReleases) {
      const del = await gh('DELETE', `/repos/${OWNER}/${REPO}/releases/${rel.id}`)
      if (del.status !== 204 && del.status !== 404) {
        console.warn(`⚠️ 删除 Release ${rel.tag_name} (${rel.id}) 返回 ${del.status}`)
      }
    }
    console.log(`🧹 已清理旧 GitHub Releases: ${oldReleases.length} 个`)
  }

  const tagsRes = await gh('GET', `/repos/${OWNER}/${REPO}/git/matching-refs/tags/`)
  if (tagsRes.status === 200 && Array.isArray(tagsRes.json)) {
    const oldRefs = tagsRes.json.filter(r => r.ref !== `refs/tags/${TAG_NAME}`)
    for (const ref of oldRefs) {
      const tagShort = ref.ref.replace(/^refs\/tags\//, '')
      const del = await gh('DELETE', `/repos/${OWNER}/${REPO}/git/refs/tags/${encodeURIComponent(tagShort)}`)
      if (del.status !== 204 && del.status !== 422 && del.status !== 404) {
        console.warn(`⚠️ 删除 Tag ${tagShort} 返回 ${del.status}`)
      }
    }
    console.log(`🧹 已清理旧远程 Tags: ${oldRefs.length} 个`)
  }
}

async function main() {
  const orphan = argv.has('--orphan')
  const base = orphan ? null : await headSha()
  console.log(orphan ? '模式: clean orphan root' : `当前 main: ${base}`)

  const files = listTrackedFiles()
  const treeEntries = []
  for (let i = 0; i < files.length; i += 8) {
    const batch = files.slice(i, i + 8)
    const shas = await Promise.all(batch.map(f => putBlob(f)))
    batch.forEach((f, idx) => {
      const normalized = f.replace(/\\/g, '/')
      treeEntries.push({ path: normalized, mode: '100644', type: 'blob', sha: shas[idx] })
    })
    process.stdout.write('.')
  }
  console.log(`\nblobs 完成（共 ${treeEntries.length} 个文件）`)

  const tree1 = await gh('POST', `/repos/${OWNER}/${REPO}/git/trees`, {
    ...(base ? { base_tree: base } : {}),
    tree: treeEntries,
  })
  if (tree1.status !== 201) throw new Error(`tree1 失败 ${tree1.status}: ${JSON.stringify(tree1.json)}`)

  const msg1 = argVal('message') ?? `feat: ${TAG_NAME} — Doubao Seedream/Seedance studio, 15+2 models, ephemeral engine, and local OpenAI/Anthropic/MCP gateway`
  const c1 = await gh('POST', `/repos/${OWNER}/${REPO}/git/commits`, {
    tree: tree1.json.sha,
    message: msg1,
    parents: base ? [base] : [],
    author: person(),
    committer: person(),
  })
  if (c1.status !== 201) throw new Error(`commit1 失败 ${c1.status}: ${JSON.stringify(c1.json)}`)
  const commit1 = c1.json.sha
  console.log('commit1', commit1)

  const gen = spawnSync(process.execPath, [
    path.join(ROOT, 'scripts', 'build-index.mjs'),
    '--commit', commit1,
    '--out', path.join(ROOT, 'market-index.json'),
  ], { cwd: ROOT, encoding: 'utf8' })
  if (gen.status !== 0) throw new Error(`build-index 失败: ${gen.stderr || gen.stdout}`)
  console.log((gen.stdout ?? '').trim())

  const idxSha = await putBlob('market-index.json')
  const tree2 = await gh('POST', `/repos/${OWNER}/${REPO}/git/trees`, {
    base_tree: commit1,
    tree: [{ path: 'market-index.json', mode: '100644', type: 'blob', sha: idxSha }],
  })
  if (tree2.status !== 201) throw new Error(`tree2 失败 ${tree2.status}: ${JSON.stringify(tree2.json)}`)

  const c2 = await gh('POST', `/repos/${OWNER}/${REPO}/git/commits`, {
    tree: tree2.json.sha,
    message: `chore(index): build market-index.json for ${TAG_NAME}`,
    parents: [commit1],
    author: person(),
    committer: person(),
  })
  if (c2.status !== 201) throw new Error(`commit2 失败 ${c2.status}: ${JSON.stringify(c2.json)}`)
  const commit2 = c2.json.sha
  console.log('commit2', commit2)

  const upd = await gh('PATCH', `/repos/${OWNER}/${REPO}/git/refs/heads/main`, {
    sha: commit2,
    force: orphan,
  })
  if (upd.status !== 200) throw new Error(`ref 更新失败 ${upd.status}: ${JSON.stringify(upd.json)}`)

  if (argv.has('--prune-old')) {
    console.warn('⚠️⚠️ 危险操作：--prune-old 将删除历史 Release 和 Tag，老用户锁定的 commit 链接会失效！请确认你真的需要这么做。')
    await pruneOldReleasesAndTags()
  }

  if (argv.has('--tag')) {
    const existingTag = await gh('GET', `/repos/${OWNER}/${REPO}/git/ref/tags/${encodeURIComponent(TAG_NAME)}`)
    if (existingTag.status === 200) {
      await gh('PATCH', `/repos/${OWNER}/${REPO}/git/refs/tags/${encodeURIComponent(TAG_NAME)}`, { sha: commit2, force: true })
    } else {
      const crTag = await gh('POST', `/repos/${OWNER}/${REPO}/git/refs`, {
        ref: `refs/tags/${TAG_NAME}`,
        sha: commit2,
      })
      if (crTag.status !== 201) throw new Error(`创建 Tag 失败 ${crTag.status}: ${JSON.stringify(crTag.json)}`)
    }

    const notesFile = argVal('notes-file')
    const notesBody = notesFile && fs.existsSync(notesFile)
      ? fs.readFileSync(notesFile, 'utf8')
      : (argVal('notes') ?? `${TAG_NAME} 正式大版本发布。`)

    let releaseId = null
    const relByTag = await gh('GET', `/repos/${OWNER}/${REPO}/releases/tags/${encodeURIComponent(TAG_NAME)}`)
    if (relByTag.status === 200) {
      releaseId = relByTag.json.id
      await gh('PATCH', `/repos/${OWNER}/${REPO}/releases/${releaseId}`, {
        name: argVal('title') ?? `${TAG_NAME} — Seedream 生图 / Seedance 生视频、创作画廊与本机兼容网关`,
        body: notesBody,
        draft: false,
        prerelease: false,
      })
    } else {
      const crRel = await gh('POST', `/repos/${OWNER}/${REPO}/releases`, {
        tag_name: TAG_NAME,
        target_commitish: 'main',
        name: argVal('title') ?? `${TAG_NAME} — Seedream 生图 / Seedance 生视频、创作画廊与本机兼容网关`,
        body: notesBody,
        draft: false,
        prerelease: false,
      })
      if (crRel.status !== 201) throw new Error(`创建 Release 失败 ${crRel.status}: ${JSON.stringify(crRel.json)}`)
      releaseId = crRel.json.id
    }
    console.log(`🏷️ 已发布 Tag 与 Release: ${TAG_NAME}`)

    // 自动打包离线 .tgz 并上传为 Release 附件，方便无 Git / 无法直连 GitHub 的用户安装
    const packRes = process.platform === 'win32'
      ? spawnSync('cmd.exe', ['/d', '/s', '/c', 'npm pack --silent'], { cwd: ROOT, encoding: 'utf8' })
      : spawnSync('npm', ['pack', '--silent'], { cwd: ROOT, encoding: 'utf8' })
    const packedName = (packRes.stdout ?? '').trim().split(/\r?\n/).pop()
    if (packRes.status !== 0 || !packedName || !fs.existsSync(path.join(ROOT, packedName))) {
      throw new Error(`npm pack 失败，终止发布（未上传离线包）: ${packRes.stderr || packRes.stdout}`)
    }
    const tgzPath = path.join(ROOT, packedName)
    try {
      const tgzBytes = fs.readFileSync(tgzPath)
      const uploaded = []
      try {
        // 先传临时文件名，全部上传成功后再替换旧附件并改名，避免失败时 Release 丢失安装包。
        const stamp = Date.now()
        for (const [i, assetName] of [packedName, `${pkg.name}.tgz`].entries()) {
          const tempName = `${assetName}.uploading-${stamp}-${i}`
          const up = await fetch(`https://uploads.github.com/repos/${OWNER}/${REPO}/releases/${releaseId}/assets?name=${encodeURIComponent(tempName)}`, {
            method: 'POST',
            headers: {
              Authorization: 'Bearer ' + t,
              'User-Agent': 'dsh-publish',
              'Content-Type': 'application/gzip',
              'Content-Length': String(tgzBytes.length),
            },
            body: tgzBytes,
          })
          if (up.status !== 201) {
            throw new Error(`上传 Release 附件 ${assetName} 失败，HTTP ${up.status}`)
          }
          const body = await up.json()
          uploaded.push({ id: body.id, assetName })
        }
      } catch (err) {
        // 清理残留临时附件
        const listRes = await gh('GET', `/repos/${OWNER}/${REPO}/releases/${releaseId}/assets`).catch(() => ({ json: [] }))
        for (const a of Array.isArray(listRes.json) ? listRes.json : []) {
          if (String(a.name).includes('.uploading-')) await gh('DELETE', `/repos/${OWNER}/${REPO}/releases/assets/${a.id}`).catch(() => {})
        }
        throw err
      }
      const existingAssets = await gh('GET', `/repos/${OWNER}/${REPO}/releases/${releaseId}/assets`)
      const assetList = Array.isArray(existingAssets.json) ? existingAssets.json : []
      for (const item of uploaded) {
        for (const dup of assetList.filter(a => a.name === item.assetName)) {
          await gh('DELETE', `/repos/${OWNER}/${REPO}/releases/assets/${dup.id}`)
        }
        const renamed = await gh('PATCH', `/repos/${OWNER}/${REPO}/releases/assets/${item.id}`, { name: item.assetName })
        if (renamed.status !== 200) throw new Error(`重命名附件为 ${item.assetName} 失败: HTTP ${renamed.status}`)
        console.log(`📦 已上传离线安装包附件: ${item.assetName} (${(tgzBytes.length / 1024).toFixed(1)} KB)`)
      }
    } finally {
      fs.rmSync(tgzPath, { force: true })
    }
  }

  console.log('\n✅ 已发布')
  console.log('  仓库:        https://github.com/' + OWNER + '/' + REPO)
  console.log('  插件提交:    ' + commit1)
  console.log('  索引提交:    ' + commit2)
  console.log('  推荐安装:    DSH 设置页插件管理器搜索安装，或下载离线 .tgz 后用官方插件管理器/安装脚本安装')
}

main().catch(e => { console.error('❌', e.message); process.exit(1) })
