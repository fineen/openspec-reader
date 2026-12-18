import { AppErrorException } from './errors'

export interface SafeStorageBackend {
  isEncryptionAvailable(): boolean
  encryptString(plainText: string): Buffer
  decryptString(encrypted: Buffer): string
}

export interface SecretStore {
  isEncrypted(): boolean
  encrypt(plain: string): string
  decrypt(stored: string | undefined): string
}

export function createSecretStore(backend: SafeStorageBackend | null): SecretStore {
  let available = false
  try {
    available = Boolean(backend && backend.isEncryptionAvailable())
  } catch {
    available = false
  }

  return {
    isEncrypted: () => available,

    encrypt(plain: string): string {
      if (!plain) {
        throw new AppErrorException('VALIDATION', 'API Key 不能为空')
      }
      if (available && backend) {
        try {
          const encrypted = backend.encryptString(plain)
          return `enc:${encrypted.toString('base64')}`
        } catch (error) {
          throw new AppErrorException(
            'CONFIG',
            `无法使用系统密钥链加密 API Key：${error instanceof Error ? error.message : String(error)}`
          )
        }
      }
      return `plain:${Buffer.from(plain, 'utf8').toString('base64')}`
    },

    decrypt(stored: string | undefined): string {
      if (!stored) {
        throw new AppErrorException(
          'MISSING_API_KEY',
          '该模型配置尚未填写 API Key，请编辑配置补充。'
        )
      }
      if (stored.startsWith('enc:')) {
        if (!available || !backend) {
          throw new AppErrorException(
            'CONFIG',
            '当前环境无法访问系统密钥链，无法解密已保存的 API Key，请编辑该模型配置重新填写 API Key。'
          )
        }
        try {
          return backend.decryptString(Buffer.from(stored.slice(4), 'base64'))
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
