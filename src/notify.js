/**
 * 长耗时媒体任务完成/失败提醒（借鉴 Magpie `gateway-notify` 思路）。
 *
 * 特点：
 * - 仅在任务达到时长阈值或视频任务完结/失败时触发，不打扰日常短对话；
 * - 支持本机桌面系统通知 + 可选通用 Webhook（仅发事件摘要，不含 Cookie 或隐私正文）。
 *
 * @module src/notify.js
 */
import { spawn } from 'node:child_process'
import { basename } from 'node:path'

function formatNotifyText(ev) {
  const kindLabel = ev.kind === 'video' ? '视频' : '图片'
  if (ev.status === 'completed') {
    const fileNote = ev.localPath ? `（已保存: ${basename(ev.localPath)}）` : ''
    return {
      title: `豆包${kindLabel}生成完成`,
      body: `模型 ${ev.model || 'doubao'} 耗时 ${Math.max(1, Math.round((ev.elapsedMs || 0) / 1000))}s 出片${fileNote}`,
    }
  }
  return {
    title: `豆包${kindLabel}生成失败`,
    body: String(ev.error || '任务未能完成').slice(0, 140),
  }
}

function sendDesktopToast(title, body, { platform = process.platform, spawnImpl = spawn } = {}) {
  try {
    if (platform === 'win32') {
      const esc = s => String(s).replace(/['"\r\n]/g, ' ')
      const ps = [
        'Add-Type -AssemblyName System.Windows.Forms',
        'Add-Type -AssemblyName System.Drawing',
        '$n = New-Object System.Windows.Forms.NotifyIcon',
        '$n.Icon = [System.Drawing.SystemIcons]::Information',
        '$n.Visible = $true',
        `$n.ShowBalloonTip(5000, '${esc(title)}', '${esc(body)}', [System.Windows.Forms.ToolTipIcon]::Info)`,
        'Start-Sleep -Milliseconds 5200',
        '$n.Dispose()',
      ].join('; ')
      const child = spawnImpl('powershell', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', ps], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      })
      child.unref?.()
      return true
    }
    if (platform === 'darwin') {
      const esc = s => String(s).replace(/["\\\r\n]/g, ' ')
      const child = spawnImpl('osascript', ['-e', `display notification "${esc(body)}" with title "${esc(title)}"`], {
        detached: true,
        stdio: 'ignore',
      })
      child.unref?.()
      return true
    }
    const child = spawnImpl('notify-send', [title, body], { detached: true, stdio: 'ignore' })
    child.unref?.()
    return true
  } catch {
    return false
  }
}

/**
 * 发送媒体任务完结提醒（桌面通知 + 可选 Webhook）。
 * @param {object} event - `{ kind, status, id, model, elapsedMs, localPath, url, error }`。
 * @param {object} [opts] - `{ webhookUrl, desktop, minDurationMs, fetchImpl, spawnImpl, platform }`。
 * @returns {Promise<{desktopSent: boolean, webhookSent: boolean}>} 发送状态。
 */
export async function notifyMediaEvent(event, opts = {}) {
  const minMs = Number.isFinite(Number(opts.minDurationMs)) ? Number(opts.minDurationMs) : 30_000
  const elapsedMs = Number(event?.elapsedMs ?? 0)
  if (event?.kind !== 'video' && elapsedMs < minMs) {
    return { desktopSent: false, webhookSent: false }
  }

  const { title, body } = formatNotifyText(event ?? {})
  const desktopSent = opts.desktop === true
    ? sendDesktopToast(title, body, { platform: opts.platform, spawnImpl: opts.spawnImpl })
    : false

  let webhookSent = false
  const webhookUrl = String(opts.webhookUrl ?? '').trim()
  if (/^https?:\/\//i.test(webhookUrl)) {
    try {
      const fetchImpl = opts.fetchImpl ?? fetch
      const res = await fetchImpl(webhookUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          event: 'doubao_media_done',
          kind: event?.kind ?? 'video',
          status: event?.status ?? 'completed',
          id: event?.id,
          model: event?.model,
          elapsedSec: Math.round(elapsedMs / 1000),
          ...(event?.localPath ? { localPath: event.localPath } : {}),
          ...(event?.error ? { error: String(event.error).slice(0, 200) } : {}),
        }),
        signal: AbortSignal.timeout(8_000),
      })
      webhookSent = Boolean(res?.ok)
    } catch {
      webhookSent = false
    }
  }

  return { desktopSent, webhookSent }
}
