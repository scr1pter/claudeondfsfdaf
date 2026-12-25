import { freeModelTrainingLabel } from "@vectordevai/core/free-model-choice"
import { useFilteredList } from "@vectordevai/ui/hooks"
import { ProviderIcon } from "@vectordevai/ui/provider-icon"
import { Switch } from "@vectordevai/ui/v2/switch-v2"
import { Icon as IconV2 } from "@vectordevai/ui/v2/icon"
import { IconButtonV2 } from "@vectordevai/ui/v2/icon-button-v2"
import { TextInputV2 } from "@vectordevai/ui/v2/text-input-v2"
import { type Component, For, Show } from "solid-js"
import { useLanguage } from "@/context/language"
import { useModels } from "@/context/models"
import { popularProviders } from "@/hooks/use-providers"
import { SettingsListV2 } from "./parts/list"
import { SettingsRowV2 } from "./parts/row"
import { brandProviderName, isHiddenProvider, modelDisplayName } from "@/utils/provider-brand"
import "./settings-v2.css"

type ModelItem = ReturnType<ReturnType<typeof useModels>["list"]>[number]

const PROVIDER_ICON_SIZE = 16
const groupOf = (item: ModelItem) => item.provider.id
const groupName = (_category: string, item: ModelItem) => brandProviderName(item.provider.id, item.provider.name)

export const SettingsModelsV2: Component = () => {
  const language = useLanguage()
  const models = useModels()

  const list = useFilteredList<ModelItem>({
    items: (_filter) => models.list().filter((model) => !isHiddenProvider(model.provider.id, model.provider)),
    key: (x) => `${x.provider.id}:${x.id}`,
    filterKeys: ["provider.name", "name", "id"],
    sortBy: (a, b) => a.name.localeCompare(b.name),
    groupBy: groupOf,
    sortGroupsBy: (a, b) => {
      const aIndex = popularProviders.indexOf(a.category)
      const bIndex = popularProviders.indexOf(b.category)
      const aPopular = aIndex >= 0
      const bPopular = bIndex >= 0

      if (aPopular && !bPopular) return -1
      if (!aPopular && bPopular) return 1
      if (aPopular && bPopular) return aIndex - bIndex

      return groupName(a.category, a.items[0]).localeCompare(groupName(b.category, b.items[0]))
    },
  })

  return (
    <>
      <div class="settings-v2-tab-header settings-v2-tab-header--stacked">
        <div>
          <p class="settings-v2-page-kicker">Models &amp; keys</p>
          <h2 class="settings-v2-tab-title">{language.t("settings.models.title")}</h2>
          <p class="settings-v2-page-subtitle">Choose which models show up in the model picker.</p>
        </div>
        <div class="settings-v2-tab-search">
          <TextInputV2
            type="search"
            appearance="base"
            value={list.filter()}
            onInput={(event) => list.onInput(event.currentTarget.value)}
            placeholder={language.t("dialog.model.search.placeholder")}
            spellcheck={false}
            autocorrect="off"
            autocomplete="off"
            autocapitalize="off"
            aria-label={language.t("dialog.model.search.placeholder")}
          />
          <Show when={list.filter()}>
            <IconButtonV2
              type="button"
              variant="ghost-muted"
              size="small"
              class="settings-v2-tab-search-clear"
              icon={<IconV2 name="close" size="large" class="text-v2-icon-icon-muted" />}
              aria-label={language.t("common.clear")}
              onClick={() => list.clear()}
            />
          </Show>
        </div>
      </div>

      <div class="settings-v2-tab-body settings-v2-models">
        <Show
          when={!list.grouped.loading}
          fallback={
            <div class="settings-v2-models-skeleton" role="status" aria-live="polite">
              <span class="sr-only">
                {language.t("common.loading")}
                {language.t("common.loading.ellipsis")}
              </span>
              <div aria-hidden="true">
                <For each={[0, 1, 2, 3]}>{() => <div class="settings-v2-models-skeleton-row" />}</For>
              </div>
            </div>
          }
        >
          <Show
            when={list.flat().length > 0}
            fallback={
              <div class="settings-v2-models-status">
                <span>{language.t("dialog.model.empty")}</span>
                <Show when={list.filter()}>
                  <span class="settings-v2-models-status-filter">&quot;{list.filter()}&quot;</span>
                </Show>
              </div>
            }
          >
            <For each={list.grouped.latest}>
              {(group) => (
                <div class="settings-v2-section" data-component="settings-models-provider">
                  <div class="settings-v2-models-group-header">
                    <ProviderIcon
                      id={group.category}
                      width={PROVIDER_ICON_SIZE}
                      height={PROVIDER_ICON_SIZE}
                      class="settings-v2-models-provider-icon shrink-0"
                    />
                    <h3 class="settings-v2-section-title">{groupName(group.category, group.items[0])}</h3>
                  </div>
                  <SettingsListV2>
                    <For each={group.items}>
                      {(item) => {
                        const key = { providerID: item.provider.id, modelID: item.id }
                        return (
                          <SettingsRowV2
                            title={modelDisplayName(item)}
                            description={freeModelTrainingLabel(item) ?? ""}
                          >
                            <div>
                              <Switch
                                checked={models.visible(key)}
                                onChange={(checked) => {
                                  models.setVisibility(key, checked)
                                }}
                                hideLabel
                              >
                                {modelDisplayName(item)}
                              </Switch>
                            </div>
                          </SettingsRowV2>
                        )
                      }}
                    </For>
                  </SettingsListV2>
                </div>
              )}
            </For>
          </Show>
        </Show>
      </div>
    </>
  )
}
