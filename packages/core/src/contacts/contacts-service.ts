import type { MaybePromise } from '@reflect/utils'
import type { LoggerService } from '../ports/logger-service.ts'
import type { IpcBridgeService } from '../ipc/ipc-service.ts'
import { WritableStore, type Store } from '../store.ts'
import type { Settings } from '../settings/schema.ts'
import { isContactsReadable, type ContactMatch, type ContactsAuthorization } from './commands.ts'
import { pickContactLinkSuggestions } from './match.ts'

/**
 * The Rust `contacts` capability: live Apple Contacts (`CNContactStore`)
 * reads. Lookups are on-demand queries: the address book is never mirrored
 * into the index, and nothing here writes back to Contacts. Matching policy
 * lives in the sibling modules, not in Rust.
 */

const CONTACT_SUGGESTION_LIMIT = 4

/**
 * One letter matches too many contacts.
 */
const MIN_CONTACT_QUERY_LENGTH = 2

/**
 * What the app last read of the Contacts permission.
 */
export interface ContactsState {
  /**
   * The permission state, or `null` until the first {@link ContactsService.refresh} lands.
   */
  readonly authorization: ContactsAuthorization | null
}

/**
 * Live reads of the OS address book, and the permission state as a store.
 */
export interface ContactsService extends Store<ContactsState> {
  /**
   * Re-read the permission state. Never prompts and never rejects: a failed
   * read keeps the last state.
   */
  refresh(): MaybePromise<void>
  /**
   * Trigger the OS contacts permission prompt (a no-op once the user has
   * decided), refresh the state, and report whether access is granted.
   */
  requestAccess(): MaybePromise<boolean>
  /**
   * The integration is enabled and the permission is readable.
   */
  canLookup(settings: Pick<Settings, 'contactsEnabled'>): boolean
  /**
   * The framework's word-prefix name matches, ranked and capped. Queries
   * shorter than `MIN_CONTACT_QUERY_LENGTH` answer empty.
   */
  lookupPeople(query: string): MaybePromise<ContactMatch[]>
  lookupByEmail(email: string): MaybePromise<ContactMatch[]>
  /**
   * Unified contacts matching `name` through the framework's own name
   * matching (case- and diacritic-insensitive, word-prefix based).
   */
  lookupByName(name: string): MaybePromise<ContactMatch[]>
}

/**
 * The integration is enabled and the permission is readable.
 */
export function contactsCanLookup(
  state: ContactsState,
  settings: Pick<Settings, 'contactsEnabled'>,
): boolean {
  const { authorization } = state
  return settings.contactsEnabled && authorization !== null && isContactsReadable(authorization)
}

export async function lookupContactPeople(
  query: string,
  lookupByName: (name: string) => Promise<ContactMatch[]>,
): Promise<ContactMatch[]> {
  const trimmed = query.trim()
  if (trimmed.length < MIN_CONTACT_QUERY_LENGTH) {
    return []
  }
  return pickContactLinkSuggestions(await lookupByName(trimmed), CONTACT_SUGGESTION_LIMIT)
}

export interface ContactsServiceDeps {
  readonly ipc: IpcBridgeService
  readonly logger: LoggerService
}

class ContactsServiceImpl implements ContactsService {
  readonly #deps: ContactsServiceDeps
  readonly #state = new WritableStore<ContactsState>(
    { authorization: null },
    (a, b) => a.authorization === b.authorization,
  )
  readonly get = this.#state.get
  readonly subscribe = this.#state.subscribe

  constructor(deps: ContactsServiceDeps) {
    this.#deps = deps
  }

  async refresh(): Promise<void> {
    const { ipc, logger } = this.#deps
    let authorization: ContactsAuthorization
    try {
      authorization = await ipc.call('contacts_authorization_status', {})
    } catch (cause) {
      logger.warn('failed to read the contacts permission', cause)
      return
    }
    this.#state.set({ authorization })
  }

  async requestAccess(): Promise<boolean> {
    try {
      return await this.#deps.ipc.call('contacts_request_access', {})
    } finally {
      await this.refresh()
    }
  }

  canLookup(settings: Pick<Settings, 'contactsEnabled'>): boolean {
    return contactsCanLookup(this.#state.get(), settings)
  }

  lookupPeople(query: string): Promise<ContactMatch[]> {
    return lookupContactPeople(query, (name) => this.lookupByName(name))
  }

  lookupByEmail(email: string): Promise<ContactMatch[]> {
    return this.#deps.ipc.call('contacts_lookup_by_email', { email })
  }

  lookupByName(name: string): Promise<ContactMatch[]> {
    return this.#deps.ipc.call('contacts_lookup_by_name', { name })
  }
}

export function createContactsService(deps: ContactsServiceDeps): ContactsService {
  return new ContactsServiceImpl(deps)
}
