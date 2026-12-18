import { describe, expect, it } from 'vitest'
import { createSecretStore, type SafeStorageBackend } from '@main/services/secretStore'
import { AppErrorException } from '@main/services/errors'

function fakeBackend(options: { available?: boolean; failDecrypt?: boolean } = {}): SafeStorageBackend {
  const available = options.available ?? true
  return {
    isEncryptionAvailable: () => available,
    encryptString: (plain: string) => Buffer.from(`cipher:${plain}`, 'utf8'),
    decryptString: (encrypted: Buffer) => {
      if (options.failDecrypt) throw new Error('keychain locked')
      const text = encrypted.toString('utf8')
      if (!text.startsWith('cipher:')) throw new Error('bad cipher')
      return text.slice('cipher:'.length)
    }
  }
}

function expectAppError(fn: () => unknown, code: string): void {
  let caught: unknown
  try {
    fn()
  } catch (error) {
    caught = error
  }
  expect(caught).toBeInstanceOf(AppErrorException)
  expect((caught as AppErrorException).code).toBe(code)
}

describe('密钥存储', () => {
  it('safeStorage 可用时使用 enc: 前缀加密，密文不含明文', () => {
    const store = createSecretStore(fakeBackend())
    expect(store.isEncrypted()).toBe(true)
    const stored = store.encrypt('sk-secret-123')
    expect(stored.startsWith('enc:')).toBe(true)
    expect(stored).not.toContain('sk-secret-123')
    expect(store.decrypt(stored)).toBe('sk-secret-123')
  })

  it('safeStorage 不可用时回退到 plain: 编码并可还原', () => {
    const store = createSecretStore(null)
    expect(store.isEncrypted()).toBe(false)
    const stored = store.encrypt('sk-demo')
    expect(stored.startsWith('plain:')).toBe(true)
    expect(store.decrypt(stored)).toBe('sk-demo')
  })

  it('加密可用性为 false 时回退到 plain:', () => {
    const store = createSecretStore(fakeBackend({ available: false }))
    expect(store.isEncrypted()).toBe(false)
    expect(store.encrypt('sk-demo').startsWith('plain:')).toBe(true)
  })

  it('空密钥拒绝加密', () => {
    const store = createSecretStore(null)
    expectAppError(() => store.encrypt(''), 'VALIDATION')
  })

  it('enc: 密文在无后端或解密失败时报 CONFIG 错误', () => {
    const stored = createSecretStore(fakeBackend()).encrypt('sk-123')
    expectAppError(() => createSecretStore(null).decrypt(stored), 'CONFIG')
    expectAppError(() => createSecretStore(fakeBackend({ failDecrypt: true })).decrypt(stored), 'CONFIG')
  })

  it('缺少密钥报 MISSING_API_KEY，未知格式报 CONFIG', () => {
    const store = createSecretStore(null)
    expectAppError(() => store.decrypt(undefined), 'MISSING_API_KEY')
    expectAppError(() => store.decrypt('weird:abc'), 'CONFIG')
  })
})
