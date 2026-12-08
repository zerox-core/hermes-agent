import { describe, expect, it } from 'vitest'

import { extractMessageText, mapNativeSourceToChannel, parseModelOptionsResponse } from './hermes-harness'

describe('hermes-harness helpers', () => {
  it('extracts plain string and structured multipart message text', () => {
    expect(extractMessageText('hello hermes')).toBe('hello hermes')
    expect(
      extractMessageText([
        { type: 'text', text: 'first line' },
        { type: 'image_url' },
        { type: 'text', text: 'second line' }
      ])
    ).toBe('first line\nsecond line')
    expect(extractMessageText(null)).toBe('')
  })

  it('maps native gateway sources to multi-device channel tags', () => {
    expect(mapNativeSourceToChannel('feishu')).toBe('飞书')
    expect(mapNativeSourceToChannel('android')).toBe('Android')
    expect(mapNativeSourceToChannel('web')).toBe('网页')
    expect(mapNativeSourceToChannel('cli')).toBe('本地')
    expect(mapNativeSourceToChannel('gui')).toBe('桌面')
  })

  it('parses /api/model/options providers list prioritizing current provider', () => {
    const rows = parseModelOptionsResponse({
      providers: [
        { slug: 'other', is_current: false, models: ['m-other'] },
        { slug: 'zx-gpt', is_current: true, models: ['gpt-6-luna', 'gpt-6'] }
      ]
    })
    expect(rows.map(r => `${r.provider}/${r.model}`)).toEqual([
      'zx-gpt/gpt-6-luna',
      'zx-gpt/gpt-6',
      'other/m-other'
    ])
  })
})
