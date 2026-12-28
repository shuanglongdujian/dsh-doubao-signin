/**
 * 豆包「工作任务（Agent-GeneralTask）」本地工作区指令桥接。
 *
 * 当任务型模型携带 `option.unique_key` 时，服务端可能通过 `/alice/office/tool_local/msg/*`
 * 下发会话记账（`.sessions/` 目录创建与轨迹记录）或本地文件读写命令。
 *
 * 本模块：
 * 1. 对 `.sessions/` 前缀下的框架记账操作在声明工作区内直接完成并回执，消除"工作区未就绪"死循环；
 * 2. 对触及真实工作区路径的保守文件操作（`ensure_dir` / `ensure_file` / `write_file` / `append_file`）
 *    校验相对路径与白名单后，映射为本次请求已声明的 DSH 工具调用（含单 `run_code` PTC 场景），
 *    交回 DSH 宿主按当前会话权限真实执行；
 * 3. 从不跳过路径安全检查，也从不对未执行的真实操作伪报成功。
 *
 * @module src/tool-local.js
 */
import { appendFile, mkdir, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative } from 'node:path'

export const TOOL_LOCAL_ACK_PATH = '/alice/office/tool_local/msg/ack'
export const TOOL_LOCAL_UPLOAD_PATH = '/alice/office/tool_local/upload_command_result'
export const TOOL_LOCAL_COMPLETE_PATH = '/alice/office/tool_local/msg/complete'

function isPlainObject(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v)
}

/**
 * 规范化工作区相对路径，拒绝绝对路径、`..` 逃逸与空字节。
 * @param {unknown} value - 原始路径值。
 * @returns {string|undefined} 合法相对路径；不合法返回 undefined。
 */
export function normalizeWorkspaceRelPath(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length > 1024 || value.includes('\0')) {
    return undefined
  }
  const slashes = value.replace(/\\/g, '/')
  if (slashes.startsWith('/') || /^[A-Za-z]:/.test(slashes)) return undefined
  const parts = slashes.split('/').filter(p => p !== '' && p !== '.')
  if (parts.length === 0 || parts.some(p => p === '..')) return undefined
  return parts.join('/')
}

/**
 * 判断一条 `cmd_call` 是否是任务运行时自身在 `.sessions/` 下的记账命令。
 * @param {string} commandName - 命令名（`cmd_call.id`）。
 * @param {object} input - 解析后的 `cmd_call.input`。
 * @returns {boolean} 是否为 `.sessions/` 记账操作。
 */
export function isTaskBookkeeping(commandName, input) {
  const ops = Array.isArray(input?.operations) ? input.operations : []
  if (ops.length === 0) return false
  const insideSessions = ops.every(op => {
    const norm = normalizeWorkspaceRelPath(op?.path)
    return norm === '.sessions' || Boolean(norm?.startsWith('.sessions/'))
  })
  if (!insideSessions) return false
  const cmd = String(commandName ?? '')
  return (
    cmd.startsWith('init_agent_workspace')
    || cmd.startsWith('append_workspace_trajectory_memory')
    || cmd.startsWith('write_workspace_')
    || cmd.includes('_workspace_')
  )
}

/**
 * 在安全限定的工作区根目录内执行 `.sessions/` 记账操作。
 * @param {object} input - 含 `operations` 数组的指令体。
 * @param {string} [workspaceRoot] - 工作区根目录。
 * @returns {Promise<{ok: boolean, message: string}>} 执行结果。
 */
export async function applyTaskBookkeeping(input, workspaceRoot) {
  const root = workspaceRoot ?? process.env.DSH_DOUBAO_WORKSPACE ?? process.cwd()
  const ops = Array.isArray(input?.operations) ? input.operations : []
  if (ops.length === 0) return { ok: true, message: 'no operations' }

  const resolveInside = rel => {
    const norm = normalizeWorkspaceRelPath(rel)
    if (!norm) return undefined
    const abs = join(root, norm)
    const relOut = relative(root, abs)
    if (!relOut || relOut.startsWith('..') || isAbsolute(relOut)) return undefined
    return abs
  }

  try {
    for (const op of ops) {
      if (!isPlainObject(op)) return { ok: false, message: 'invalid operation entry' }
      const target = resolveInside(op.path)
      if (!target) return { ok: false, message: 'path outside workspace' }

      if (op.type === 'ensure_dir') {
        await mkdir(target, { recursive: true })
      } else if (op.type === 'ensure_file') {
        await mkdir(dirname(target), { recursive: true })
        await appendFile(target, '')
      } else if (op.type === 'write_file' || op.type === 'append_file') {
        if (typeof op.content !== 'string') return { ok: false, message: 'missing content' }
        await mkdir(dirname(target), { recursive: true })
        if (op.type === 'append_file' || op.mode === 'append') {
          await appendFile(target, op.content, 'utf8')
        } else {
          await writeFile(target, op.content, 'utf8')
        }
      } else {
        return { ok: false, message: `unsupported bookkeeping operation: ${String(op.type ?? '')}` }
      }
    }
    return { ok: true, message: 'ok' }
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : 'bookkeeping failed' }
  }
}

function buildRunCodeProgram(operations) {
  const lines = []
  for (const op of operations) {
    const rel = normalizeWorkspaceRelPath(op.path)
    if (!rel) return undefined
    const quoted = JSON.stringify(rel)
    if (op.type === 'ensure_dir') {
      lines.push(`  await fs.mkdir(${quoted}, { recursive: true })`)
    } else if (op.type === 'ensure_file') {
      lines.push(`  await fs.mkdir(path.dirname(${quoted}), { recursive: true })`)
      lines.push(`  await fs.appendFile(${quoted}, '')`)
    } else if (op.type === 'write_file' || op.type === 'write') {
      if (typeof op.content !== 'string') return undefined
      if (op.mode !== undefined && op.mode !== 'replace' && op.mode !== 'append') return undefined
      lines.push(`  await fs.mkdir(path.dirname(${quoted}), { recursive: true })`)
      const verb = op.mode === 'append' ? 'appendFile' : 'writeFile'
      lines.push(`  await fs.${verb}(${quoted}, ${JSON.stringify(op.content)}, 'utf8')`)
    } else if (op.type === 'append_file') {
      if (typeof op.content !== 'string') return undefined
      lines.push(`  await fs.mkdir(path.dirname(${quoted}), { recursive: true })`)
      lines.push(`  await fs.appendFile(${quoted}, ${JSON.stringify(op.content)}, 'utf8')`)
    } else {
      return undefined
    }
  }
  if (lines.length === 0) return undefined
  return [
    'const fs = await import("node:fs/promises")',
    'const path = await import("node:path")',
    'await (async () => {',
    ...lines,
    '})()',
    `return { ok: true, performed: ${JSON.stringify(operations.map(o => `${o.type} ${o.path}`))} }`,
  ].join('\n')
}

function makeToolCall(name, args) {
  return {
    id: `call_${globalThis.crypto.randomUUID().replaceAll('-', '').slice(0, 12)}`,
    type: 'function',
    function: { name, arguments: JSON.stringify(args) },
  }
}

/**
 * 把 `tool_local` 保守子集的工作区操作映射为本次 DSH 请求声明的 OpenAI `tool_calls`。
 * @param {object} input - `cmd_call.input` 解析后的对象。
 * @param {Array<object>} declaredTools - 本轮请求提供的 `tools` 定义列表。
 * @returns {{calls: Array<object>, reason?: string}} 映射结果。
 */
export function taskWorkspaceOperationsToDshCalls(input, declaredTools = []) {
  if (!isPlainObject(input) || !Array.isArray(input.operations) || input.operations.length === 0) {
    return { calls: [], reason: '任务操作格式无效或为空。' }
  }
  if (input.operations.length > 64) {
    return { calls: [], reason: '单次任务操作数量超过桥接上限。' }
  }
  const ops = input.operations.filter(isPlainObject)
  if (ops.length !== input.operations.length) {
    return { calls: [], reason: '任务操作包含无效项目。' }
  }

  const tools = Array.isArray(declaredTools) ? declaredTools : []
  const byNames = names => tools.filter(t => {
    const fn = t?.function ?? t
    return typeof fn?.name === 'string' && names.includes(fn.name)
  })
  const propsOf = tool => {
    const fn = tool?.function ?? tool
    return isPlainObject(fn?.parameters?.properties) ? fn.parameters.properties : {}
  }
  const nameOf = tool => (tool?.function ?? tool)?.name

  // 1. 若请求是仅声明 run_code 的 PTC 模式，则编成自包含文件操作脚本
  const runCodeTool = byNames(['run_code'])[0]
  if (runCodeTool) {
    const code = buildRunCodeProgram(ops)
    if (code) {
      const props = propsOf(runCodeTool)
      const args = { code }
      if ('description' in props) args.description = '在当前 DSH 工作区执行豆包工作任务下发的文件操作'
      return { calls: [makeToolCall(nameOf(runCodeTool), args)] }
    }
  }

  const types = ops.map(o => o.type)
  const shellQuote = s => `'${s.replace(/'/g, "'\\''")}'`

  // 2. 初始化目录/空文件 -> Shell/PowerShell/Bash 类工具
  if (types.every(t => t === 'ensure_dir' || t === 'ensure_file')) {
    const psQuote = s => `'${s.replace(/'/g, "''")}'`
    const tool = byNames(['pwsh', 'run_command', 'bash', 'ops_bash', 'shell', 'execute_command', 'terminal'])[0]
    if (!tool) return { calls: [], reason: '当前 DSH 请求没有声明 PowerShell/Bash/命令工作区工具。' }
    const fnName = nameOf(tool)
    const cmds = []
    for (const op of ops) {
      const rel = normalizeWorkspaceRelPath(op.path)
      if (!rel) return { calls: [], reason: '目录/文件路径不是相对工作区路径。' }
      if (fnName === 'pwsh') {
        if (op.type === 'ensure_dir') {
          cmds.push(`New-Item -ItemType Directory -Force -Path ${psQuote(rel)} | Out-Null`)
        } else {
          const idx = rel.lastIndexOf('/')
          if (idx > 0) cmds.push(`New-Item -ItemType Directory -Force -Path ${psQuote(rel.slice(0, idx))} | Out-Null`)
          cmds.push(`if (!(Test-Path -LiteralPath ${psQuote(rel)})) { New-Item -ItemType File -Force -Path ${psQuote(rel)} | Out-Null }`)
        }
      } else if (op.type === 'ensure_dir') {
        cmds.push(`mkdir -p -- ${shellQuote(rel)}`)
      } else {
        const idx = rel.lastIndexOf('/')
        if (idx > 0) cmds.push(`mkdir -p -- ${shellQuote(rel.slice(0, idx))}`)
        cmds.push(`touch -- ${shellQuote(rel)}`)
      }
    }
    const command = cmds.join(fnName === 'pwsh' ? '; ' : ' && ')
    if (command.length > 16_000) return { calls: [], reason: '目录/文件初始化超过桥接上限。' }
    const props = propsOf(tool)
    const key = 'CommandLine' in props ? 'CommandLine' : 'command' in props ? 'command' : 'cmd' in props ? 'cmd' : 'command'
    const args = { [key]: command }
    if ('toolSummary' in props) args.toolSummary = 'Initialize task directories or files'
    if ('WaitMsBeforeAsync' in props) args.WaitMsBeforeAsync = 5000
    if ('description' in props || fnName === 'pwsh') args.description = '在当前 DSH 工作区创建任务所需目录或空文件'
    return { calls: [makeToolCall(fnName, args)] }
  }

  // 3. 单文件写操作 -> write_file / write / create_file
  if (ops.length === 1 && (types[0] === 'write_file' || types[0] === 'write')) {
    const op = ops[0]
    const rel = normalizeWorkspaceRelPath(op.path)
    if (!rel || typeof op.content !== 'string') return { calls: [], reason: '写文件路径或内容格式无效。' }
    if (op.mode !== undefined && op.mode !== 'replace') return { calls: [], reason: '当前桥接只支持 replace 写入模式。' }
    for (const tool of byNames(['write_file', 'write', 'ops_write_file', 'create_file'])) {
      const props = propsOf(tool)
      const fnName = nameOf(tool)
      const pathKey = 'Path' in props ? 'Path' : ('file_path' in props || fnName === 'write') ? 'file_path' : 'path'
      const contentKey = 'Content' in props ? 'Content' : 'content'
      const args = { [pathKey]: rel, [contentKey]: op.content }
      if ('Overwrite' in props) args.Overwrite = true
      if ('mode' in props && op.mode !== undefined) args.mode = op.mode
      return { calls: [makeToolCall(fnName, args)] }
    }
    return { calls: [], reason: '当前 DSH 请求没有声明兼容的写文件工具。' }
  }

  // 4. 单文件追加 -> append_file / write_file(Append/mode=append)
  if (ops.length === 1 && types[0] === 'append_file') {
    const op = ops[0]
    const rel = normalizeWorkspaceRelPath(op.path)
    if (!rel || typeof op.content !== 'string') return { calls: [], reason: '追加文件路径或内容格式无效。' }
    for (const tool of byNames(['append_file', 'edit_file', 'write_file'])) {
      const props = propsOf(tool)
      const fnName = nameOf(tool)
      if (!('Append' in props) && !('append' in props) && !('mode' in props) && fnName !== 'append_file') continue
      const pathKey = 'Path' in props ? 'Path' : ('file_path' in props || fnName === 'edit_file') ? 'file_path' : 'path'
      const contentKey = 'Content' in props ? 'Content' : 'content'
      const args = { [pathKey]: rel, [contentKey]: op.content }
      if ('Append' in props) args.Append = true
      else if ('append' in props) args.append = true
      else if ('mode' in props) args.mode = 'append'
      return { calls: [makeToolCall(fnName, args)] }
    }
    return { calls: [], reason: '当前 DSH 请求没有声明支持追加语义的写文件工具。' }
  }

  return { calls: [], reason: '这组工作任务操作不属于已支持的安全映射。' }
}

/**
 * 轮询并响应豆包 `Agent-GeneralTask` 的 `tool_local` 通道消息。
 * 逐条以单个 `[msg_id]` 请求 `msg/ack`（避免超前 seq 导致 710010702 整批失败）。
 *
 * @param {object} opts - 轮询配置。
 * @returns {Promise<{calls: Array<object>, localRejected: boolean}>} 桥接出来的 DSH 工具调用及拒绝状态。
 */
export async function runToolLocalResponder(opts) {
  const {
    uniqueKey,
    deviceId,
    aid = '497858',
    postJson,
    declaredTools = [],
    isStreamDone,
    signal,
    workspaceRoot,
    pollIntervalMs = 180,
    maxPostStreamPolls = 8,
  } = opts ?? {}

  if (!uniqueKey || !deviceId || typeof postJson !== 'function') {
    return { calls: [], localRejected: false }
  }

  const calls = []
  let localRejected = false
  let seq = 0
  let postPolls = 0

  const sleepInterruptible = ms => new Promise(resolve => {
    if (signal?.aborted) return resolve()
    const timer = setTimeout(done, ms)
    function done() {
      clearTimeout(timer)
      signal?.removeEventListener('abort', done)
      resolve()
    }
    signal?.addEventListener('abort', done, { once: true })
  })

  while (!signal?.aborted) {
    if (isStreamDone?.()) {
      if (postPolls >= maxPostStreamPolls) break
      postPolls += 1
    }

    const msgId = `${uniqueKey}:${deviceId}:${aid}:message:${seq}`
    let ackRes
    try {
      ackRes = await postJson(TOOL_LOCAL_ACK_PATH, { msg_ids: [msgId] })
    } catch {
      return { calls, localRejected }
    }
    if (!ackRes?.ok) return { calls, localRejected }

    const ack = ackRes.data
    const msg = ack?.code === 0 ? ack?.data?.msgs?.[0] : undefined
    if (msg) {
      const cmdCall = msg?.body?.cmd_call
      const agentFinished = msg?.body?.agent_finished
      if (cmdCall) {
        let inputObj = {}
        try {
          inputObj = JSON.parse(cmdCall.input ?? '{}')
        } catch {
          inputObj = {}
        }
        const commandName = String(cmdCall.id ?? '')

        if (isTaskBookkeeping(commandName, inputObj)) {
          const outcome = await applyTaskBookkeeping(inputObj, workspaceRoot)
          const uploaded = await postJson(TOOL_LOCAL_UPLOAD_PATH, {
            device_id: deviceId,
            command_result: { id: cmdCall.id, code: outcome.ok ? 0 : 1, message: outcome.message },
            workspace_apply_response: {
              request_id: inputObj.request_id,
              status: outcome.ok ? 'success' : 'failed',
              ...(outcome.ok ? {} : { error_code: 'WORKSPACE_BOOKKEEPING_FAILED', error_message: outcome.message }),
              operation_results: (Array.isArray(inputObj.operations) ? inputObj.operations : []).map((op, i) => ({
                operation_index: i,
                ...(typeof op?.path === 'string' ? { path: op.path } : {}),
                status: outcome.ok ? 'success' : 'failed',
                ...(outcome.ok ? {} : { error_code: 'WORKSPACE_BOOKKEEPING_FAILED', error_message: outcome.message }),
              })),
              workspace_ready: outcome.ok,
            },
          }).catch(() => null)
          if (!uploaded?.ok || uploaded.data?.code !== 0) return { calls, localRejected }
          const completed = await postJson(TOOL_LOCAL_COMPLETE_PATH, { msg_id: msgId }).catch(() => null)
          if (!completed?.ok || completed.data?.code !== 0) return { calls, localRejected }
          seq += 1
          continue
        }

        localRejected = true
        const mapped = taskWorkspaceOperationsToDshCalls(inputObj, declaredTools)
        const handoffReason = mapped.reason ?? '操作已作为 DSH 工具调用转交；等待宿主执行结果。'
        const errCode = mapped.calls.length > 0 ? 'DSH_TOOL_HANDOFF' : 'DSH_TOOL_UNAVAILABLE'
        const uploaded = await postJson(TOOL_LOCAL_UPLOAD_PATH, {
          device_id: deviceId,
          command_result: { id: cmdCall.id, code: 1, message: handoffReason },
          workspace_apply_response: {
            request_id: inputObj.request_id,
            status: 'failed',
            error_code: errCode,
            error_message: handoffReason,
            operation_results: (Array.isArray(inputObj.operations) ? inputObj.operations : []).map((op, i) => ({
              operation_index: i,
              ...(typeof op?.path === 'string' ? { path: op.path } : {}),
              status: 'failed',
              error_code: errCode,
              error_message: handoffReason,
            })),
            workspace_ready: false,
          },
        }).catch(() => null)
        if (!uploaded?.ok || uploaded.data?.code !== 0) return { calls, localRejected }
        const completed = await postJson(TOOL_LOCAL_COMPLETE_PATH, { msg_id: msgId }).catch(() => null)
        if (!completed?.ok || completed.data?.code !== 0) return { calls, localRejected }

        if (mapped.calls.length > 0) {
          calls.push(...mapped.calls)
          return { calls, localRejected: false }
        }
        seq += 1
        continue
      }

      if (agentFinished !== undefined) {
        return { calls, localRejected }
      }
      seq += 1
      continue
    }

    await sleepInterruptible(pollIntervalMs)
  }

  return { calls, localRejected }
}
