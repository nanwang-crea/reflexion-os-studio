import { useState, type KeyboardEvent } from 'react'
import type { ProviderProfile } from '@reflexion-os-studio/runtime-client'
import { Popover } from '../../components/forms/Popover'
import { isComposing } from '../../lib/keyboard'
import { BoxIcon, ChevronIcon, PlusIcon, SearchIcon } from '../../ui/icons'

interface ProviderListProps {
  profiles: ProviderProfile[]
  /** 当前选中的 key：供应商 id 或 'new'（新建草稿）。 */
  selectedKey: string | null
  onSelect: (key: string) => void
  creating: boolean
  onCreate: () => void
}

function ProviderChoices({
  profiles,
  selectedKey,
  onSelect,
  className,
  emptyText,
}: Pick<ProviderListProps, 'profiles' | 'selectedKey' | 'onSelect'> & {
  className: string
  emptyText: string
}) {
  return (
    <ul className={className} aria-label="供应商列表">
      {profiles.map((profile) => {
        const active = profile.id === selectedKey
        return (
          <li key={profile.id}>
            <button
              type="button"
              className={active ? 'provider-item active' : 'provider-item'}
              aria-current={active ? 'true' : undefined}
              aria-label={
                profile.name + (profile.enabled ? '，已启用' : '，已禁用')
              }
              title={profile.name}
              onClick={() => onSelect(profile.id)}
            >
              <BoxIcon />
              <span className="row-label">{profile.name}</span>
              <span
                aria-hidden="true"
                className={profile.enabled ? 'status-dot on' : 'status-dot'}
              />
            </button>
          </li>
        )
      })}
      {profiles.length === 0 && (
        <li className="provider-list-empty">
          <span role="status">{emptyText}</span>
        </li>
      )}
    </ul>
  )
}

/** 宽布局直接列出供应商，窄布局从可搜索的弹层切换。 */
export function ProviderList({
  profiles,
  selectedKey,
  onSelect,
  creating,
  onCreate,
}: ProviderListProps): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const selected = profiles.find((profile) => profile.id === selectedKey)
  const currentName =
    selected?.name ?? (selectedKey === 'new' ? '新供应商' : '选择供应商')
  const search = query.trim().toLowerCase()
  const matches = search
    ? profiles.filter((profile) => profile.name.toLowerCase().includes(search))
    : profiles

  const changeOpen = (next: boolean): void => {
    setOpen(next)
    if (!next) setQuery('')
  }

  const selectFromPicker = (key: string): void => {
    changeOpen(false)
    onSelect(key)
  }

  const handleSearchKey = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (
      event.key !== 'Enter' ||
      isComposing(event.nativeEvent) ||
      matches.length !== 1
    )
      return
    event.preventDefault()
    selectFromPicker(matches[0].id)
  }

  return (
    <aside className="provider-list" aria-label="供应商">
      <div className="provider-list-head">
        <span>供应商</span>
        {profiles.length > 0 ? (
          <div className="provider-compact-picker">
            <Popover
              open={open}
              onOpenChange={changeOpen}
              label="切换供应商"
              className="provider-picker-menu"
              hideWhenDetached
              trigger={
                <button
                  type="button"
                  className="provider-picker-trigger"
                  aria-label={'切换供应商，当前：' + currentName}
                  title={currentName}
                >
                  <BoxIcon />
                  <span className="row-label">{currentName}</span>
                  {selected && (
                    <span
                      aria-hidden="true"
                      className={
                        selected.enabled ? 'status-dot on' : 'status-dot'
                      }
                    />
                  )}
                  <ChevronIcon />
                </button>
              }
            >
              <label className="provider-picker-search">
                <SearchIcon />
                <input
                  type="search"
                  aria-label="搜索供应商"
                  placeholder="搜索供应商"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  onKeyDown={handleSearchKey}
                />
              </label>
              <ProviderChoices
                profiles={matches}
                selectedKey={selectedKey}
                onSelect={selectFromPicker}
                className="provider-picker-options"
                emptyText="未找到匹配的供应商"
              />
            </Popover>
          </div>
        ) : (
          <p className="provider-compact-picker provider-list-empty">
            还没有供应商
          </p>
        )}
        <button
          type="button"
          className="provider-add"
          onClick={onCreate}
          disabled={creating}
        >
          <PlusIcon />
          添加
        </button>
      </div>
      <ProviderChoices
        profiles={profiles}
        selectedKey={selectedKey}
        onSelect={onSelect}
        className="provider-list-items"
        emptyText="还没有供应商"
      />
    </aside>
  )
}
