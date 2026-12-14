import type { TagFacet } from '@reflect/types'
import type { ReactElement } from 'react'
import type { AllNotesTab } from '@reflect/app'
import { foldTag } from '@reflect/core'
import { useSetting } from '@/providers/settings-provider.tsx'
import { CustomFilterMenu } from './custom-filter-menu.tsx'
import { FilterTab } from './filter-tab.tsx'

interface AllNotesTabsProps {
  active: AllNotesTab
  /**
   * Every tag carried by a non-daily note, for the Custom menu.
   */
  facets: TagFacet[]
  onSelect: (tab: AllNotesTab) => void
}

/**
 * The All Notes tab bar: an All tab, a Pinned tab (pinned notes only), one
 * tab per filter tag (the `allNotesFilterTags` setting), and a Custom
 * combobox offering every remaining tag plus free entry of any tag name. Tag
 * matching is case-insensitive throughout, same as the `#tag` search token.
 */
export function AllNotesTabs({ active, facets, onSelect }: AllNotesTabsProps): ReactElement {
  const allNotesFilterTags = useSetting('allNotesFilterTags')

  // The setting is user-edited JSON, dedupe case-insensitively and drop
  // blanks so a hand-edited document can't render twin or empty tabs.
  const filterTags: { label: string; key: string }[] = []
  const filterTagKeys = new Set<string>()
  for (const entry of allNotesFilterTags) {
    const label = entry.trim()
    const key = foldTag(label)
    if (key !== '' && !filterTagKeys.has(key)) {
      filterTagKeys.add(key)
      filterTags.push({ label, key })
    }
  }

  const activeTag = active.tag ?? null
  const activeKey = activeTag === null ? null : foldTag(activeTag)
  const customTag = activeKey !== null && !filterTagKeys.has(activeKey) ? activeTag : null
  const customFacets = facets.filter((facet) => !filterTagKeys.has(foldTag(facet.tag)))

  return (
    <div
      role="group"
      aria-label="Filter notes"
      className="flex items-stretch divide-x divide-border overflow-hidden rounded-lg border border-border bg-surface shadow-sm"
    >
      <FilterTab
        label="All"
        active={active.kind === 'all'}
        onClick={() => onSelect({ kind: 'all' })}
      />
      <FilterTab
        label="Pinned"
        active={active.kind === 'pinned'}
        onClick={() => onSelect({ kind: 'pinned' })}
      />
      {filterTags.map(({ label, key }) => (
        <FilterTab
          key={key}
          label={`#${label}`}
          active={activeKey === key}
          onClick={() => onSelect({ kind: 'tag', tag: label })}
        />
      ))}
      <CustomFilterMenu
        facets={customFacets}
        activeTag={customTag}
        onSelect={(tag) => onSelect({ kind: 'tag', tag })}
      />
    </div>
  )
}
