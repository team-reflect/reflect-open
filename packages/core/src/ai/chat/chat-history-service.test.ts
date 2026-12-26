import { returnNull } from '@ocavue/utils'
import { describe, expect, it } from 'vitest'
import { createTestChatHistoryService } from '../../testing/chat.ts'
import { createTestDatabaseService } from '../../testing/database.ts'
import { createTestIpcBridgeService } from '../../testing/ipc.ts'
import { createTestLoggerService } from '../../testing/logger.ts'
import { createChatHistoryService } from './chat-history-service.ts'
import { appendEvent, buildHistory, type ChatTurn } from './transcript.ts'

const turn: ChatTurn = {
  id: 'turn-1',
  userText: 'what is this?',
  attachments: [
    {
      id: 'att-1',
      name: 'cat.png',
      mediaType: 'image/png',
      dataUrl: 'data:image/png;base64,iVBORw==',
    },
  ],
  parts: [
    {
      kind: 'tool',
      call: { tool: 'search', toolCallId: 'tool-1', query: 'cat' },
      result: {
        tool: 'search',
        toolCallId: 'tool-1',
        query: 'cat',
        hits: [{ path: 'notes/a.md', title: 'Cats' }],
      },
      error: null,
    },
    {
      kind: 'tool',
      call: { tool: 'assets', toolCallId: 'tool-2', paths: ['assets/cat.png'] },
      result: {
        tool: 'assets',
        toolCallId: 'tool-2',
        assets: [{ path: 'assets/cat.png', error: null }],
      },
      error: null,
    },
    { kind: 'text', text: 'A cat, per [[Cats]].' },
    { kind: 'notice', tone: 'info', text: 'Stopped.' },
  ],
  responseMessages: [{ role: 'assistant', content: 'A cat, per [[Cats]].' }],
  status: 'done',
}

const conversation = { id: 'conv-1', title: 'what is this?', createdMs: 1_000, updatedMs: 2_000 }

function setup() {
  const ipc = createTestIpcBridgeService()
  const database = createTestDatabaseService()
  const logger = createTestLoggerService()
  const history = createChatHistoryService({ ipc, database, logger })

  function insertMessage(
    overrides: Partial<Record<'id' | 'parts' | 'responseMessages', string>> = {},
    row: typeof conversation = conversation,
  ): void {
    database.invoke('chat_message_save', {
      conversation: row,
      message: {
        id: overrides.id ?? turn.id,
        conversationId: row.id,
        userText: turn.userText,
        attachments: JSON.stringify(turn.attachments),
        parts: overrides.parts ?? JSON.stringify(turn.parts),
        responseMessages: overrides.responseMessages ?? JSON.stringify(turn.responseMessages),
        createdMs: 2_000,
      },
      generation: database.generation(),
    })
  }

  return { ipc, database, logger, history, insertMessage }
}

describe('createChatHistoryService', () => {
  it('sends the conversation and the JSON-encoded message row', async () => {
    const { ipc, history } = setup()
    ipc.onCommand('chat_message_save', returnNull)
    await history.saveTurn({ conversation, turn, createdMs: 2_000, generation: 7 })

    // No `seq` in the payload: Rust assigns it inside the insert.
    expect(ipc.calls()).toEqual([
      {
        command: 'chat_message_save',
        args: {
          conversation,
          message: {
            id: 'turn-1',
            conversationId: 'conv-1',
            userText: 'what is this?',
            attachments: JSON.stringify(turn.attachments),
            parts: JSON.stringify(turn.parts),
            responseMessages: JSON.stringify(turn.responseMessages),
            createdMs: 2_000,
          },
          generation: 7,
        },
      },
    ])
  })

  it('deletes a conversation for a generation', async () => {
    const { ipc, history } = setup()
    ipc.onCommand('chat_conversation_delete', returnNull)
    await history.deleteConversation('conv-1', 3)
    expect(ipc.calls()).toEqual([
      { command: 'chat_conversation_delete', args: { id: 'conv-1', generation: 3 } },
    ])
  })

  it('lists the most recently active conversations first', async () => {
    const { history, insertMessage } = setup()
    insertMessage({ id: 'turn-1' }, conversation)
    insertMessage({ id: 'turn-2' }, { ...conversation, id: 'conv-2', updatedMs: 3_000 })
    insertMessage({ id: 'turn-3' }, { ...conversation, id: 'conv-3', updatedMs: 1_500 })

    const recent = await history.listRecent()
    expect(recent.map((row) => row.id)).toEqual(['conv-2', 'conv-1', 'conv-3'])
    expect(recent[1]).toEqual(conversation)
    expect((await history.listRecent(1)).map((row) => row.id)).toEqual(['conv-2'])
  })

  it('round-trips a persisted turn in order, restored as done', async () => {
    const { history, insertMessage } = setup()
    insertMessage()
    insertMessage({ id: 'turn-2' })

    const turns = await history.loadConversation('conv-1')
    expect(turns).toEqual([turn, { ...turn, id: 'turn-2' }])
  })

  it('round-trips a find_in_notes chip with its range and truncation', async () => {
    const { history, insertMessage } = setup()
    const parts: ChatTurn['parts'] = [
      {
        kind: 'tool',
        call: {
          tool: 'find',
          toolCallId: 'tool-1',
          groups: [['Andy', 'Bob'], ['beets']],
          from: '2026-06-01',
          to: null,
          linksTo: null,
        },
        result: {
          tool: 'find',
          toolCallId: 'tool-1',
          notes: [{ path: 'daily/2026-07-14.md', title: '2026-07-14' }],
          truncated: true,
          error: null,
        },
        error: null,
      },
    ]
    insertMessage({ parts: JSON.stringify(parts) })

    const [restored] = await history.loadConversation('conv-1')
    expect(restored?.parts).toEqual(parts)
  })

  it('restores a cut-off find chip without resending the unanswered call', async () => {
    const { history, insertMessage } = setup()
    const groups = [['Andy']]
    const toolCallId = 'tool-1'
    const pending = appendEvent([], {
      type: 'tool-call',
      call: { tool: 'find', toolCallId, groups, from: null, to: null, linksTo: null },
    })
    const messages: ChatTurn['responseMessages'] = [
      {
        role: 'assistant',
        content: [{ type: 'tool-call', toolCallId, toolName: 'find_in_notes', input: { groups } }],
      },
    ]
    const parts = appendEvent(pending, { type: 'complete', messages })
    insertMessage({ parts: JSON.stringify(parts), responseMessages: JSON.stringify(messages) })

    const restored = await history.loadConversation('conv-1')
    expect(restored[0]?.parts).toEqual(parts)
    expect(restored[0]?.parts[0]).toMatchObject({ result: null, error: 'Not run.' })
    expect(buildHistory(restored)).toEqual([])
  })

  it('drops an unreadable row but keeps the rest', async () => {
    const { logger, history, insertMessage } = setup()
    insertMessage({ id: 'turn-bad', parts: '{not json' })
    insertMessage()

    expect(await history.loadConversation('conv-1')).toEqual([turn])
    expect(logger.getErrors()).toEqual([
      { message: 'dropping unreadable chat message turn-bad in conv-1', cause: undefined },
    ])
  })

  it('drops a row whose parts fail validation', async () => {
    const { history, insertMessage } = setup()
    insertMessage({ parts: JSON.stringify([{ kind: 'mystery' }]) })
    expect(await history.loadConversation('conv-1')).toEqual([])
  })

  it('upgrades a legacy single-note read part to the batch shape', async () => {
    const { history, insertMessage } = setup()
    // History persisted before read_notes stored read as a single note; it must
    // still load, rewritten to the current paths/notes shape rather than dropped.
    const legacyParts = [
      {
        kind: 'tool',
        call: { tool: 'read', toolCallId: 'tool-2', path: 'notes/a.md' },
        result: {
          tool: 'read',
          toolCallId: 'tool-2',
          path: 'notes/a.md',
          title: 'Cats',
          error: null,
        },
        error: null,
      },
    ]
    insertMessage({ parts: JSON.stringify(legacyParts) })

    const [restored] = await history.loadConversation('conv-1')
    expect(restored?.parts).toEqual([
      {
        kind: 'tool',
        call: { tool: 'read', toolCallId: 'tool-2', paths: ['notes/a.md'] },
        result: {
          tool: 'read',
          toolCallId: 'tool-2',
          notes: [{ path: 'notes/a.md', title: 'Cats', error: null }],
        },
        error: null,
      },
    ])
  })
})

describe('createTestChatHistoryService', () => {
  it('upserts like the native store', async () => {
    const history = createTestChatHistoryService({
      conversations: [{ conversation, turns: [turn] }],
    })
    const pending: ChatTurn = { ...turn, id: 'turn-2', parts: [], status: 'streaming' }
    const renamed = { ...conversation, title: 'renamed', updatedMs: 5_000 }
    await history.saveTurn({
      conversation: renamed,
      turn: pending,
      createdMs: 5_000,
      generation: 1,
    })
    await history.saveTurn({
      conversation: renamed,
      turn: { ...pending, parts: turn.parts },
      createdMs: 5_000,
      generation: 1,
    })

    expect(await history.listRecent()).toEqual([{ ...conversation, updatedMs: 5_000 }])
    expect(await history.loadConversation('conv-1')).toEqual([
      turn,
      { ...turn, id: 'turn-2', status: 'done' },
    ])
    expect(history.getSaves()).toHaveLength(2)

    await history.deleteConversation('conv-1', 1)
    expect(await history.listRecent()).toEqual([])
    expect(history.getDeletes()).toEqual(['conv-1'])
  })
})
