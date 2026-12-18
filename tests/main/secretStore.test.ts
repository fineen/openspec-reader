import { describe, expect, it } from 'vitest'
import { createSecretStore, type SafeStorageBackend } from '@main/services/secretStore'
import { AppErrorException } from '@main/services/errors'

function fakeBackend(
  options: { available?: boolean; failDecrypt?: boolean; failEncrypt?: boolean } = {}
): SafeStorageBackend {
  const available = options.available ?? true
  return {
    isEncryptionAvailable: async () => available,
    encryptString: async (plain: string) => {
      if (options.failEncrypt) throw new Error('keychain locked')
      return Buffer.from(`cipher:${plain}`, 'utf8')
    },
    decryptString: async (encrypted: Buffer) => {
      if (options.failDecrypt) throw new Error('keychain locked')
      const text = encrypted.toString('utf8')
      if (!text.startsWith('cipher:')) throw new Error('bad cipher')
      return text.slice('cipher:'.length)
    }
  }
}

async function expectAppError(fn: () => Promise<unknown>, code: string): Promise<void> {
  let caught: unknown
  try {
    await fn()
  } catch (error) {
    caught = error
  }
  expect(caught).toBeInstanceOf(AppErrorException)
  expect((caught as AppErrorException).code).toBe(code)
}

describe('密钥存储', () => {
  it('safeStorage 可用时使用 enc: 前缀加密，密文不含明文', async () => {
    const store = createSecretStore(fakeBackend())
    const stored = await store.encrypt('sk-secret-123')
    expect(stored.startsWith('enc:')).toBe(true)
    expect(stored).not.toContain('sk-secret-123')
    expect(await store.decrypt(stored)).toBe('sk-secret-123')
  })

  it('safeStorage 不可用时回退到 plain: 编码并可还原', async () => {
    const store = createSecretStore(null)
    const stored = await store.encrypt('sk-demo')
    expect(stored.startsWith('plain:')).toBe(true)
    expect(await store.decrypt(stored)).toBe('sk-demo')
  })

  it('加密可用性为 false 时回退到 plain:', async () => {
    const store = createSecretStore(fakeBackend({ available: false }))
    const stored = await store.encrypt('sk-demo')
    expect(stored.startsWith('plain:')).toBe(true)
    expect(await store.decrypt(stored)).toBe('sk-demo')
  })

  it('加密实际抛错时降级到 plain: 并可还原', async () => {
    const store = createSecretStore(fakeBackend({ failEncrypt: true }))
    const stored = await store.encrypt('sk-demo')
    expect(stored.startsWith('plain:')).toBe(true)
    expect(await store.decrypt(stored)).toBe('sk-demo')
  })

  it('空密钥拒绝加密', async () => {
    const store = createSecretStore(null)
    await expectAppError(() => store.encrypt(''), 'VALIDATION')
  })

  it('enc: 密文在无后端或解密失败时报 CONFIG 错误', async () => {
    const stored = await createSecretStore(fakeBackend()).encrypt('sk-123')
    await expectAppError(() => createSecretStore(null).decrypt(stored), 'CONFIG')
    await expectAppError(
      () => createSecretStore(fakeBackend({ failDecrypt: true })).decrypt(stored),
      'CONFIG'
    )
  })

  it('缺少密钥报 MISSING_API_KEY，未知格式报 CONFIG', async () => {
    const store = createSecretStore(null)
    await expectAppError(() => store.decrypt(undefined), 'MISSING_API_KEY')
    await expectAppError(() => store.decrypt('weird:abc'), 'CONFIG')
  })
})
