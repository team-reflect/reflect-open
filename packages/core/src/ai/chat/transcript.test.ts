import { describe, expect, it } from 'vitest'
import type { ChatStreamEvent } from './chat-engine-service.ts'
import {
  appendEvent,
  buildHistory,
  NO_REPLY_NOTICE,
  userMessage,
  type AssistantPart,
  type ChatAttachment,
  type ChatTurn,
} from './transcript.ts'

function fold(events: ChatStreamEvent[]): AssistantPart[] {
  return events.reduce<AssistantPart[]>(appendEvent, [])
}

describe('appendEvent', () => {
  it('merges consecutive text deltas into one part', () => {
    expect(
      fold([
        { type: 'text-delta', text: 'Hello ' },
        { type: 'text-delta', text: 'world' },
      ]),
    ).toEqual([{ kind: 'text', text: 'Hello world' }])
  })

  it('keeps text around tool activity as separate parts', () => {
    const parts = fold([
      { type: 'text-delta', text: 'Looking… ' },
      { type: 'tool-call', call: { tool: 'search', toolCallId: 'tool-1', query: 'atlas' } },
      {
        type: 'tool-result',
        result: {
          tool: 'search',
          toolCallId: 'tool-1',
          query: 'atlas',
          hits: [{ path: 'notes/a.md', title: 'Atlas' }],
        },
      },
      { type: 'text-delta', text: 'Found it.' },
    ])
    expect(parts).toEqual([
      { kind: 'text', text: 'Looking… ' },
      {
        kind: 'tool',
        call: { tool: 'search', toolCallId: 'tool-1', query: 'atlas' },
        result: {
          tool: 'search',
          toolCallId: 'tool-1',
          query: 'atlas',
          hits: [{ path: 'notes/a.md', title: 'Atlas' }],
        },
        error: null,
      },
      { kind: 'text', text: 'Found it.' },
    ])
  })

  it('tracks a read from pending call to settled result', () => {
    const pending = fold([
      { type: 'tool-call', call: { tool: 'read', toolCallId: 'tool-2', paths: ['notes/a.md'] } },
    ])
    expect(pending).toEqual([
      {
        kind: 'tool',
        call: { tool: 'read', toolCallId: 'tool-2', paths: ['notes/a.md'] },
        result: null,
        error: null,
      },
    ])

    const settled = appendEvent(pending, {
      type: 'tool-result',
      result: {
        tool: 'read',
        toolCallId: 'tool-2',
        notes: [{ path: 'notes/a.md', title: 'Atlas', error: null }],
      },
    })
    expect(settled[0]).toMatchObject({
      kind: 'tool',
      result: { tool: 'read', notes: [{ path: 'notes/a.md', title: 'Atlas', error: null }] },
    })
  })

  it('a tool error settles the in-flight call with its failure', () => {
    const parts = fold([
      { type: 'tool-call', call: { tool: 'read', toolCallId: 'tool-4', paths: ['notes/a.md'] } },
      { type: 'tool-error', toolCallId: 'tool-4', message: 'file unreadable' },
    ])
    expect(parts).toEqual([
      {
        kind: 'tool',
        call: { tool: 'read', toolCallId: 'tool-4', paths: ['notes/a.md'] },
        result: null,
        error: 'file unreadable',
      },
    ])
  })

  it('abort and error become notices; complete changes nothing', () => {
    const aborted = fold([
      { type: 'text-delta', text: 'Half…' },
      { type: 'aborted', messages: [] },
    ])
    expect(aborted.at(-1)).toEqual({ kind: 'notice', tone: 'info', text: 'Stopped.' })

    const errored = fold([{ type: 'error', message: 'auth failed', messages: [] }])
    expect(errored).toEqual([{ kind: 'notice', tone: 'error', text: 'auth failed' }])

    expect(appendEvent(errored, { type: 'complete', messages: [] })).toEqual(errored)
  })

  it('a turn that completes with only tool activity gets a reply notice', () => {
    // The step-ceiling dead end: tools ran, the model never synthesized, and
    // the turn settles. The user must see a notice, not silent tool chips.
    const parts = fold([
      { type: 'tool-call', call: { tool: 'read', toolCallId: 'tool-7', paths: ['notes/a.md'] } },
      {
        type: 'tool-result',
        result: {
          tool: 'read',
          toolCallId: 'tool-7',
          notes: [{ path: 'notes/a.md', title: 'Atlas', error: null }],
        },
      },
      { type: 'complete', messages: [] },
    ])
    expect(parts.at(-1)).toEqual({ kind: 'notice', tone: 'info', text: NO_REPLY_NOTICE })
  })

  it('complete adds no notice once the turn has answered', () => {
    const parts = fold([
      { type: 'text-delta', text: 'Here it is.' },
      { type: 'complete', messages: [] },
    ])
    expect(parts).toEqual([{ kind: 'text', text: 'Here it is.' }])
  })

  it('a terminal event settles tool calls still in flight — no eternal spinners', () => {
    const aborted = fold([
      { type: 'tool-call', call: { tool: 'read', toolCallId: 'tool-5', paths: ['notes/a.md'] } },
      { type: 'aborted', messages: [] },
    ])
    expect(aborted[0]).toMatchObject({ kind: 'tool', result: null, error: 'Stopped.' })

    const errored = fold([
      { type: 'tool-call', call: { tool: 'search', toolCallId: 'tool-6', query: 'atlas' } },
      { type: 'error', message: 'connection lost', messages: [] },
    ])
    expect(errored[0]).toMatchObject({ kind: 'tool', result: null, error: 'connection lost' })

    const cutOff = fold([
      { type: 'tool-call', call: { tool: 'search', toolCallId: 'tool-8', query: 'atlas' } },
      { type: 'complete', messages: [] },
    ])
    expect(cutOff[0]).toMatchObject({ kind: 'tool', result: null, error: 'Not run.' })
  })
})

describe('buildHistory', () => {
  it('derives the model history from settled turns, tool messages included', () => {
    const turns: ChatTurn[] = [
      {
        id: 'turn-1',
        userText: 'where is the plan?',
        attachments: [],
        parts: [],
        responseMessages: [{ role: 'assistant', content: 'In [[Atlas]].' }],
        status: 'done',
      },
      {
        id: 'turn-2',
        userText: 'and the budget?',
        attachments: [],
        parts: [],
        responseMessages: [{ role: 'assistant', content: 'In [[Q3 Budget]].' }],
        status: 'done',
      },
    ]
    expect(buildHistory(turns)).toEqual([
      { role: 'user', content: 'where is the plan?' },
      { role: 'assistant', content: 'In [[Atlas]].' },
      { role: 'user', content: 'and the budget?' },
      { role: 'assistant', content: 'In [[Q3 Budget]].' },
    ])
  })

  it('omits turns that produced nothing — no dangling user messages', () => {
    const turns: ChatTurn[] = [
      {
        id: 'turn-1',
        // Failed before the provider replied (e.g. missing API key): the
        // transcript shows the error, the model history never saw it.
        userText: 'this one failed',
        attachments: [],
        parts: [{ kind: 'notice', tone: 'error', text: 'No API key found' }],
        responseMessages: [],
        status: 'done',
      },
      {
        id: 'turn-2',
        userText: 'this one worked',
        attachments: [],
        parts: [],
        responseMessages: [{ role: 'assistant', content: 'Answer.' }],
        status: 'done',
      },
    ]
    expect(buildHistory(turns)).toEqual([
      { role: 'user', content: 'this one worked' },
      { role: 'assistant', content: 'Answer.' },
    ])
  })

  it('resends attached images as image parts, text part only when present', () => {
    const photo: ChatAttachment = {
      id: 'att-1',
      name: 'cat.png',
      mediaType: 'image/png',
      dataUrl: 'data:image/png;base64,iVBORw==',
    }
    const turns: ChatTurn[] = [
      {
        id: 'turn-1',
        userText: '',
        attachments: [photo],
        parts: [],
        responseMessages: [{ role: 'assistant', content: 'A cat.' }],
        status: 'done',
      },
    ]
    expect(buildHistory(turns)).toEqual([
      {
        role: 'user',
        content: [{ type: 'file', data: photo.dataUrl, mediaType: 'image/png' }],
      },
      { role: 'assistant', content: 'A cat.' },
    ])
  })

  it('drops reasoning parts from earlier turns', () => {
    const toolCall = {
      type: 'tool-call' as const,
      toolCallId: 'call-1',
      toolName: 'search_notes',
      input: { query: 'plan' },
    }
    const turns: ChatTurn[] = [
      {
        id: 'turn-1',
        userText: 'where is the plan?',
        attachments: [],
        parts: [],
        responseMessages: [
          {
            role: 'assistant',
            content: [{ type: 'reasoning', text: 'Search first.' }, toolCall],
          },
          {
            role: 'tool',
            content: [
              {
                type: 'tool-result',
                toolCallId: 'call-1',
                toolName: 'search_notes',
                output: { type: 'json', value: { hits: [] } },
              },
            ],
          },
          { role: 'assistant', content: [{ type: 'reasoning', text: 'Nothing found.' }] },
          {
            role: 'assistant',
            content: [
              { type: 'reasoning', text: 'Answer now.' },
              { type: 'text', text: 'In [[Atlas]].' },
            ],
          },
        ],
        status: 'done',
      },
    ]
    expect(buildHistory(turns)).toEqual([
      { role: 'user', content: 'where is the plan?' },
      { role: 'assistant', content: [toolCall] },
      turns[0]!.responseMessages[1],
      { role: 'assistant', content: [{ type: 'text', text: 'In [[Atlas]].' }] },
    ])
  })
})

describe('userMessage', () => {
  const photo: ChatAttachment = {
    id: 'att-1',
    name: 'cat.png',
    mediaType: 'image/png',
    dataUrl: 'data:image/png;base64,iVBORw==',
  }

  it('is plain text when nothing is attached', () => {
    expect(userMessage('hello', [])).toEqual({ role: 'user', content: 'hello' })
  })

  it('puts images before the text', () => {
    expect(userMessage('what is this?', [photo])).toEqual({
      role: 'user',
      content: [
        { type: 'file', data: photo.dataUrl, mediaType: 'image/png' },
        { type: 'text', text: 'what is this?' },
      ],
    })
  })

  it('omits the text part for a photo-only message', () => {
    expect(userMessage('', [photo])).toEqual({
      role: 'user',
      content: [{ type: 'file', data: photo.dataUrl, mediaType: 'image/png' }],
    })
  })

  it('drops tool calls that never ran', () => {
    const answered = {
      type: 'tool-call' as const,
      toolCallId: 'call-1',
      toolName: 'search_notes',
      input: { query: 'plan' },
    }
    const cutOff = { ...answered, toolCallId: 'call-2' }
    const toolMessage: ChatTurn['responseMessages'][number] = {
      role: 'tool',
      content: [
        {
          type: 'tool-result',
          toolCallId: 'call-1',
          toolName: 'search_notes',
          output: { type: 'json', value: { hits: [] } },
        },
      ],
    }
    const text = { type: 'text' as const, text: 'Searching again.' }
    const turns: ChatTurn[] = [
      {
        id: 'turn-1',
        userText: 'where is the plan?',
        attachments: [],
        parts: [],
        responseMessages: [
          { role: 'assistant', content: [answered] },
          toolMessage,
          { role: 'assistant', content: [text, cutOff] },
        ],
        status: 'done',
      },
      {
        id: 'turn-2',
        userText: 'and the budget?',
        attachments: [],
        parts: [],
        responseMessages: [{ role: 'assistant', content: [cutOff] }],
        status: 'done',
      },
    ]
    expect(buildHistory(turns)).toEqual([
      { role: 'user', content: 'where is the plan?' },
      { role: 'assistant', content: [answered] },
      toolMessage,
      { role: 'assistant', content: [text] },
    ])
  })
})
