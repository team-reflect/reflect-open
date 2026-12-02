import { describe, expect, it } from 'vitest'
import {
  appendSystemSection,
  buildJsonResponseSystemPrompt,
  bytesToBase64,
  serializeCliPrompt,
  stripJsonCodeFence,
} from './prompt.ts'
import { TOOL_CALL_CLOSE_TAG, TOOL_CALL_OPEN_TAG } from './tool-parser.ts'

describe('serializeCliPrompt', () => {
  it('passes a single simple user turn verbatim without a User: wrapper', () => {
    const serialized = serializeCliPrompt([
      { role: 'system', content: 'Be concise.' },
      { role: 'user', content: [{ type: 'text', text: 'Summarize this paragraph.' }] },
    ])

    expect(serialized).toEqual({
      systemPrompt: 'Be concise.',
      prompt: 'Summarize this paragraph.',
      attachments: [],
    })
  })

  it('extracts Uint8Array and base64 file parts into LocalCliAttachment entries', () => {
    const bytes = new Uint8Array([72, 101, 108, 108, 111]) // "Hello"
    const serialized = serializeCliPrompt([
      {
        role: 'user',
        content: [
          { type: 'text', text: 'Describe these files.' },
          { type: 'file', data: bytes, mediaType: 'image/png', filename: 'shot.png' },
          {
            type: 'file',
            data: 'data:application/pdf;base64,JVBERi0x',
            mediaType: 'application/pdf',
            filename: 'doc.pdf',
          },
        ],
      },
    ])

    expect(serialized.prompt).toBe(
      'Describe these files.\n\n[Attached file #1: shot.png]\n\n[Attached file #2: doc.pdf]',
    )
    expect(serialized.attachments).toEqual([
      { mediaType: 'image/png', dataBase64: bytesToBase64(bytes), filename: 'shot.png' },
      { mediaType: 'application/pdf', dataBase64: 'JVBERi0x', filename: 'doc.pdf' },
    ])
    expect(serialized.attachments[0]!.dataBase64).toBe('SGVsbG8=')
  })

  it('emits an indexed attachment marker for single-turn photo-only messages', () => {
    const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47])
    const noText = serializeCliPrompt([
      {
        role: 'user',
        content: [{ type: 'file', data: bytes, mediaType: 'image/png', filename: 'photo.png' }],
      },
    ])
    expect(noText.prompt).toBe('[Attached file #1: photo.png]')
    expect(noText.attachments).toHaveLength(1)

    const blankText = serializeCliPrompt([
      {
        role: 'user',
        content: [
          { type: 'text', text: '   ' },
          { type: 'file', data: bytes, mediaType: 'image/png', filename: 'photo.png' },
        ],
      },
    ])
    expect(blankText.prompt).toBe('[Attached file #1: photo.png]')
    expect(blankText.attachments).toHaveLength(1)
  })

  it('aligns 1-based attachment indices across multi-turn user, assistant, and tool messages', () => {
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47])
    const jpgBytes = new Uint8Array([0xff, 0xd8, 0xff])
    const svgBytes = new Uint8Array([0x3c, 0x73, 0x76, 0x67])
    const pdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46])

    const serialized = serializeCliPrompt([
      {
        role: 'user',
        content: [
          { type: 'text', text: 'Compare these two images.' },
          { type: 'file', data: pngBytes, mediaType: 'image/png', filename: 'report.png' },
          { type: 'file', data: jpgBytes, mediaType: 'image/jpeg' },
        ],
      },
      {
        role: 'assistant',
        content: [
          { type: 'text', text: 'Generated a chart.' },
          { type: 'file', data: svgBytes, mediaType: 'image/svg+xml', filename: 'chart.svg' },
        ],
      },
      {
        role: 'tool',
        content: [
          {
            type: 'tool-result',
            toolCallId: 'call-1',
            toolName: 'export_data',
            output: {
              type: 'content',
              value: [
                {
                  type: 'file-data',
                  data: 'data:text/csv;base64,YSxi',
                  mediaType: 'text/csv',
                  filename: 'export.csv',
                },
                {
                  type: 'image-data',
                  data: 'data:image/webp;base64,UklGRg==',
                  mediaType: 'image/webp',
                },
              ],
            },
          },
        ],
      },
      {
        role: 'user',
        content: [
          { type: 'file', data: pdfBytes, mediaType: 'application/pdf', filename: 'final.pdf' },
        ],
      },
    ])

    expect(serialized.attachments).toEqual([
      { mediaType: 'image/png', dataBase64: bytesToBase64(pngBytes), filename: 'report.png' },
      { mediaType: 'image/jpeg', dataBase64: bytesToBase64(jpgBytes) },
      { mediaType: 'image/svg+xml', dataBase64: bytesToBase64(svgBytes), filename: 'chart.svg' },
      { mediaType: 'text/csv', dataBase64: 'YSxi', filename: 'export.csv' },
      { mediaType: 'image/webp', dataBase64: 'UklGRg==' },
      { mediaType: 'application/pdf', dataBase64: bytesToBase64(pdfBytes), filename: 'final.pdf' },
    ])

    expect(serialized.prompt).toBe(
      [
        'User:\nCompare these two images.\n\n[Attached file #1: report.png]\n\n[Attached file #2 (image/jpeg)]',
        'Assistant:\nGenerated a chart.\n[Attached file #3: chart.svg]',
        'Tool result (export_data, call call-1):\n[Attached file #4: export.csv]\n[Attached file #5 (image/webp)]',
        'User:\n[Attached file #6: final.pdf]',
      ].join('\n\n'),
    )
  })

  it('formats multi-turn conversation and tool-call / tool-result history cleanly', () => {
    const serialized = serializeCliPrompt([
      { role: 'system', content: 'You are a note assistant.' },
      { role: 'user', content: [{ type: 'text', text: 'Find my note about tea.' }] },
      {
        role: 'assistant',
        content: [
          { type: 'text', text: 'Searching your notes.' },
          {
            type: 'tool-call',
            toolCallId: 'call-1',
            toolName: 'search_notes',
            input: { query: 'tea' },
          },
        ],
      },
      {
        role: 'tool',
        content: [
          {
            type: 'tool-result',
            toolCallId: 'call-1',
            toolName: 'search_notes',
            output: { type: 'json', value: { hits: ['notes/tea.md'] } },
          },
        ],
      },
    ])

    expect(serialized.systemPrompt).toBe('You are a note assistant.')
    expect(serialized.prompt).toContain('User:\nFind my note about tea.')
    expect(serialized.prompt).toContain(
      `Assistant:\nSearching your notes.\n${TOOL_CALL_OPEN_TAG}{"name":"search_notes","arguments":{"query":"tea"}}${TOOL_CALL_CLOSE_TAG}`,
    )
    expect(serialized.prompt).toContain(
      'Tool result (search_notes, call call-1):\n{"hits":["notes/tea.md"]}',
    )
  })
})

describe('appendSystemSection', () => {
  it('joins non-empty sections with a blank line and ignores null or empty values', () => {
    expect(appendSystemSection(null, null)).toBeNull()
    expect(appendSystemSection(null, '')).toBeNull()
    expect(appendSystemSection(null, 'Section A')).toBe('Section A')
    expect(appendSystemSection('Base', null)).toBe('Base')
    expect(appendSystemSection('Base', 'Section A')).toBe('Base\n\nSection A')
  })
})

describe('buildJsonResponseSystemPrompt', () => {
  it('includes raw JSON rules along with optional name, description, and schema', () => {
    const instruction = buildJsonResponseSystemPrompt({
      type: 'json',
      name: 'Rating',
      description: 'Score for a memo',
      schema: { type: 'object', properties: { score: { type: 'number' } } },
    })

    expect(instruction).toContain('Respond ONLY with raw valid JSON')
    expect(instruction).toContain('Output name: Rating')
    expect(instruction).toContain('Output description: Score for a memo')
    expect(instruction).toContain(
      'JSON Schema:\n{"type":"object","properties":{"score":{"type":"number"}}}',
    )
  })
})

describe('stripJsonCodeFence', () => {
  it('strips ```json and bare ``` fences while leaving raw JSON intact', () => {
    expect(stripJsonCodeFence('{"title":"Hello"}')).toBe('{"title":"Hello"}')
    expect(stripJsonCodeFence('```json\n{"title":"Hello"}\n```')).toBe('{"title":"Hello"}')
    expect(stripJsonCodeFence('  ```\n[1, 2, 3]\n```  ')).toBe('[1, 2, 3]')
    expect(stripJsonCodeFence('Here is the JSON:\n```json\n{"ok":true}\n```')).toBe('{"ok":true}')
  })

  it('preserves triple backticks inside JSON string fields and handles CRLF fences', () => {
    const fencedWithBackticks = '```json\n{"code":"```ts\\nconst count = 1\\n```","ok":true}\n```'
    expect(stripJsonCodeFence(fencedWithBackticks)).toBe(
      '{"code":"```ts\\nconst count = 1\\n```","ok":true}',
    )

    const crlfFenced = '```json\r\n{"code":"```md\\nhello\\n```"}\r\n```  '
    expect(stripJsonCodeFence(crlfFenced)).toBe('{"code":"```md\\nhello\\n```"}')

    const rawUnfenced = '{"code":"```ts\\nconst count = 1\\n```"}'
    expect(stripJsonCodeFence(rawUnfenced)).toBe(rawUnfenced)
  })

  it('ends the JSON body at its own closing fence when followed by another code block', () => {
    const withTrailingBlock = [
      '```json',
      '{"title":"Hello","ok":true}',
      '```',
      '',
      '```text',
      'Trailing commentary block',
      '```',
    ].join('\n')
    expect(stripJsonCodeFence(withTrailingBlock)).toBe('{"title":"Hello","ok":true}')

    const crlfWithTrailingBlock = [
      'Here is the output:',
      '```json',
      '{"code":"```ts\\nconst count = 1\\n```","ok":true}',
      '```',
      '',
      '```text',
      'Extra notes',
      '```',
    ].join('\r\n')
    expect(stripJsonCodeFence(crlfWithTrailingBlock)).toBe(
      '{"code":"```ts\\nconst count = 1\\n```","ok":true}',
    )
  })
})
