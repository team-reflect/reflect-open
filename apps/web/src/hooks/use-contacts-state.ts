import { contactsCanLookup, type ContactsState } from '@reflect/core'
import { useStore, useSelector } from '@/lib/use-store.ts'
import { useSetting } from '@/providers/settings-provider.tsx'
import { useCoreServices } from '@/services/services-provider.tsx'

/**
 * The Contacts permission state as `ContactsService` last read it; re-renders on change.
 */
export function useContactsState(): ContactsState {
  const { contacts } = useCoreServices()
  return useStore(contacts)
}

function selectContactsReadable(state: ContactsState): boolean {
  return contactsCanLookup(state, { contactsEnabled: true })
}

/**
 * The contacts gate: the integration is enabled and the permission is readable.
 * Re-renders only when the gate opens or closes.
 */
export function useContactsCanLookup(): boolean {
  const { contacts } = useCoreServices()
  const contactsEnabled = useSetting('contactsEnabled')
  const readable = useSelector(contacts, selectContactsReadable)
  return contactsEnabled && readable
}
