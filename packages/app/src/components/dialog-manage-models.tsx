import { freeModelTrainingLabel } from "@vectordevai/core/free-model-choice"
import { ButtonV2 } from "@vectordevai/ui/v2/button-v2"
import { Dialog as DialogV2, DialogBody, DialogHeader, DialogTitleGroup } from "@vectordevai/ui/v2/dialog-v2"
import { Icon as IconV2 } from "@vectordevai/ui/v2/icon"
import { IconButtonV2 } from "@vectordevai/ui/v2/icon-button-v2"
import { TextInputV2 } from "@vectordevai/ui/v2/text-input-v2"
import { Switch as SwitchV2 } from "@vectordevai/ui/v2/switch-v2"
import { ProviderIcon } from "@vectordevai/ui/provider-icon"
import { For, Show, type Component } from "solid-js"
import { useLanguage } from "@/context/language"
import { SignatureManageModels } from "@/signature/composer/model-picker/manage"
import { useSignature } from "@/signature/flag"
import { brandProviderName, modelDisplayName } from "@/utils/provider-brand"
import { useManageModels, type ManagedModel } from "./manage-models-parts"
import { SettingsListV2 } from "./settings-v2/parts/list"
import { SettingsRowV2 } from "./settings-v2/parts/row"
import "./settings-v2/settings-v2.css"

const groupName = (_category: string, item: ManagedModel) => brandProviderName(item.provider.id, item.provider.name)

export const DialogManageModelsV2: Component = () => {
  const signature = useSignature()
  return (
    <Show when={signature()} fallback={<DialogManageModels />}>
      <SignatureManageModels />
    </Show>
  )
}

const DialogManageModels: Component = () => {
  const language = useLanguage()
  const manage = useManageModels()
  const list = manage.search

  return (
    <DialogV2 size="large" variant="settings" class="settings-v2-dialog">
      <DialogHeader hideClose={true} closeLabel={language.t("common.close")}>
        <DialogTitleGroup
          title={language.t("dialog.model.manage")}
          description={language.t("dialog.model.manage.description")}
        />
        <ButtonV2 variant="neutral" icon="plus" onClick={manage.connect}>
          {language.t("command.provider.connect")}
        </ButtonV2>
      </DialogHeader>
      <DialogBody class="flex min-h-0 flex-1 flex-col">
        <div class="px-4 pt-px pb-3">
          <div class="relative">
            <TextInputV2
              type="search"
              appearance="base"
              class="!w-full self-stretch"
              value={list.filter()}
              onInput={(event) => list.onInput(event.currentTarget.value)}
              placeholder={language.t("dialog.model.search.placeholder")}
              spellcheck={false}
              autocorrect="off"
              autocomplete="off"
              autocapitalize="off"
              autofocus
              aria-label={language.t("dialog.model.search.placeholder")}
            />
            <Show when={list.filter()}>
              <IconButtonV2
                type="button"
                variant="ghost-muted"
                size="small"
                class="settings-v2-tab-search-clear"
                icon={<IconV2 name="close" size="large" class="text-v2-icon-icon-muted" />}
                onClick={() => list.clear()}
                aria-label={language.t("common.clear")}
              />
            </Show>
          </div>
        </div>
        <div data-slot="manage-models-scroll" class="relative min-h-0 flex-1">
          <div class="settings-v2-panel settings-v2-models h-full px-4 pt-4 pb-4">
            <Show
              when={!list.grouped.loading}
              fallback={
                <div class="settings-v2-models-status">
                  {language.t("common.loading")}
                  {language.t("common.loading.ellipsis")}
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
                      <div class="settings-v2-models-group-header justify-between">
                        <div class="flex min-w-0 items-center gap-2">
                          <ProviderIcon id={group.category} width={16} height={16} class="ml-4 shrink-0" />
                          <h3 class="settings-v2-section-title">{groupName(group.category, group.items[0])}</h3>
                        </div>
                        <div>
                          <SwitchV2
                            class="mr-6"
                            checked={manage.groupVisible(group.category)}
                            onChange={(checked) => manage.setGroupVisibility(group.category, checked)}
                            hideLabel
                          >
                            {groupName(group.category, group.items[0])}
                          </SwitchV2>
                        </div>
                      </div>
                      <SettingsListV2>
                        <For each={group.items}>
                          {(item) => (
                            <SettingsRowV2
                              title={modelDisplayName(item)}
                              description={freeModelTrainingLabel(item) ?? ""}
                            >
                              <div>
                                <SwitchV2
                                  checked={manage.visible(item)}
                                  onChange={(checked) => manage.setModelVisibility(item, checked)}
                                  hideLabel
                                >
                                  {modelDisplayName(item)}
                                </SwitchV2>
                              </div>
                            </SettingsRowV2>
                          )}
                        </For>
                      </SettingsListV2>
                    </div>
                  )}
                </For>
              </Show>
            </Show>
          </div>
        </div>
      </DialogBody>
    </DialogV2>
  )
}
