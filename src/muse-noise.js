/**
 * 纯 Node.js Muse Hatch 底层加密与 Protobuf 线协议实现：
 * - Noise_XX_25519_AESGCM_SHA256 握手与传输加解密（基于 node:crypto 原生 X25519 + AES-256-GCM + SHA-256）
 * - Hatch ServiceRequest / ServiceResponse / ServiceFrame / ApplicationRequest / ApplicationResponse / NoiseTransportFrame 编解码与分片重组
 *
 * @module src/muse-noise.js
 */
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  createPrivateKey,
  createPublicKey,
  diffieHellman,
  generateKeyPairSync,
  randomBytes,
} from 'node:crypto'

export const NOISE_PROTOCOL_NAME = 'Noise_XX_25519_AESGCM_SHA256'

export const HATCH_SERVICE = Object.freeze({
  DAEMON: 0,
  SENTINEL: 1,
  VAULT: 2,
  AUTHD: 3,
})

const MAX_CHUNK_PAYLOAD = 4 << 20
const DEFAULT_SEND_CHUNK_SIZE = 48 << 10
const MAX_CHUNKS = 256
const MAX_ASSEMBLY_BYTES = 64 << 20

const X25519_SPKI_PREFIX = Buffer.from('302a300506032b656e032100', 'hex')
const X25519_PKCS8_PREFIX = Buffer.from('302e020100300506032b656e04220420', 'hex')

const XX_PATTERNS = [
  ['e'],
  ['e', 'ee', 's', 'es'],
  ['s', 'se'],
]

function hmacSha256(key, ...parts) {
  const m = createHmac('sha256', key)
  for (const p of parts) {
    if (p?.length) m.update(p)
  }
  return m.digest()
}

function hkdf2(ck, ikm) {
  const temp = hmacSha256(ck, ikm || Buffer.alloc(0))
  const o1 = hmacSha256(temp, Buffer.from([1]))
  const o2 = hmacSha256(temp, o1, Buffer.from([2]))
  return [o1, o2]
}

function x25519PublicKeyFromRaw(raw32) {
  if (!Buffer.isBuffer(raw32) || raw32.length !== 32) {
    throw new Error('X25519 公钥长度必须为 32 字节')
  }
  return createPublicKey({
    key: Buffer.concat([X25519_SPKI_PREFIX, raw32]),
    format: 'der',
    type: 'spki',
  })
}

function generateOrLoadX25519KeyPair(seedOrPair) {
  if (!seedOrPair) {
    const { publicKey, privateKey } = generateKeyPairSync('x25519')
    const spki = publicKey.export({ format: 'der', type: 'spki' })
    return { privateKey, publicRaw: Buffer.from(spki.subarray(-32)) }
  }
  if (Buffer.isBuffer(seedOrPair)) {
    if (seedOrPair.length !== 32) throw new Error('X25519 私钥种子必须为 32 字节')
    const privateKey = createPrivateKey({
      key: Buffer.concat([X25519_PKCS8_PREFIX, seedOrPair]),
      format: 'der',
      type: 'pkcs8',
    })
    const pubSpki = createPublicKey(privateKey).export({ format: 'der', type: 'spki' })
    return { privateKey, publicRaw: Buffer.from(pubSpki.subarray(-32)) }
  }
  if (seedOrPair.privateKey) {
    const pubKey = seedOrPair.publicKey ?? createPublicKey(seedOrPair.privateKey)
    const pubSpki = pubKey.export({ format: 'der', type: 'spki' })
    return { privateKey: seedOrPair.privateKey, publicRaw: Buffer.from(pubSpki.subarray(-32)) }
  }
  throw new Error('无效的 X25519 密钥对')
}

/**
 * 单向 AES-256-GCM Noise CipherState（12 字节 nonce = 4 字节 0 + 8 字节大端计数器）。
 */
export class NoiseCipherState {
  constructor() {
    this.key = null
    this.n = 0n
  }

  init(key) {
    if (!Buffer.isBuffer(key) || key.length !== 32) {
      throw new Error('Noise 密钥必须为 32 字节')
    }
    this.key = Buffer.from(key)
    this.n = 0n
  }

  hasKey() {
    return this.key !== null
  }

  _nonce() {
    const nb = Buffer.alloc(12)
    nb.writeBigUInt64BE(this.n, 4)
    return nb
  }

  encrypt(ad, plaintext) {
    const pt = plaintext ? Buffer.from(plaintext) : Buffer.alloc(0)
    if (!this.key) return pt
    const cipher = createCipheriv('aes-256-gcm', this.key, this._nonce(), { authTagLength: 16 })
    if (ad?.length) cipher.setAAD(ad)
    const enc = cipher.update(pt)
    const fin = cipher.final()
    const tag = cipher.getAuthTag()
    this.n += 1n
    return Buffer.concat([enc, fin, tag])
  }

  decrypt(ad, ciphertext) {
    const ct = ciphertext ? Buffer.from(ciphertext) : Buffer.alloc(0)
    if (!this.key) return ct
    if (ct.length < 16) throw new Error('noise: ciphertext too short')
    const data = ct.subarray(0, ct.length - 16)
    const tag = ct.subarray(ct.length - 16)
    const decipher = createDecipheriv('aes-256-gcm', this.key, this._nonce(), { authTagLength: 16 })
    if (ad?.length) decipher.setAAD(ad)
    decipher.setAuthTag(tag)
    let out
    try {
      out = Buffer.concat([decipher.update(data), decipher.final()])
    } catch {
      throw new Error('noise: decryption failed')
    }
    this.n += 1n
    return out
  }
}

class SymmetricState {
  constructor(protocolName = NOISE_PROTOCOL_NAME) {
    const nameBuf = Buffer.from(protocolName, 'ascii')
    let initState
    if (nameBuf.length <= 32) {
      initState = Buffer.alloc(32)
      nameBuf.copy(initState)
    } else {
      initState = createHash('sha256').update(nameBuf).digest()
    }
    this.h = Buffer.from(initState)
    this.ck = Buffer.from(initState)
    this.cs = new NoiseCipherState()
  }

  mixHash(data) {
    const hash = createHash('sha256')
    hash.update(this.h)
    if (data?.length) hash.update(data)
    this.h = hash.digest()
  }

  mixKey(ikm) {
    const [ck, k] = hkdf2(this.ck, ikm)
    this.ck = ck
    this.cs.init(k)
  }

  encryptAndHash(plaintext) {
    const c = this.cs.encrypt(this.h, plaintext)
    this.mixHash(c)
    return c
  }

  decryptAndHash(ciphertext) {
    const p = this.cs.decrypt(this.h, ciphertext)
    this.mixHash(ciphertext)
    return p
  }
}

/**
 * Noise_XX_25519_AESGCM_SHA256 握手状态机（发起方或响应方，支持固定密钥回放官方测试向量）。
 */
export class NoiseXXHandshake {
  constructor({ initiator = true, prologue = Buffer.alloc(0), staticKey = null, ephemeralKey = null } = {}) {
    this.initiator = Boolean(initiator)
    this.ss = new SymmetricState(NOISE_PROTOCOL_NAME)
    this.ss.mixHash(prologue)
    this.s = staticKey ? generateOrLoadX25519KeyPair(staticKey) : null
    this.e = ephemeralKey ? generateOrLoadX25519KeyPair(ephemeralKey) : null
    this.rs = null
    this.re = null
    this.msgIndex = 0
  }

  get done() {
    return this.msgIndex >= XX_PATTERNS.length
  }

  _myTurn() {
    return (this.msgIndex % 2 === 0) === this.initiator
  }

  _mixDH(tok) {
    let privPair
    let remoteRaw
    if (tok === 'ee') {
      privPair = this.e
      remoteRaw = this.re
    } else if (tok === 'es') {
      privPair = this.initiator ? this.e : this.s
      remoteRaw = this.initiator ? this.rs : this.re
    } else if (tok === 'se') {
      privPair = this.initiator ? this.s : this.e
      remoteRaw = this.initiator ? this.re : this.rs
    } else {
      throw new Error(`noise: unsupported token ${tok}`)
    }
    if (!privPair?.privateKey || !remoteRaw) {
      throw new Error(`noise: missing key for ${tok}`)
    }
    const shared = diffieHellman({
      privateKey: privPair.privateKey,
      publicKey: x25519PublicKeyFromRaw(remoteRaw),
    })
    this.ss.mixKey(shared)
  }

  writeMessage(payload = Buffer.alloc(0)) {
    if (this.done || !this._myTurn()) {
      throw new Error('noise: not our turn to write')
    }
    const chunks = []
    for (const tok of XX_PATTERNS[this.msgIndex]) {
      if (tok === 'e') {
        if (!this.e) this.e = generateOrLoadX25519KeyPair(null)
        chunks.push(this.e.publicRaw)
        this.ss.mixHash(this.e.publicRaw)
      } else if (tok === 's') {
        if (!this.s) this.s = generateOrLoadX25519KeyPair(null)
        chunks.push(this.ss.encryptAndHash(this.s.publicRaw))
      } else {
        this._mixDH(tok)
      }
    }
    chunks.push(this.ss.encryptAndHash(payload))
    this.msgIndex += 1
    return Buffer.concat(chunks)
  }

  readMessage(msg) {
    if (this.done || this._myTurn()) {
      throw new Error('noise: not our turn to read')
    }
    let buf = Buffer.from(msg)
    for (const tok of XX_PATTERNS[this.msgIndex]) {
      if (tok === 'e') {
        if (buf.length < 32) throw new Error('noise: message too short')
        this.re = Buffer.from(buf.subarray(0, 32))
        buf = buf.subarray(32)
        this.ss.mixHash(this.re)
      } else if (tok === 's') {
        const n = this.ss.cs.hasKey() ? 48 : 32
        if (buf.length < n) throw new Error('noise: message too short')
        this.rs = this.ss.decryptAndHash(buf.subarray(0, n))
        buf = buf.subarray(n)
      } else {
        this._mixDH(tok)
      }
    }
    const payload = this.ss.decryptAndHash(buf)
    this.msgIndex += 1
    return payload
  }

  split() {
    const [k1, k2] = hkdf2(this.ss.ck, Buffer.alloc(0))
    const c1 = new NoiseCipherState()
    const c2 = new NoiseCipherState()
    c1.init(k1)
    c2.init(k2)
    return this.initiator ? { tx: c1, rx: c2 } : { tx: c2, rx: c1 }
  }
}

// ---- 最小化 Protobuf 编解码（支持 64 位无符号/有符号 varint）

function encodeUvarint64(val) {
  let n = BigInt.asUintN(64, BigInt(val))
  const out = []
  while (n >= 0x80n) {
    out.push(Number(n & 0x7fn) | 0x80)
    n >>= 7n
  }
  out.push(Number(n))
  return Buffer.from(out)
}

function decodeUvarint64(buf, offset) {
  let result = 0n
  let shift = 0n
  let pos = offset
  while (pos < buf.length) {
    const b = buf[pos++]
    result |= BigInt(b & 0x7f) << shift
    if ((b & 0x80) === 0) return [result, pos]
    shift += 7n
    if (shift >= 70n) throw new Error('protobuf: varint overflow')
  }
  throw new Error('protobuf: truncated varint')
}

export function parseProtobuf(data) {
  const buf = Buffer.isBuffer(data) ? data : Buffer.from(data)
  const fields = []
  let pos = 0
  while (pos < buf.length) {
    const [tag, nextPos] = decodeUvarint64(buf, pos)
    pos = nextPos
    const num = Number(tag >> 3n)
    const wire = Number(tag & 7n)
    if (wire === 0) {
      const [val, next] = decodeUvarint64(buf, pos)
      pos = next
      fields.push({ num, wire, v: val, b: null })
    } else if (wire === 1) {
      if (pos + 8 > buf.length) throw new Error('protobuf: truncated fixed64')
      fields.push({ num, wire, v: 0n, b: buf.subarray(pos, pos + 8) })
      pos += 8
    } else if (wire === 2) {
      const [lenBig, next] = decodeUvarint64(buf, pos)
      const len = Number(lenBig)
      pos = next
      if (len < 0 || pos + len > buf.length) throw new Error('protobuf: truncated bytes')
      fields.push({ num, wire, v: 0n, b: buf.subarray(pos, pos + len) })
      pos += len
    } else if (wire === 5) {
      if (pos + 4 > buf.length) throw new Error('protobuf: truncated fixed32')
      fields.push({ num, wire, v: 0n, b: buf.subarray(pos, pos + 4) })
      pos += 4
    } else {
      throw new Error(`protobuf: unsupported wire type ${wire}`)
    }
  }
  return fields
}

class PbBuilder {
  constructor() {
    this.parts = []
  }

  uint(field, val) {
    this.parts.push(encodeUvarint64(BigInt(field << 3)), encodeUvarint64(val))
    return this
  }

  bool(field, flag) {
    return this.uint(field, flag ? 1n : 0n)
  }

  bytes(field, buf) {
    const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf || '')
    this.parts.push(encodeUvarint64(BigInt((field << 3) | 2)), encodeUvarint64(b.length), b)
    return this
  }

  str(field, text) {
    return this.bytes(field, Buffer.from(String(text ?? ''), 'utf8'))
  }

  build() {
    return Buffer.concat(this.parts)
  }
}

export function encodeClientNoncePayload(nonce32) {
  return new PbBuilder().bytes(1, nonce32).build()
}

/**
 * 检测服务端 Message 2 payload 是否为机密 VM（CVM）challenge。
 * 规范来源：`hatch.noise.NoiseHandshakeMessage2` (field 2 varint 1|2 且 field 3 为 32 字节 nonce)。
 * @param {Buffer} payload - 解密后的 message 2 payload。
 * @returns {boolean} 是否是 CVM challenge。
 */
export function looksLikeRVChallenge(payload) {
  if (!payload?.length) return false
  let fields
  try {
    fields = parseProtobuf(payload)
  } catch {
    return false
  }
  let hasState = false
  let hasNonce = false
  for (const f of fields) {
    if (f.num === 2 && f.wire === 0 && (f.v === 1n || f.v === 2n)) hasState = true
    if (f.num === 3 && f.wire === 2 && f.b?.length === 32) hasNonce = true
  }
  return hasState && hasNonce
}

function decodeHeader(buf) {
  let key = ''
  let value = ''
  for (const f of parseProtobuf(buf)) {
    if (f.num === 1 && f.b) key = f.b.toString('utf8')
    else if (f.num === 2 && f.b) value = f.b.toString('utf8')
  }
  return { key, value }
}

export function encodeAppRequest({ verb = 'GET', path = '/', headers = [], body = Buffer.alloc(0), endBody = true } = {}) {
  const b = new PbBuilder().str(1, verb).str(2, path)
  for (const h of headers) {
    b.bytes(3, new PbBuilder().str(1, h.key).str(2, h.value).build())
  }
  const bodyBuf = Buffer.isBuffer(body) ? body : Buffer.from(body || '')
  if (bodyBuf.length > 0) b.bytes(4, bodyBuf)
  return b.bool(5, endBody).build()
}

export function decodeAppRequest(buf) {
  const req = { verb: '', path: '', headers: [], body: Buffer.alloc(0), endBody: false }
  for (const f of parseProtobuf(buf)) {
    if (f.num === 1 && f.b) req.verb = f.b.toString('utf8')
    else if (f.num === 2 && f.b) req.path = f.b.toString('utf8')
    else if (f.num === 3 && f.b) req.headers.push(decodeHeader(f.b))
    else if (f.num === 4 && f.b) req.body = Buffer.from(f.b)
    else if (f.num === 5) req.endBody = f.v !== 0n
  }
  return req
}

export function encodeAppResponse({ status = 200, headers = [], body = Buffer.alloc(0), endBody = true } = {}) {
  const b = new PbBuilder().uint(1, Number(status))
  for (const h of headers) {
    b.bytes(2, new PbBuilder().str(1, h.key).str(2, h.value).build())
  }
  const bodyBuf = Buffer.isBuffer(body) ? body : Buffer.from(body || '')
  if (bodyBuf.length > 0) b.bytes(3, bodyBuf)
  return b.bool(4, endBody).build()
}

export function decodeAppResponse(buf) {
  const res = { status: 0, headers: [], body: Buffer.alloc(0), endBody: false }
  for (const f of parseProtobuf(buf)) {
    if (f.num === 1) res.status = Number(BigInt.asIntN(32, f.v))
    else if (f.num === 2 && f.b) res.headers.push(decodeHeader(f.b))
    else if (f.num === 3 && f.b) res.body = Buffer.from(f.b)
    else if (f.num === 4) res.endBody = f.v !== 0n
  }
  return res
}

export function encodeServiceFrame({ streamId, request = null, response = null, isChunk = false, chunk = Buffer.alloc(0), chunkEnd = false, reset = null }) {
  const b = new PbBuilder().uint(1, BigInt(streamId))
  if (request) {
    b.bytes(2, encodeAppRequest(request))
  } else if (response) {
    b.bytes(3, encodeAppResponse(response))
  } else if (isChunk) {
    b.bytes(4, new PbBuilder().bytes(1, chunk).bool(2, chunkEnd).build())
  } else if (reset) {
    b.bytes(5, new PbBuilder().uint(1, Number(reset.code ?? 0)).str(2, reset.reason ?? '').build())
  }
  return b.build()
}

export function decodeServiceFrame(buf) {
  const frame = { streamId: 0n, request: null, response: null, isChunk: false, chunk: Buffer.alloc(0), chunkEnd: false, reset: null }
  for (const f of parseProtobuf(buf)) {
    if (f.num === 1) {
      frame.streamId = BigInt.asIntN(64, f.v)
    } else if (f.num === 2 && f.b) {
      frame.request = decodeAppRequest(f.b)
    } else if (f.num === 3 && f.b) {
      frame.response = decodeAppResponse(f.b)
    } else if (f.num === 4 && f.b) {
      frame.isChunk = true
      for (const g of parseProtobuf(f.b)) {
        if (g.num === 1 && g.b) frame.chunk = Buffer.from(g.b)
        else if (g.num === 2) frame.chunkEnd = g.v !== 0n
      }
    } else if (f.num === 5 && f.b) {
      frame.reset = { code: 0, reason: '' }
      for (const g of parseProtobuf(f.b)) {
        if (g.num === 1) frame.reset.code = Number(g.v)
        else if (g.num === 2 && g.b) frame.reset.reason = g.b.toString('utf8')
      }
    }
  }
  return frame
}

export function encodeServiceRequest(service, frame) {
  return new PbBuilder()
    .uint(1, Number(service))
    .bytes(2, encodeServiceFrame(frame))
    .build()
}

export function decodeServiceRequest(buf) {
  let service = 0
  let payload = Buffer.alloc(0)
  for (const f of parseProtobuf(buf)) {
    if (f.num === 1) service = Number(f.v)
    else if (f.num === 2 && f.b) payload = f.b
  }
  return { service, frame: decodeServiceFrame(payload) }
}

export function encodeServiceResponse(frame) {
  return new PbBuilder().bytes(1, encodeServiceFrame(frame)).build()
}

export function decodeServiceResponse(buf) {
  for (const f of parseProtobuf(buf)) {
    if (f.num === 1 && f.b) return decodeServiceFrame(f.b)
  }
  throw new Error('ServiceResponse missing payload')
}

export function splitNoiseChunks(data, chunkSize = DEFAULT_SEND_CHUNK_SIZE) {
  const buf = Buffer.isBuffer(data) ? data : Buffer.from(data || '')
  const total = Math.max(1, Math.ceil(buf.length / chunkSize))
  if (total > MAX_CHUNKS) {
    throw new Error(`Noise 消息分片数量超过上限 (${total} > ${MAX_CHUNKS})`)
  }
  const chunkId = BigInt.asUintN(64, randomBytes(8).readBigInt64LE(0))
  if (buf.length === 0) {
    return [new PbBuilder().uint(1, chunkId).uint(2, 0).uint(3, 1).bytes(4, Buffer.alloc(0)).build()]
  }
  const out = []
  for (let i = 0; i < total; i++) {
    const part = buf.subarray(i * chunkSize, (i + 1) * chunkSize)
    out.push(new PbBuilder().uint(1, chunkId).uint(2, i).uint(3, total).bytes(4, part).build())
  }
  return out
}

/**
 * NoiseTransportFrame 分片重组器。
 */
export class NoiseReassembler {
  constructor() {
    this.pending = new Map()
    this.buffered = 0
  }

  feed(raw) {
    let chunkId = 0n
    let idx = 0
    let total = 1
    let payload = Buffer.alloc(0)

    for (const f of parseProtobuf(raw)) {
      if (f.num === 1) chunkId = BigInt.asIntN(64, f.v)
      else if (f.num === 2) idx = Number(f.v)
      else if (f.num === 3) total = Number(f.v)
      else if (f.num === 4 && f.b) payload = f.b
    }

    if (total < 1 || total > MAX_CHUNKS || idx < 0 || idx >= total || payload.length > MAX_CHUNK_PAYLOAD) {
      throw new Error('invalid noise transport chunk')
    }
    if (total === 1) return Buffer.from(payload)

    const key = chunkId.toString()
    let entry = this.pending.get(key)
    if (!entry) {
      if (this.pending.size >= 32) {
        const oldestKey = this.pending.keys().next().value
        const oldest = this.pending.get(oldestKey)
        if (oldest) this.buffered -= oldest.size
        this.pending.delete(oldestKey)
      }
      entry = { total, parts: new Map(), size: 0 }
      this.pending.set(key, entry)
    }

    if (entry.total !== total || entry.parts.has(idx)) {
      this.buffered -= entry.size
      this.pending.delete(key)
      throw new Error('inconsistent noise chunks')
    }
    if (payload.length > MAX_ASSEMBLY_BYTES - entry.size || payload.length > MAX_ASSEMBLY_BYTES - this.buffered) {
      this.buffered -= entry.size
      this.pending.delete(key)
      throw new Error('noise assembly buffer exceeded limit')
    }

    const copy = Buffer.from(payload)
    entry.parts.set(idx, copy)
    entry.size += copy.length
    this.buffered += copy.length

    if (entry.parts.size < total) return null

    this.buffered -= entry.size
    this.pending.delete(key)
    const ordered = []
    for (let i = 0; i < total; i++) ordered.push(entry.parts.get(i))
    return Buffer.concat(ordered, entry.size)
  }
}
