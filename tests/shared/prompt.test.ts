import { describe, expect, it } from 'vitest'
import {
  BUILT_IN_PROMPT_ID,
  BUILT_IN_PROMPT_TITLE,
  buildChatMessages,
  buildUserPrompt,
  SYSTEM_PROMPT
} from '@shared/prompt'

describe('智能解读提示词', () => {
  it('System Prompt 覆盖七项内容规范', () => {
    expect(SYSTEM_PROMPT).toContain('全局整合')
    expect(SYSTEM_PROMPT).toContain('日常口语化')
    expect(SYSTEM_PROMPT).toContain('新旧行为对照表')
    expect(SYSTEM_PROMPT).toContain('Mermaid')
    expect(SYSTEM_PROMPT).toContain('## 四、数据库变更清单')
    expect(SYSTEM_PROMPT).toContain('## 五、字段 / 接口 / 配置变更清单')
    expect(SYSTEM_PROMPT).toContain('## 六、用户故事与验收清单')
    expect(SYSTEM_PROMPT).toContain('## 七、风险与待确认决策点')
    expect(SYSTEM_PROMPT).toContain('新增')
    expect(SYSTEM_PROMPT).toContain('重命名')
    expect(SYSTEM_PROMPT).toContain('用户故事与验收清单')
    expect(SYSTEM_PROMPT).toContain('风险与待确认决策点')
    expect(SYSTEM_PROMPT).toContain('SHALL')
    expect(SYSTEM_PROMPT).toContain('MODIFIED')
    expect(SYSTEM_PROMPT).toContain('REMOVED')
  })

  it('System Prompt 要求 Mermaid 节点文本使用双引号且不编造', () => {
    expect(SYSTEM_PROMPT).toContain('双引号')
    expect(SYSTEM_PROMPT).toContain('不编造')
    expect(SYSTEM_PROMPT).toContain('3～5')
  })

  it('User Prompt 列出目录、文件清单并按顺序附带原文', () => {
    const prompt = buildUserPrompt('/tmp/my-spec', [
      { relativePath: 'design.md', content: '# Design\n架构设计' },
      { relativePath: 'specs/access-control/spec.md', content: '# Spec\nWHEN user THEN allow' }
    ])

    expect(prompt).toContain('/tmp/my-spec')
    expect(prompt).toContain('共 2 个 Markdown 文件')
    expect(prompt).toContain('1. design.md')
    expect(prompt).toContain('2. specs/access-control/spec.md')
    expect(prompt).toContain('===== FILE: design.md =====\n# Design\n架构设计')
    expect(prompt).toContain(
      '===== FILE: specs/access-control/spec.md =====\n# Spec\nWHEN user THEN allow'
    )
  })

  it('buildChatMessages 返回 system + user 两条消息', () => {
    const messages = buildChatMessages('/tmp/spec', [
      { relativePath: 'proposal.md', content: '# Proposal' }
    ])
    expect(messages).toHaveLength(2)
    expect(messages[0]).toEqual({ role: 'system', content: SYSTEM_PROMPT })
    expect(messages[1].role).toBe('user')
    expect(messages[1].content).toContain('proposal.md')
  })

  it('内置提示词元信息稳定且非空', () => {
    expect(BUILT_IN_PROMPT_ID).toBe('builtin')
    expect(BUILT_IN_PROMPT_TITLE).toBe('内置默认提示词')
  })

  it('buildChatMessages 支持替换 system 提示词', () => {
    const messages = buildChatMessages(
      '/tmp/spec',
      [{ relativePath: 'proposal.md', content: '# Proposal' }],
      '自定义系统提示词'
    )
    expect(messages[0]).toEqual({ role: 'system', content: '自定义系统提示词' })
    expect(messages[1].role).toBe('user')
  })
})
