import { DatabaseSync } from 'node:sqlite'
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { seed } from './seed.mjs'

// Keep credentials in a separate table. The UI never receives ciphertext, key material or API keys.
export class Store {
  constructor(dir) {
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    const keyPath = join(dir, 'local.key')
    if (!existsSync(keyPath)) {
      if (existsSync(join(dir, 'rooms.sqlite'))) throw Error('缺少 local.key。请从原数据目录恢复密钥。')
      writeFileSync(keyPath, randomBytes(32), { mode: 0o600, flag: 'wx' })
    }
    this.key = readFileSync(keyPath)
    if (this.key.length !== 32) throw Error('无效的本地密钥')
    const db = (this.db = new DatabaseSync(join(dir, 'rooms.sqlite')))
    db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=3000;
      CREATE TABLE IF NOT EXISTS credentials(id TEXT PRIMARY KEY,box BLOB NOT NULL);
      CREATE TABLE IF NOT EXISTS state(id TEXT PRIMARY KEY,body TEXT NOT NULL)`)
    const rows = db.prepare('SELECT * FROM state ORDER BY rowid').all()
    if (rows.length === 0) {
      this.state = seed()
      this.save()
    } else {
      this.state = {
        agents: JSON.parse(rows.find((r) => r.id === 'agents').body),
        rooms: rows.filter((r) => r.id !== 'agents').map((r) => JSON.parse(r.body)),
      }
    }
  }
  seal(id, secret) {
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', this.key, iv)
    cipher.setAAD(Buffer.from(id))
    const data = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()])
    return Buffer.concat([iv, cipher.getAuthTag(), data])
  }
  secret(id) {
    const b = this.db.prepare('SELECT box FROM credentials WHERE id=?').get(id)?.box
    if (!b) return ''
    const cipher = createDecipheriv('aes-256-gcm', this.key, b.slice(0, 12))
    cipher.setAuthTag(b.slice(12, 28))
    cipher.setAAD(Buffer.from(id))
    return Buffer.concat([cipher.update(b.slice(28)), cipher.final()]).toString('utf8')
  }
  save(room, credential) {
    const { db, state } = this
    db.exec('BEGIN IMMEDIATE')
    try {
      const set = db.prepare('INSERT OR REPLACE INTO state(id,body) VALUES (?,?)')
      set.run('agents', JSON.stringify(state.agents))
      for (const item of room ? [room] : state.rooms) set.run(item.id, JSON.stringify(item))
      if (credential) {
        const { id, value } = credential
        if (value)
          db.prepare('INSERT OR REPLACE INTO credentials(id,box) VALUES(?,?)').run(id, this.seal(id, value))
        else db.prepare('DELETE FROM credentials WHERE id=?').run(id)
      }
      db.exec('COMMIT')
    } catch (e) {
      db.exec('ROLLBACK')
      throw e
    }
  }
  close() {
    this.db.close()
  }
}
