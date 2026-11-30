import type { LanguageModelV3FunctionTool } from '@ai-sdk/provider'
import { describe, expect, it } from 'vitest'
import {
  createToolCallStreamParser,
  resolveToolPlan,
  TOOL_CALL_CLOSE_TAG,
  TOOL_CALL_OPEN_TAG,
  type ToolCallStreamItem,
} from './tool-parser.ts'

function coalesceTextItems(items: readonly ToolCallStreamItem[]): ToolCallStreamItem[] {
  return items.reduce<ToolCallStreamItem[]>((accumulator, item) => {
    const previous = accumulator.at(-1)
    if (item.type === 'text' && previous?.type === 'text') {
      accumulator[accumulator.length - 1] = { type: 'text', text: previous.text + item.text }
    } else {
      accumulator.push(item)
    }
    return accumulator
  }, [])
}

const SAMPLE_TOOLS: LanguageModelV3FunctionTool[] = [
  {
    type: 'function',
    name: 'search_notes',
    description: 'Search notes',
    inputSchema: {
      type: 'object',
      properties: { query: { type: 'string' } },
      required: ['query'],
    },
  },
  {
    type: 'function',
    name: 'read_note',
    description: 'Read a note',
    inputSchema: {
      type: 'object',
      properties: { path: { type: 'string' } },
      required: ['path'],
    },
  },
]

describe('resolveToolPlan', () => {
  it('resolves allowed tools, requirements, and system instructions for every toolChoice mode', () => {
    const nonePlan = resolveToolPlan(SAMPLE_TOOLS, { type: 'none' })
    expect(nonePlan.toolsEnabled).toBe(false)
    expect(nonePlan.allowedToolNames.size).toBe(0)
    expect(nonePlan.requiredToolChoice).toBeNull()
    expect(nonePlan.systemPromptSection).toBeNull()

    const forcedPlan = resolveToolPlan(SAMPLE_TOOLS, { type: 'tool', toolName: 'search_notes' })
    expect(forcedPlan.toolsEnabled).toBe(true)
    expect([...forcedPlan.allowedToolNames]).toEqual(['search_notes'])
    expect(forcedPlan.requiredToolChoice).toEqual({ type: 'tool', toolName: 'search_notes' })
    expect(forcedPlan.systemPromptSection).toContain('You MUST call the tool "search_notes"')
    expect(forcedPlan.systemPromptSection).not.toContain('- read_note')

    const requiredPlan = resolveToolPlan(SAMPLE_TOOLS, { type: 'required' })
    expect(requiredPlan.toolsEnabled).toBe(true)
    expect([...requiredPlan.allowedToolNames]).toEqual(['search_notes', 'read_note'])
    expect(requiredPlan.requiredToolChoice).toEqual({ type: 'required' })
    expect(requiredPlan.systemPromptSection).toContain(
      'You MUST call at least one tool in this response.',
    )

    const autoPlan = resolveToolPlan(SAMPLE_TOOLS, { type: 'auto' })
    expect(autoPlan.toolsEnabled).toBe(true)
    expect(autoPlan.requiredToolChoice).toBeNull()
    expect(autoPlan.systemPromptSection).toContain('Available tools:')
  })
})

describe('createToolCallStreamParser', () => {
  const allowed = new Set(['search_notes', 'read_note'])

  it('streams prose immediately and parses tool calls split across arbitrary chunk boundaries', () => {
    const parser = createToolCallStreamParser(allowed)
    const full =
      'Let me check. ' +
      `${TOOL_CALL_OPEN_TAG}{"name":"search_notes","arguments":{"query":"coffee"}}${TOOL_CALL_CLOSE_TAG}` +
      `${TOOL_CALL_OPEN_TAG}{"name":"read_note","arguments":{"path":"notes/coffee.md"}}${TOOL_CALL_CLOSE_TAG}` +
      ' Done.'

    const items: ToolCallStreamItem[] = []
    // Feed 1 character at a time to stress-test every possible boundary split.
    for (let index = 0; index < full.length; index += 1) {
      items.push(...parser.push(full.slice(index, index + 1)))
    }
    items.push(...parser.flush())

    expect(coalesceTextItems(items)).toEqual([
      { type: 'text', text: 'Let me check. ' },
      { type: 'tool-call', toolName: 'search_notes', input: '{"query":"coffee"}' },
      { type: 'tool-call', toolName: 'read_note', input: '{"path":"notes/coffee.md"}' },
      { type: 'text', text: ' Done.' },
    ])
  })

  it('does not swallow false tag prefixes, invalid JSON, unknown tools, or unclosed tags', () => {
    const parser = createToolCallStreamParser(allowed)
    const input = [
      '2 < 3 and <reflect_other>ok</reflect_other> ',
      `${TOOL_CALL_OPEN_TAG}{not json}${TOOL_CALL_CLOSE_TAG} `,
      `${TOOL_CALL_OPEN_TAG}{"name":"unknown_tool","arguments":{}}${TOOL_CALL_CLOSE_TAG} `,
      `${TOOL_CALL_OPEN_TAG}{"name":"search_notes"`,
    ].join('')

    const items = [...parser.push(input), ...parser.flush()]
    expect(items.every((item) => item.type === 'text')).toBe(true)
    const combined = items.map((item) => (item.type === 'text' ? item.text : '')).join('')
    expect(combined).toBe(input)
  })

  it('ignores </reflect_tool_call> inside JSON string literals across chunk boundaries', () => {
    const parser = createToolCallStreamParser(new Set(['write_note']))
    const payload = {
      name: 'write_note',
      arguments: {
        body: `Literal closing tag: ${TOOL_CALL_CLOSE_TAG}, quote: "${TOOL_CALL_CLOSE_TAG}", slash: \\`,
      },
    }
    const full = `Before ${TOOL_CALL_OPEN_TAG}${JSON.stringify(payload)}${TOOL_CALL_CLOSE_TAG} After`

    const items: ToolCallStreamItem[] = []
    for (let index = 0; index < full.length; index += 1) {
      items.push(...parser.push(full.slice(index, index + 1)))
    }
    items.push(...parser.flush())

    expect(coalesceTextItems(items)).toEqual([
      { type: 'text', text: 'Before ' },
      {
        type: 'tool-call',
        toolName: 'write_note',
        input: JSON.stringify(payload.arguments),
      },
      { type: 'text', text: ' After' },
    ])
  })

  it('recovers a later valid tool call after a malformed envelope with an unterminated quote', () => {
    const malformed = `${TOOL_CALL_OPEN_TAG}{"name":"search_notes","arguments":{"query":"unterminated}${TOOL_CALL_CLOSE_TAG}`
    const valid = `${TOOL_CALL_OPEN_TAG}{"name":"search_notes","arguments":{"query":"tea"}}${TOOL_CALL_CLOSE_TAG}`

    // Case 1: unclosed quote carries through to flush(), then recovers the valid call.
    const full = `${malformed}\n${valid} Done.`
    for (const chunkSize of [full.length, 1]) {
      const parser = createToolCallStreamParser(allowed)
      const items: ToolCallStreamItem[] = []
      for (let index = 0; index < full.length; index += chunkSize) {
        items.push(...parser.push(full.slice(index, index + chunkSize)))
      }
      items.push(...parser.flush())

      expect(coalesceTextItems(items)).toEqual([
        { type: 'text', text: `${malformed}\n` },
        { type: 'tool-call', toolName: 'search_notes', input: '{"query":"tea"}' },
        { type: 'text', text: ' Done.' },
      ])
    }

    // Case 2: an odd quote in intervening prose flips string parity before the valid call's closing tag.
    const oddParity = `${malformed} note: "oops ${valid}`
    const oddParser = createToolCallStreamParser(allowed)
    const oddItems = [...oddParser.push(oddParity), ...oddParser.flush()]

    expect(coalesceTextItems(oddItems)).toEqual([
      { type: 'text', text: `${malformed} note: "oops ` },
      { type: 'tool-call', toolName: 'search_notes', input: '{"query":"tea"}' },
    ])
  })

  it('keeps an unterminated JSON string containing a quoted closing tag literal through flush()', () => {
    const unterminatedWithQuotedClose = `${TOOL_CALL_OPEN_TAG}{"name":"write_note","arguments":{"body":"quoted ${TOOL_CALL_CLOSE_TAG} before eof`

    for (const chunkSize of [unterminatedWithQuotedClose.length, 1]) {
      const parser = createToolCallStreamParser(new Set(['write_note', 'search_notes']))
      const items: ToolCallStreamItem[] = []
      for (let index = 0; index < unterminatedWithQuotedClose.length; index += chunkSize) {
        items.push(...parser.push(unterminatedWithQuotedClose.slice(index, index + chunkSize)))
      }
      items.push(...parser.flush())

      expect(items).toEqual([{ type: 'text', text: unterminatedWithQuotedClose }])
    }

    const unterminatedWithQuotedToolCall =
      `${TOOL_CALL_OPEN_TAG}{"name":"write_note","arguments":{"body":"quoted ${TOOL_CALL_CLOSE_TAG} and ` +
      `${TOOL_CALL_OPEN_TAG}{\\"name\\":\\"search_notes\\",\\"arguments\\":{\\"query\\":\\"tea\\"}}` +
      `${TOOL_CALL_CLOSE_TAG} still inside string`

    const parser = createToolCallStreamParser(new Set(['write_note', 'search_notes']))
    const items = [...parser.push(unterminatedWithQuotedToolCall), ...parser.flush()]
    expect(items).toEqual([{ type: 'text', text: unterminatedWithQuotedToolCall }])
  })

  it('handles many repeated malformed opening tags in linear time and still recovers a trailing valid tool call', () => {
    const repeatCount = 10_000
    const repeatedMalformed = `${TOOL_CALL_OPEN_TAG}bad `.repeat(repeatCount)
    const valid = `${TOOL_CALL_OPEN_TAG}{"name":"search_notes","arguments":{"query":"tea"}}${TOOL_CALL_CLOSE_TAG}`
    const full = `${repeatedMalformed}${valid} Done.`

    const startTime = performance.now()
    const parser = createToolCallStreamParser(allowed)
    const items = [...parser.push(full), ...parser.flush()]
    const elapsedMs = performance.now() - startTime

    expect(elapsedMs).toBeLessThan(500)
    expect(coalesceTextItems(items)).toEqual([
      { type: 'text', text: repeatedMalformed },
      { type: 'tool-call', toolName: 'search_notes', input: '{"query":"tea"}' },
      { type: 'text', text: ' Done.' },
    ])
  })
})
