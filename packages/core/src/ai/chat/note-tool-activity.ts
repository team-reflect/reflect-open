import { z } from 'zod'
import type { TypedToolCall, TypedToolResult } from '@reflect/modules/ai'
import type { CloudNoteListing } from '../../privacy/privacy-service.ts'
import type { NoteTools } from './note-tools-service.ts'

/**
 * What a transcript keeps of the note tools' calls and results, and the mappers
 * from SDK stream parts.
 */

/**
 * One note a search or a listing returned.
 */
const noteHitSummarySchema = z.object({ path: z.string(), title: z.string() })

export type NoteHitSummary = z.infer<typeof noteHitSummarySchema>

/**
 * One tool invocation.
 */
export const noteToolCallSchema = z.discriminatedUnion('tool', [
  z.object({ tool: z.literal('search'), toolCallId: z.string(), query: z.string() }),
  z.object({
    tool: z.literal('find'),
    toolCallId: z.string(),
    groups: z.array(z.array(z.string())),
    from: z.string().nullable(),
    to: z.string().nullable(),
    linksTo: z.string().nullable(),
  }),
  z.object({ tool: z.literal('read'), toolCallId: z.string(), paths: z.array(z.string()) }),
  z.object({ tool: z.literal('assets'), toolCallId: z.string(), paths: z.array(z.string()) }),
  z.object({ tool: z.literal('recents'), toolCallId: z.string(), tag: z.string().nullable() }),
  z.object({
    tool: z.literal('dailies'),
    toolCallId: z.string(),
    start: z.string(),
    end: z.string(),
  }),
])

export type NoteToolCall = z.infer<typeof noteToolCallSchema>

/**
 * One settled tool invocation. `error` is the refusal or miss text, or `null` on
 * success.
 */
export const noteToolResultSchema = z.discriminatedUnion('tool', [
  z.object({
    tool: z.literal('search'),
    toolCallId: z.string(),
    query: z.string(),
    hits: z.array(noteHitSummarySchema),
  }),
  z.object({
    tool: z.literal('find'),
    toolCallId: z.string(),
    notes: z.array(noteHitSummarySchema),
    truncated: z.boolean(),
    error: z.string().nullable(),
  }),
  z.object({
    tool: z.literal('read'),
    toolCallId: z.string(),
    notes: z.array(
      z.object({
        path: z.string(),
        title: z.string().nullable(),
        error: z.string().nullable(),
      }),
    ),
  }),
  z.object({
    tool: z.literal('assets'),
    toolCallId: z.string(),
    assets: z.array(z.object({ path: z.string(), error: z.string().nullable() })),
  }),
  z.object({
    tool: z.literal('recents'),
    toolCallId: z.string(),
    tag: z.string().nullable(),
    notes: z.array(noteHitSummarySchema),
    error: z.string().nullable(),
  }),
  z.object({
    tool: z.literal('dailies'),
    toolCallId: z.string(),
    start: z.string(),
    end: z.string(),
    days: z.array(noteHitSummarySchema),
  }),
])

export type NoteToolResult = z.infer<typeof noteToolResultSchema>

/**
 * Map an SDK tool-call part onto {@link NoteToolCall} (null for dynamic).
 */
export function noteToolCall(part: TypedToolCall<NoteTools>): NoteToolCall | null {
  if (part.dynamic) {
    return null
  }
  switch (part.toolName) {
    case 'search_notes':
      return { tool: 'search', toolCallId: part.toolCallId, query: part.input.query }
    case 'find_in_notes':
      return {
        tool: 'find',
        toolCallId: part.toolCallId,
        groups: part.input.groups,
        from: part.input.from ?? null,
        to: part.input.to ?? null,
        linksTo: part.input.linksTo ?? null,
      }
    case 'read_notes':
      return { tool: 'read', toolCallId: part.toolCallId, paths: part.input.paths }
    case 'read_assets':
      return { tool: 'assets', toolCallId: part.toolCallId, paths: part.input.paths }
    case 'list_recent_notes':
      return { tool: 'recents', toolCallId: part.toolCallId, tag: part.input.tag ?? null }
    case 'list_daily_notes':
      return {
        tool: 'dailies',
        toolCallId: part.toolCallId,
        start: part.input.start,
        end: part.input.end,
      }
  }
}

function listingSummary(entry: CloudNoteListing): NoteHitSummary {
  return { path: entry.path, title: entry.title }
}

/**
 * Map an SDK tool-result part onto {@link NoteToolResult} (null for dynamic).
 */
export function noteToolResult(part: TypedToolResult<NoteTools>): NoteToolResult | null {
  if (part.dynamic) {
    return null
  }
  switch (part.toolName) {
    case 'search_notes':
      return {
        tool: 'search',
        toolCallId: part.toolCallId,
        query: part.input.query,
        hits: part.output.hits.map((hit) => ({ path: hit.path, title: hit.title })),
      }
    case 'find_in_notes': {
      const output = part.output
      return output.ok
        ? {
            tool: 'find',
            toolCallId: part.toolCallId,
            notes: output.hits.map((hit) => ({ path: hit.path, title: hit.title })),
            truncated: output.truncated,
            error: null,
          }
        : {
            tool: 'find',
            toolCallId: part.toolCallId,
            notes: [],
            truncated: false,
            error: output.error,
          }
    }
    case 'read_notes':
      return {
        tool: 'read',
        toolCallId: part.toolCallId,
        notes: part.output.notes.map((entry) => {
          return entry.ok
            ? { path: entry.note.path, title: entry.note.title, error: null }
            : { path: entry.path, title: null, error: entry.error }
        }),
      }
    case 'read_assets':
      return {
        tool: 'assets',
        toolCallId: part.toolCallId,
        assets: part.output.assets.map((entry) => {
          return entry.ok
            ? { path: entry.asset.path, error: null }
            : { path: entry.path, error: entry.error }
        }),
      }
    case 'list_recent_notes': {
      const output = part.output
      return output.ok
        ? {
            tool: 'recents',
            toolCallId: part.toolCallId,
            tag: part.input.tag ?? null,
            notes: output.notes.map(listingSummary),
            error: null,
          }
        : {
            tool: 'recents',
            toolCallId: part.toolCallId,
            tag: output.tag,
            notes: [],
            error: output.error,
          }
    }
    case 'list_daily_notes':
      return {
        tool: 'dailies',
        toolCallId: part.toolCallId,
        start: part.input.start,
        end: part.input.end,
        days: part.output.days.map(listingSummary),
      }
  }
}
