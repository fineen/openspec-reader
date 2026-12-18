import { AppErrorException } from './errors'

export interface SafeStorageBackend {
  isEncryptionAvailable(): Promise<boolean>
  encryptString(plainText: string): Promise<Buffer>
  decryptString(encrypted: Buffer): Promise<string>
}

export interface SecretStore {
  encrypt(plain: string): Promise<string>
  decrypt(stored: string | undefined): Promise<string>
}

export function createSecretStore(backend: SafeStorageBackend | null): SecretStore {
  async function encryptionAvailable(): Promise<boolean> {
    if (!backend) return false
    try {
      return await backend.isEncryptionAvailable()
    } catch {
      return false
    }
  }

  return {
    async encrypt(plain: string): Promise<string> {
      if (!plain) {
        throw new AppErrorException('VALIDATION', 'API Key 不能为空')
      }
      if (await encryptionAvailable()) {
        try {
          const encrypted = await backend!.encryptString(plain)
          return `enc:${encrypted.toString('base64')}`
        } catch {
          // 系统密钥链可用性为真但实际加密失败（如密钥链被锁定或受限环境）时降级为本地编码
        }
      }
      return `plain:${Buffer.from(plain, 'utf8').toString('base64')}`
    },

    async decrypt(stored: string | undefined): Promise<string> {
      if (!stored) {
        throw new AppErrorException(
          'MISSING_API_KEY',
          '该模型配置尚未填写 API Key，请编辑配置补充。'
        )
      }
      if (stored.startsWith('enc:')) {
        if (!(await encryptionAvailable())) {
          throw new AppErrorException(
            'CONFIG',
            '当前环境无法访问系统密钥链，无法解密已保存的 API Key，请编辑该模型配置重新填写 API Key。'
          )
        }
        try {
          return await backend!.decryptString(Buffer.from(stored.slice(4), 'base64'))
        } catch {
          throw new AppErrorException(
            'CONFIG',
            '无法解密已保存的 API Key，请编辑该模型配置重新填写 API Key。'
          )
        }
      }
      if (stored.startsWith('plain:')) {
        return Buffer.from(stored.slice(6), 'base64').toString('utf8')
      }
      throw new AppErrorException(
        'CONFIG',
        'API Key 存储格式无法识别，请编辑该模型配置重新填写 API Key。'
      )
    }
  }
}
