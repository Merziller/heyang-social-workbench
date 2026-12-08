/**
 * 禾杨推流工坊 · AES-256-GCM 凭据加密保险箱 (Zero-Plaintext Credential Vault)
 * 所有 API Key / Webhook / 外部凭据密文落库，HTTP API 与 LLM Prompt 恒定 0 明文回显。
 * Copyright (c) 2026 绍兴市柯桥区禾杨智绘软件开发工作室（禾杨智绘） & Merziller（子墨）
 */

import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { nowIso } from './db.mjs'

const KEY_LENGTH = 32
const IV_LENGTH = 12

export function maskSecretValue(plain) {
  const str = String(plain || '')
  if (!str) return '***'
  if (str.length <= 6) return '***'
  if (str.length <= 12) return `${str.slice(0, 2)}***${str.slice(-2)}`
  return `${str.slice(0, 4)}***${str.slice(-4)} (len:${str.length})`
}

function loadOrCreateMasterKey(vaultKeyPath, overrideKeyHex = '') {
  const hexCandidate = String(overrideKeyHex || process.env.SOCIAL_VAULT_KEY || '').trim()
  if (hexCandidate) {
    const buf = Buffer.from(hexCandidate, 'hex')
    if (buf.length === KEY_LENGTH) return buf
    return crypto.createHash('sha256').update(hexCandidate).digest()
  }

  if (vaultKeyPath && fs.existsSync(vaultKeyPath)) {
    const raw = fs.readFileSync(vaultKeyPath, 'utf8').trim()
    const buf = Buffer.from(raw, 'hex')
    if (buf.length === KEY_LENGTH) return buf
  }

  const key = crypto.randomBytes(KEY_LENGTH)
  if (vaultKeyPath) {
    fs.mkdirSync(path.dirname(vaultKeyPath), { recursive: true })
    fs.writeFileSync(vaultKeyPath, `${key.toString('hex')}\n`, { encoding: 'utf8', mode: 0o600 })
  }
  return key
}

export class CredentialVault {
  constructor(db, { vaultKeyPath = '', masterKeyHex = '' } = {}) {
    this.db = db
    this.masterKey = loadOrCreateMasterKey(vaultKeyPath, masterKeyHex)
  }

  encrypt(plainText) {
    const iv = crypto.randomBytes(IV_LENGTH)
    const cipher = crypto.createCipheriv('aes-256-gcm', this.masterKey, iv)
    const encrypted = Buffer.concat([cipher.update(String(plainText), 'utf8'), cipher.final()])
    const tag = cipher.getAuthTag()
    return {
      ciphertext_b64: encrypted.toString('base64'),
      iv_b64: iv.toString('base64'),
      tag_b64: tag.toString('base64'),
    }
  }

  decrypt({ ciphertext_b64, iv_b64, tag_b64 }) {
    const iv = Buffer.from(iv_b64, 'base64')
    const tag = Buffer.from(tag_b64, 'base64')
    const ciphertext = Buffer.from(ciphertext_b64, 'base64')
    const decipher = crypto.createDecipheriv('aes-256-gcm', this.masterKey, iv)
    decipher.setAuthTag(tag)
    const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()])
    return plain.toString('utf8')
  }

  setItem({ key, value, label = '', provider = 'general' }) {
    const cleanKey = String(key || '').trim()
    const cleanVal = String(value || '')
    if (!cleanKey || !/^[A-Za-z0-9._-]{1,64}$/.test(cleanKey)) {
      throw new Error('INVALID_VAULT_KEY: key 须为 1-64 位字母/数字/点/下划线/短横线')
    }
    if (!cleanVal) {
      throw new Error('INVALID_VAULT_VALUE: 凭据值不能为空')
    }

    const enc = this.encrypt(cleanVal)
    const masked = maskSecretValue(cleanVal)
    const ts = nowIso()

    const stmt = this.db.prepare(`
      INSERT INTO vault_secrets (
        key_name, label, provider, ciphertext_b64, iv_b64, tag_b64, masked_preview, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(key_name) DO UPDATE SET
        label = excluded.label,
        provider = excluded.provider,
        ciphertext_b64 = excluded.ciphertext_b64,
        iv_b64 = excluded.iv_b64,
        tag_b64 = excluded.tag_b64,
        masked_preview = excluded.masked_preview,
        updated_at = excluded.updated_at
    `)
    stmt.run(
      cleanKey,
      String(label || cleanKey).slice(0, 120),
      String(provider || 'general').slice(0, 48),
      enc.ciphertext_b64,
      enc.iv_b64,
      enc.tag_b64,
      masked,
      ts,
      ts,
    )

    return {
      key: cleanKey,
      label: String(label || cleanKey).slice(0, 120),
      provider: String(provider || 'general').slice(0, 48),
      masked,
      encrypted: true,
      algorithm: 'aes-256-gcm',
      updated_at: ts,
    }
  }

  listItems() {
    const rows = this.db.prepare(`
      SELECT key_name, label, provider, masked_preview, created_at, updated_at
      FROM vault_secrets
      ORDER BY updated_at DESC
    `).all()

    return rows.map((row) => ({
      key: row.key_name,
      label: row.label,
      provider: row.provider,
      masked: row.masked_preview,
      encrypted: true,
      algorithm: 'aes-256-gcm',
      created_at: row.created_at,
      updated_at: row.updated_at,
    }))
  }

  deleteItem(key) {
    const cleanKey = String(key || '').trim()
    const info = this.db.prepare('DELETE FROM vault_secrets WHERE key_name = ?').run(cleanKey)
    return { deleted: info.changes > 0, key: cleanKey }
  }

  /**
   * 仅供服务端受控适配器内部调用；严禁经 HTTP API 返回或注入任何 LLM Prompt。
   */
  getSecretInternal(key) {
    const row = this.db.prepare(`
      SELECT ciphertext_b64, iv_b64, tag_b64 FROM vault_secrets WHERE key_name = ?
    `).get(String(key || '').trim())
    if (!row) return null
    return this.decrypt(row)
  }

  /**
   * 对任何外发给 LLM Prompt 或日志的文本执行保险箱值二次抹除，确保 0 泄漏。
   */
  redactText(text) {
    let out = String(text || '')
    const rows = this.db.prepare('SELECT ciphertext_b64, iv_b64, tag_b64 FROM vault_secrets').all()
    for (const row of rows) {
      try {
        const secret = this.decrypt(row)
        if (secret && secret.length >= 6 && out.includes(secret)) {
          out = out.split(secret).join('[REDACTED_VAULT_SECRET]')
        }
      } catch {
        // ignore corrupted row
      }
    }
    return out
  }
}
