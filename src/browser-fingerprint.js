/** 兼容读取旧版保存在本机的网页身份信息。 */
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'

export function fingerprintPath() {
  return path.join(process.env.DSH_HOME ?? path.join(os.homedir(), '.dsh'), 'doubao-signin', 'fingerprint.json')
}

/**
 * 读已保存的指纹。
 * @returns {object|undefined} 指纹文档。
 */
export function loadFingerprint() {
  try {
    const parsed = JSON.parse(fs.readFileSync(fingerprintPath(), 'utf8'))
    if (!parsed?.query) return undefined
    return parsed
  } catch {
    return undefined
  }
}

/**
 * 从指纹里取出身份三元组（给聊天/原生通道用）。
 * @returns {{deviceId: string, fp: string, webId: string}|undefined} 身份。
 */
export function identityFromFingerprint() {
  const fp = loadFingerprint()
  if (!fp) return undefined
  const deviceId = fp.query.device_id
  if (!deviceId) return undefined
  return {
    deviceId: String(deviceId),
    fp: fp.query.fp ?? `verify_${deviceId}`,
    webId: fp.query.web_id ?? String(deviceId),
    userAgent: fp.userAgent,
    referer: fp.referer,
    secChUa: fp.secChUa,
  }
}
