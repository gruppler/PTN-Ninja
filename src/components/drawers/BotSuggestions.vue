<template>
  <q-expansion-item
    v-model="expanded"
    :class="['bot-suggestions', { animating }]"
    header-class="bg-accent sticky-header"
    expand-icon-class="fg-inherit"
  >
    <template v-slot:header>
      <!-- Bot selector in header when no bot selected -->
      <template v-if="!botID">
        <q-item-section avatar>
          <q-icon name="add" />
        </q-item-section>
        <q-item-section>
          <q-item-label>{{ $t("Select Engine") }}</q-item-label>
        </q-item-section>
        <q-item-section side>
          <q-btn
            @click.stop="removeBot"
            icon="close"
            :disable="isLastBot"
            dense
            round
            flat
          >
            <hint>{{ $t("Remove Engine") }}</hint>
          </q-btn>
        </q-item-section>
      </template>

      <!-- Bot info in header when bot is selected -->
      <template v-else>
        <q-item-section avatar>
          <q-btn
            @click.stop="selectActiveBot"
            :color="isActiveBot ? 'primary' : ''"
            :text-color="
              $store.state.ui.theme.accentDark ? 'textLight' : 'textDark'
            "
            style="margin-left: -4px"
            dense
            round
            glossy
          >
            <BotProgress
              v-if="!expanded && botState.isRunning"
              :is-running="botState.isRunning"
              :interactive="botState.isInteractiveEnabled"
              :icon="runningAnalysisIcon"
              :progress="botState.progress"
              class="no-pointer-events"
              no-btn
            />
            <q-icon v-else :name="botOption.icon" />
            <hint>{{ $t("Select Engine Results") }}</hint>
          </q-btn>
        </q-item-section>
        <q-item-section>
          <q-item-label>
            <BotName
              :name="botOption.isCustom ? botMeta.name : botOption.label"
              :version="botID === 'tei' ? '' : botMeta.version"
            />
          </q-item-label>
          <q-item-label
            v-if="botMeta.author && botID !== 'tei'"
            class="fg-inherit"
            caption
          >
            {{ botMeta.author }}
          </q-item-label>
          <!-- The connected engine, until it's saved as an engine of its own -->
          <q-item-label
            v-else-if="botID === 'tei' && botMeta.name"
            class="fg-inherit"
            caption
          >
            <BotName :name="botMeta.name" :version="botMeta.version" />
            <template v-if="botMeta.author">
              {{ $t("tei.by") }} {{ botMeta.author }}
            </template>
          </q-item-label>
        </q-item-section>
        <q-item-section class="fg-inherit" side>
          <div class="row no-wrap items-center q-gutter-x-sm">
            <!-- While collapsed, a sign that the section has an error -->
            <q-icon
              v-if="botState.error && !expanded"
              class="bot-error-icon"
              name="error"
              color="negative"
              size="sm"
            >
              <hint>{{ botState.error }}</hint>
            </q-icon>
            <q-btn
              v-if="hasBotSettings"
              class="bot-settings-btn"
              @click.stop="toggleBotSettings"
              @contextmenu.stop.prevent="$openSettings('analysis', 'engines')"
              icon="settings"
              :color="showBotSettings ? 'primary' : ''"
              dense
              round
              flat
            >
              <hint>{{ $t("Settings") }}</hint>
            </q-btn>
            <q-btn @click.stop icon="menu_vertical" dense round flat>
              <q-menu
                transition-show="none"
                transition-hide="none"
                auto-close
                square
              >
                <q-list>
                  <q-item
                    v-if="botID && botID !== 'tei' && !botMeta.noEditDialog"
                    clickable
                    @click="$router.push({ name: 'bot', params: { botID } })"
                  >
                    <q-item-section avatar>
                      <q-icon name="edit" />
                    </q-item-section>
                    <q-item-section>
                      <q-item-label>{{ $t("Edit") }}</q-item-label>
                    </q-item-section>
                  </q-item>
                  <q-item clickable @click="moveToTop" :disable="isFirst">
                    <q-item-section avatar>
                      <q-icon name="to_top" />
                    </q-item-section>
                    <q-item-section>
                      <q-item-label>{{ $t("Move to Top") }}</q-item-label>
                    </q-item-section>
                  </q-item>
                  <q-item clickable @click="moveUp" :disable="isFirst">
                    <q-item-section avatar>
                      <q-icon name="up" />
                    </q-item-section>
                    <q-item-section>
                      <q-item-label>{{ $t("Move Up") }}</q-item-label>
                    </q-item-section>
                  </q-item>
                  <q-item clickable @click="moveDown" :disable="isLast">
                    <q-item-section avatar>
                      <q-icon name="down" />
                    </q-item-section>
                    <q-item-section>
                      <q-item-label>{{ $t("Move Down") }}</q-item-label>
                    </q-item-section>
                  </q-item>
                  <q-item clickable @click="moveToBottom" :disable="isLast">
                    <q-item-section avatar>
                      <q-icon name="to_bottom" />
                    </q-item-section>
                    <q-item-section>
                      <q-item-label>{{ $t("Move to Bottom") }}</q-item-label>
                    </q-item-section>
                  </q-item>
                  <q-separator />
                  <q-item clickable @click="removeBot" :disable="isLastBot">
                    <q-item-section avatar>
                      <q-icon name="close" />
                    </q-item-section>
                    <q-item-section>
                      <q-item-label>{{ $t("Remove Engine") }}</q-item-label>
                    </q-item-section>
                  </q-item>
                </q-list>
              </q-menu>
            </q-btn>
          </div>
        </q-item-section>
      </template>
    </template>

    <!-- Bot Selector (when no bot selected) -->
    <q-select
      v-if="!botID"
      class="bg-ui"
      :value="null"
      :options="availableBots"
      :label="$tc('Engine')"
      behavior="menu"
      transition-show="none"
      transition-hide="none"
      emit-value
      map-options
      item-aligned
      filled
      @input="selectNewBot"
    >
      <template v-slot:option="scope">
        <q-item
          :option="scope.opt"
          :key="scope.opt.value"
          v-bind="scope.itemProps"
          v-on="scope.itemEvents"
        >
          <q-item-section class="fg-inherit" side>
            <q-icon :name="scope.opt.icon" class="fg-inherit" />
          </q-item-section>
          <q-item-section>
            <q-item-label>
              <BotName :name="scope.opt.name" :version="scope.opt.version" />
            </q-item-label>
            <q-item-label class="fg-inherit" caption>{{
              scope.opt.description
            }}</q-item-label>
          </q-item-section>
        </q-item>
      </template>
    </q-select>

    <!-- Bot Content (when bot is selected) -->
    <template v-if="botID && bot">
      <!-- What went wrong, until it works again or is dismissed -->
      <smooth-reflow>
        <q-item
          v-if="botState.error"
          class="bot-error bg-negative text-grey-1"
          dark
        >
          <q-item-section avatar>
            <q-icon name="error" />
          </q-item-section>
          <q-item-section>{{ botState.error }}</q-item-section>
          <q-item-section side>
            <div class="row no-wrap">
              <!-- The error as the engine gave it, for a bug report -->
              <q-btn
                v-if="botState.errorDetail"
                class="bot-error-copy"
                @click="copyErrorDetail"
                icon="copy"
                text-color="grey-1"
                dense
                flat
                round
              >
                <hint>{{ $t("Copy Error") }}</hint>
              </q-btn>
              <q-btn
                class="bot-error-dismiss"
                @click="bot.setState({ error: null, errorDetail: null })"
                icon="close"
                text-color="grey-1"
                dense
                flat
                round
              >
                <hint>{{ $t("Dismiss") }}</hint>
              </q-btn>
            </div>
          </q-item-section>
        </q-item>
      </smooth-reflow>
      <!-- Settings -->
      <smooth-reflow>
        <div v-if="showBotSettings" class="bg-panel-opaque">
          <!-- TEI Connection Settings -->
          <template v-if="botID === 'tei'">
            <!-- Address -->
            <q-input
              v-model="localBotSettings[botID].address"
              :label="$t('tei.address')"
              :prefix="bot.protocol"
              :dark="dark"
              filled
              :disable="botState.isConnected || botState.isConnecting"
              item-aligned
            >
              <template v-slot:after>
                <!-- Port -->
                <q-input
                  v-model.number="localBotSettings[botID].port"
                  :label="$t('tei.port')"
                  style="width: 9em"
                  type="number"
                  min="0"
                  max="65535"
                  step="1"
                  prefix=":"
                  :dark="dark"
                  filled
                  clearable
                  :disable="botState.isConnected || botState.isConnecting"
                />
              </template>
            </q-input>

            <!-- Use SSL -->
            <q-item
              tag="label"
              :disable="botState.isConnected || botState.isConnecting"
              :class="textClass"
              clickable
              v-ripple
            >
              <q-item-section>
                <q-item-label>{{ $t("tei.ssl") }}</q-item-label>
              </q-item-section>
              <q-item-section side>
                <q-toggle
                  v-model="localBotSettings[botID].ssl"
                  :dark="dark"
                  :disable="botState.isConnected || botState.isConnecting"
                />
              </q-item-section>
            </q-item>
          </template>

          <!-- Connect -->
          <q-btn
            v-if="botMeta.requiresConnect && !botState.isConnected"
            @click="bot.connect()"
            :loading="botState.isConnecting"
            icon="connect"
            :label="$t('tei.connect')"
            class="full-width"
            color="primary"
            stretch
          />

          <!-- Disconnect -->
          <q-btn
            v-if="botMeta.requiresConnect && botState.isConnected"
            @click="bot.disconnect()"
            icon="disconnect"
            :label="$t('tei.disconnect')"
            class="full-width"
            color="primary"
            stretch
          />

          <!-- Save Bot -->
          <q-btn
            v-if="botID === 'tei'"
            :to="{ name: 'bot-new' }"
            icon="engine"
            :label="$t('tei.Save Engine')"
            :disable="!botState.isConnected"
            class="full-width"
            color="primary"
            stretch
          />

          <!-- Search Limits -->
          <template v-if="limitTypes.length">
            <q-separator :dark="dark" />
            <q-item-label :class="textClass" header>{{
              $t("analysis.limit")
            }}</q-item-label>
          </template>

          <BotLimitInput
            v-for="type in limitTypes"
            :key="type.value"
            v-model.number="localBotSettings[botID][type.value]"
            :label="type.label"
            :hint="type.hint"
            :type="type.value"
            :min="type.min"
            :max="type.max"
            :step="type.step"
            :disable="
              botState.isRunning ||
              (localBotSettings[botID].limitTypes &&
                !localBotSettings[botID].limitTypes.includes(type.value))
            "
            :dark="dark"
            filled
            item-aligned
          >
            <template v-if="limitTypes.length > 1" v-slot:after>
              <q-toggle
                v-model="localBotSettings[botID].limitTypes"
                :val="type.value"
                :disable="
                  botState.isRunning ||
                  (localBotSettings[botID].limitTypes &&
                    localBotSettings[botID].limitTypes.includes(type.value) &&
                    localBotSettings[botID].limitTypes.length === 1)
                "
                :dark="dark"
              />
            </template>
          </BotLimitInput>

          <!-- Normalize Evaluation -->
          <q-item
            v-if="'normalizeEvaluation' in localBotSettings[botID]"
            tag="label"
            :class="textClass"
            clickable
            v-ripple
          >
            <q-item-section>
              <q-item-label>{{
                $t("analysis.normalizeEvaluation")
              }}</q-item-label>
            </q-item-section>
            <q-item-section side>
              <q-toggle
                key="botSettings"
                :dark="dark"
                v-model="localBotSettings[botID].normalizeEvaluation"
              />
            </q-item-section>
          </q-item>

          <!-- Auto-Mark Tinue (tinue-capable engines only) -->
          <q-item
            v-if="'autoMarkTinue' in localBotSettings[botID]"
            tag="label"
            :class="textClass"
            clickable
            v-ripple
          >
            <q-item-section>
              <q-item-label>{{ $t("analysis.autoMarkTinue") }}</q-item-label>
            </q-item-section>
            <q-item-section side>
              <q-toggle
                key="botSettings"
                :dark="dark"
                v-model="localBotSettings[botID].autoMarkTinue"
              />
            </q-item-section>
          </q-item>

          <!-- Find Non-Tak Tinuës (the Tinuë Solver only) -->
          <q-item
            v-if="'findNonTakTinue' in localBotSettings[botID]"
            tag="label"
            :class="textClass"
            clickable
            v-ripple
          >
            <q-item-section>
              <q-item-label>{{ $t("analysis.findNonTakTinue") }}</q-item-label>
              <q-item-label caption :class="textClass">{{
                $t("analysis.findNonTakTinue_hint")
              }}</q-item-label>
            </q-item-section>
            <q-item-section side>
              <q-toggle
                key="botSettings"
                :dark="dark"
                v-model="localBotSettings[botID].findNonTakTinue"
              />
            </q-item-section>
          </q-item>

          <smooth-reflow>
            <q-input
              v-if="
                localBotSettings[botID].normalizeEvaluation &&
                'sigma' in localBotSettings[botID]
              "
              type="number"
              v-model.number="localBotSettings[botID].sigma"
              :label="$t('analysis.sigma')"
              :min="1"
              :max="1e4"
              :rules="[(s) => s > 0]"
              :dark="dark"
              hide-bottom-space
              filled
              item-aligned
            />
          </smooth-reflow>
        </div>
      </smooth-reflow>

      <!-- Controls -->
      <div class="relative-position sticky-controls">
        <smooth-reflow>
          <!-- Connect -->
          <q-btn
            v-if="
              botMeta.requiresConnect &&
              !botState.isConnected &&
              !showBotSettings
            "
            @click="bot.connect()"
            :loading="botState.isConnecting"
            icon="connect"
            :label="$t('tei.connect')"
            class="full-width"
            color="primary"
            stretch
          />

          <!-- Other Bot Options (raw TEI + custom-saved bots; built-ins edit via dialog).
               For custom bots, botMeta.options contains only non-preset options
               (preset ones live in botMeta.presetOptions and are edited in the
               Edit Engine dialog). New options reported by the engine after save
               (e.g. a newly added MultiPV) land here so they can be applied. -->
          <div
            v-if="
              (botID === 'tei' || botMeta.isCustom) &&
              (!botMeta.requiresConnect || botState.isConnected) &&
              bot.hasOptions
            "
            class="bg-panel-opaque"
          >
            <q-separator :dark="dark" />

            <BotOptionInput
              v-for="(option, name) in botMeta.options"
              :key="name"
              v-model="botOptions[name]"
              :option="option"
              :name="name"
              :disable="botState.isRunning || botState.isInteractiveEnabled"
              @action="bot.sendAction"
              :dark="dark"
              filled
              item-aligned
            >
              <template v-if="option.type !== 'button'" v-slot:after>
                <q-btn
                  @click.stop.prevent
                  icon="menu_vertical"
                  :disable="botState.isRunning || botState.isInteractiveEnabled"
                  dense
                  round
                  flat
                >
                  <q-menu
                    transition-show="none"
                    transition-hide="none"
                    auto-close
                    square
                  >
                    <q-list>
                      <q-item
                        v-if="botMeta.isCustom"
                        clickable
                        @click="presetBotOption(name)"
                        :disable="
                          botOptions[name] === undefined ||
                          botOptions[name] === null
                        "
                      >
                        <q-item-section avatar>
                          <q-icon name="lock" />
                        </q-item-section>
                        <q-item-section>
                          <q-item-label>{{
                            $t("analysis.presetOption")
                          }}</q-item-label>
                        </q-item-section>
                      </q-item>
                      <q-item
                        clickable
                        @click="resetBotOption(name, option)"
                        :disable="isEqual(botOptions[name], option.default)"
                      >
                        <q-item-section avatar>
                          <q-icon name="undo" />
                        </q-item-section>
                        <q-item-section>
                          <q-item-label>{{ $t("Reset") }}</q-item-label>
                        </q-item-section>
                      </q-item>
                    </q-list>
                  </q-menu>
                </q-btn>
              </template>
            </BotOptionInput>

            <q-btn
              @click="setBotOptions"
              icon="apply"
              :label="$t('analysis.Apply Options')"
              :loading="botState.isReadying"
              class="full-width"
              color="primary"
              :flat="areBotOptionsApplied && botState.isReady"
              stretch
            />
          </div>

          <!-- Analysis Controls -->
          <q-btn-group
            v-if="!botMeta.requiresConnect || botState.isConnected"
            spread
            stretch
            class="analysis-controls-group"
          >
            <!-- Interactive Analysis -->
            <BotProgress
              v-if="botMeta.isInteractive"
              @click="toggleInteractiveAnalysis"
              :disable="!bot.isInteractiveAvailable"
              icon="int_analysis"
              :hint="$t('analysis.interactiveAnalysis')"
              :is-running="botState.isInteractiveEnabled"
              interactive
              color="primary"
            />
            <!-- Analyze Position -->
            <BotProgress
              @click="analyzePosition()"
              :disable="!bot.isAnalyzePositionAvailable"
              icon="board"
              :hint="$t('analysis.Analyze Position')"
              :is-running="botState.isAnalyzingPosition"
              :progress="botState.progress"
              color="primary"
            />
            <!-- Analyze Branch -->
            <BotProgress
              @click="analyzeBranch()"
              :disable="
                !bot.isAnalyzeGameAvailable && !botState.isAnalyzingBranch
              "
              icon="branch"
              :hint="$t('analysis.Analyze Branch')"
              :is-running="botState.isAnalyzingBranch"
              :progress="botState.progress"
              color="primary"
            />
            <!-- Analyze Game -->
            <BotProgress
              @click="analyzeGame()"
              :disable="
                !bot.isAnalyzeGameAvailable && !botState.isAnalyzingGame
              "
              icon="branches_all"
              :hint="$t('analysis.Analyze Game')"
              :is-running="botState.isAnalyzingGame"
              :progress="botState.progress"
              color="primary"
            />
          </q-btn-group>
        </smooth-reflow>

        <!-- Progress indicators for analysis -->
        <div
          class="shadow-2 row no-wrap justify-end q-pr-md bg-panel-opaque"
          style="height: 36px"
        >
          <div
            v-if="
              botState.isAnalyzingPosition ||
              botState.isAnalyzingGame ||
              botState.isAnalyzingBranch
            "
            class="full-width relative-position"
          >
            <q-btn
              v-if="botState.analyzingPly"
              @click.stop="goToAnalysisPly"
              :data-tps-after="botState.analyzingPly.tpsAfter"
              :data-ply-text="botState.analyzingPly.text"
              class="absolute-left q-py-none played-ply-btn"
              no-caps
              dense
              flat
            >
              <Linenum
                :linenum="botState.analyzingPly.linenum"
                no-branch
                :class="textClass"
              />
              <PlyChip
                :ply="botState.analyzingPly"
                class="no-pointer-events q-ma-none"
                no-branches
                no-result
                :done="botState.tps === botState.analyzingPly.tpsAfter"
              />
            </q-btn>
          </div>
          <div
            v-else-if="displayedPlyInfo || isInteractive"
            class="full-width relative-position"
          >
            <div class="absolute-left row no-wrap items-center played-ply-wrap">
              <q-btn
                v-if="displayedPlyInfo"
                @click.stop="goToDisplayedPly"
                :data-tps-after="displayedPlyInfo.ply.tpsAfter"
                :data-ply-text="displayedPlyInfo.ply.text"
                class="q-py-none played-ply-btn"
                no-caps
                dense
                flat
              >
                <Linenum
                  :linenum="displayedPlyInfo.ply.linenum"
                  no-branch
                  :class="textClass"
                />
                <PlyChip
                  :ply="displayedPlyInfo.ply"
                  class="no-pointer-events q-ma-none"
                  no-branches
                  no-result
                  :done="displayedPlyInfo.done"
                />
              </q-btn>
              <q-btn
                v-if="isInteractive"
                @click.stop="toggleInteractiveLock"
                :icon="isInteractiveLocked ? 'lock' : 'lock_open'"
                :color="isInteractiveLocked ? 'primary' : textColor"
                class="q-ml-xs"
                dense
                flat
                round
                :disable="!canLockInteractive"
              >
                <hint>
                  {{
                    isInteractiveLocked
                      ? $t("Unlock Position")
                      : $t("Lock Position")
                  }}
                  <template v-if="lockedQueueLength">
                    <br />{{ $tc("n_queuedMoves", lockedQueueLength) }}
                  </template>
                </hint>
              </q-btn>
            </div>
          </div>

          <div
            v-if="botState.time !== null || botState.nps !== null"
            class="text-caption text-no-wrap text-right column justify-center q-px-sm"
            :class="textClass"
            style="line-height: 1.1em"
          >
            <div v-if="botState.time !== null">
              {{ $n((botState.time || 0) / 1e3, "n0") }}
              {{ $t("analysis.secondsUnit") }}
            </div>
            <div v-if="botState.nps !== null && !botMeta.hideNps">
              {{ npsText }}
              {{ $t(npsLabel) }}
            </div>
          </div>

          <q-btn
            @click.stop="enableLogging = !enableLogging"
            icon="logs"
            :color="enableLogging ? 'primary' : textColor"
            stretch
            dense
            flat
          >
            <hint>{{ $t("analysis.logMessages") }}</hint>
          </q-btn>
        </div>

        <!-- Log -->
        <q-slide-transition>
          <recess v-if="enableLogging">
            <q-virtual-scroll
              ref="botLog"
              class="bot-log text-selectable bg-ui q-px-sm"
              :items="botLog"
              :virtual-scroll-item-size="16.8"
              :virtual-scroll-slice-ratio-before="0.5"
              :virtual-scroll-slice-ratio-after="0.5"
            >
              <template v-slot="{ item }">
                <div
                  class="log-message"
                  :class="{ sent: !item.received, received: item.received }"
                >
                  {{ item.message }}
                </div>
              </template>
            </q-virtual-scroll>
            <q-btn-group spread stretch>
              <q-btn @click="saveLog" icon="save" color="ui">
                <hint>{{ $t("analysis.logSave") }}</hint>
              </q-btn>
              <q-btn
                @click="toggleLogScroll"
                :icon="autoScrollLog ? 'pause' : 'play'"
                color="ui"
              >
                <hint>{{
                  autoScrollLog
                    ? $t("analysis.logPause")
                    : $t("analysis.logResume")
                }}</hint>
              </q-btn>
              <q-btn @click="clearLog" icon="delete" color="ui">
                <hint>{{ $t("analysis.logClear") }}</hint>
              </q-btn>
            </q-btn-group>
          </recess>
        </q-slide-transition>

        <q-inner-loading
          :showing="
            bot &&
            (botState.isConnected || !botMeta.requiresConnect) &&
            !botState.isTeiOk &&
            !botState.isReady
          "
          :dark="dark"
          :color="textColor"
        />
      </div>

      <!-- Unsaved Results -->
      <div class="results-section">
        <smooth-reflow>
          <q-item
            v-if="tinueOriginPly"
            @click="goToOrigin"
            :class="[textClass, 'bg-panel-opaque', 'tinue-verdict']"
            clickable
            v-ripple
          >
            <q-item-section side>
              <q-item-label>{{ tinueOriginLabel }}</q-item-label>
            </q-item-section>
            <q-item-section>
              <span class="origin-move small">
                <span class="origin-move-number">
                  {{ tinueOriginPly.linenum.number }}.
                </span>
                <PlyChip
                  :ply="tinueOriginPly"
                  :done="!!tinueOrigin.plyIsDone"
                  no-branches
                  no-click
                />
              </span>
            </q-item-section>
          </q-item>
          <q-btn
            v-else-if="canFindOrigin"
            @click="findTinueOrigin"
            :loading="botState.tinueOrigin && botState.tinueOrigin.searching"
            :disable="botState.isRunning"
            :label="$t('analysis.findOrigin')"
            :class="['full-width', textClass, 'bg-panel-opaque']"
            flat
          />
        </smooth-reflow>

        <template v-if="displayedSuggestions.length">
          <BotAnalysisItem
            v-for="(suggestion, i) in displayedSuggestions"
            :key="'unsaved-' + i"
            :suggestion="suggestion"
            :bot-id="botID"
            :prev-suggestion="i > 0 ? displayedSuggestions[i - 1] : null"
            :fixed-height="!showFullPVs"
            :engine-key="suggestionEngineKey"
            :pv-index="i"
            :show-continuation="showContinuation"
            expandable
          />

          <AnalysisItemPlaceholder
            v-for="i in missingSuggestionPlaceholders"
            :key="'placeholder-missing-' + i"
            :show-continuation="showContinuation"
            static
          />
        </template>
        <template v-else>
          <!-- Fill remaining space with placeholders when fewer than average -->
          <template v-if="isAnalyzingLive">
            <AnalysisItemPlaceholder
              v-for="i in placeholderRows"
              :key="'placeholder-' + i"
              :show-continuation="showContinuation"
            />
          </template>
          <div v-else class="relative-position">
            <AnalysisItemPlaceholder
              v-for="i in placeholderRows"
              :key="'static-placeholder-' + i"
              :show-continuation="showContinuation"
              static
            />
            <q-item
              class="flex-center absolute-center full-width"
              :class="textClass"
            >
              <q-item-section v-if="tinueVerdict" class="text-center">
                <q-item-label>
                  <strong>{{ tinueVerdictText.label }}</strong>
                </q-item-label>
                <q-item-label class="fg-inherit" caption>
                  {{ tinueVerdictText.detail }}
                </q-item-label>
              </q-item-section>
              <template v-else>
                {{ $t(isGameEnd ? "analysis.gameOver" : "analysis.noResults") }}
              </template>
            </q-item>
          </div>
        </template>

        <!-- Bot Action Buttons -->
        <q-btn-group
          :class="textClass"
          class="sticky-actions bg-panel-opaque"
          spread
          stretch
        >
          <q-btn icon="save_move" spread stretch>
            <hint>{{ $t("Save") }}</hint>
            <q-menu
              transition-show="none"
              transition-hide="none"
              auto-close
              square
            >
              <q-list>
                <q-item
                  clickable
                  @click="saveCurrentPositionToNotes"
                  :disable="!suggestions.length"
                >
                  <q-item-section avatar>
                    <q-icon name="save" />
                  </q-item-section>
                  <q-item-section>
                    <q-item-label>
                      {{ $t("Save Current Position") }}
                    </q-item-label>
                  </q-item-section>
                </q-item>
                <q-item
                  clickable
                  @click="saveAllResultsToNotes"
                  :disable="!hasResults"
                >
                  <q-item-section avatar>
                    <q-icon name="save_all" />
                  </q-item-section>
                  <q-item-section>
                    <q-item-label>{{ $t("Save All") }}</q-item-label>
                  </q-item-section>
                </q-item>
              </q-list>
            </q-menu>
          </q-btn>

          <q-btn icon="delete" spread stretch>
            <hint>{{ $t("Delete") }}</hint>
            <q-menu
              transition-show="none"
              transition-hide="none"
              auto-close
              square
            >
              <q-list>
                <q-item
                  clickable
                  @click="clearCurrentPositionResults"
                  :disable="!suggestions.length"
                >
                  <q-item-section avatar>
                    <q-icon name="delete_outline" />
                  </q-item-section>
                  <q-item-section>
                    <q-item-label>
                      {{ $t("analysis.Clear Positions Unsaved Results") }}
                    </q-item-label>
                  </q-item-section>
                </q-item>

                <q-item
                  clickable
                  @click="clearUnsavedResults"
                  :disable="!hasResults"
                >
                  <q-item-section avatar>
                    <q-icon name="delete_all_outline" />
                  </q-item-section>
                  <q-item-section>
                    <q-item-label>{{
                      $t("analysis.Clear Engines Unsaved Results")
                    }}</q-item-label>
                  </q-item-section>
                </q-item>

                <q-separator />

                <q-item
                  clickable
                  @click="deleteCurrentPositionSavedResults"
                  :disable="!hasCurrentSavedResults"
                >
                  <q-item-section avatar>
                    <q-icon name="delete" />
                  </q-item-section>
                  <q-item-section>
                    <q-item-label>{{
                      $t("analysis.Delete Positions Saved Results")
                    }}</q-item-label>
                  </q-item-section>
                </q-item>

                <q-item
                  clickable
                  @click="deleteSavedResults"
                  :disable="!hasSavedResults"
                >
                  <q-item-section avatar>
                    <q-icon name="delete_all" />
                  </q-item-section>
                  <q-item-section>
                    <q-item-label>{{
                      $t("analysis.Delete Engines Saved Results")
                    }}</q-item-label>
                  </q-item-section>
                </q-item>
              </q-list>
            </q-menu>
          </q-btn>
        </q-btn-group>
      </div>
    </template>
  </q-expansion-item>
</template>

<script>
import BotAnalysisItem from "../analysis/BotAnalysisItem";
import AnalysisItemPlaceholder from "../analysis/AnalysisItemPlaceholder";
import BotLimitInput from "../analysis/BotLimitInput";
import BotName from "../analysis/BotName";
import BotOptionInput from "../analysis/BotOptionInput";
import BotProgress from "../analysis/BotProgress";
import Linenum from "../PTN/Linenum.vue";
import PlyChip from "../PTN/Ply.vue";
import { bots } from "../../bots";
import { formatCount, NPS_LABELS } from "../../utilities";
import { cloneDeep, isEmpty, isEqual } from "lodash";
import { exportFile } from "quasar";

import renderWhileShown from "../../mixins/renderWhileShown";

export default {
  name: "BotSuggestions",
  mixins: [
    renderWhileShown(({ $store: { state } }) =>
      Boolean(state.ui.showText && state.ui.textTab === "engines")
    ),
  ],
  components: {
    BotAnalysisItem,
    AnalysisItemPlaceholder,
    BotLimitInput,
    BotName,
    BotOptionInput,
    BotProgress,
    Linenum,
    PlyChip,
  },
  props: {
    botId: {
      type: String,
      default: null,
    },
    index: {
      type: Number,
      required: true,
    },
    isLastBot: {
      type: Boolean,
      default: false,
    },
    isFirst: {
      type: Boolean,
      default: false,
    },
    isLast: {
      type: Boolean,
      default: false,
    },
    autoOpenSettings: {
      type: Boolean,
      default: false,
    },
  },
  data() {
    return {
      showBotSettings: false,
      localBotSettings: cloneDeep(this.$store.state.analysis.botSettings),
      botOptions: {},
      autoScrollLog: true,
      prevSuggestionsCount: 1,
      animating: false,
    };
  },
  computed: {
    expanded: {
      get() {
        // Default to expanded (true) if not set.
        // Key by bot ID so two instances of the same engine collapse independently.
        const key = this.botId != null ? this.botId : "";
        return this.$store.state.analysis.collapsedBots[key] !== true;
      },
      set(value) {
        this.$store.dispatch("analysis/SET_BOT_COLLAPSED", {
          botName: this.botId,
          collapsed: !value,
        });
      },
    },
    dark() {
      return this.$store.state.ui.theme.panelDark;
    },
    textColor() {
      return this.dark ? "textLight" : "textDark";
    },
    textClass() {
      return "text-" + this.textColor;
    },
    botID() {
      return this.botId;
    },
    botList() {
      return this.$store.state.analysis.botList;
    },
    activeBots() {
      return this.$store.state.analysis.activeBots || [];
    },
    availableBots() {
      // Filter out bots that are already added (except the current one)
      return this.botList.filter(
        (b) => !this.activeBots.includes(b.value) || b.value === this.botID
      );
    },
    botOption() {
      return this.botList.find((b) => b.value === this.botID) || {};
    },
    bot() {
      return this.botID ? bots[this.botID] : null;
    },
    botLog() {
      if (!this.botID) return [];
      return this.$store.state.analysis.botLogs[this.botID] || [];
    },
    botMeta() {
      if (!this.botID) return {};
      return this.$store.state.analysis.botMetas[this.botID] || {};
    },
    botState() {
      if (!this.botID) return {};
      return this.$store.state.analysis.botStates[this.botID] || {};
    },
    runningAnalysisIcon() {
      if (!this.botState || this.botState.isInteractiveEnabled) {
        return null;
      }
      if (this.botState.isAnalyzingPosition) {
        return "board";
      }
      if (this.botState.isAnalyzingBranch) {
        return "branch";
      }
      if (this.botState.isAnalyzingGame) {
        return "branches_all";
      }
      return this.botOption.icon || null;
    },
    positions() {
      if (!this.botID) return {};
      return this.$store.state.analysis.botPositions[this.botID] || {};
    },
    game() {
      return this.$store.state.game;
    },
    tps() {
      return this.game.position.tps;
    },
    nextPlayedPly() {
      // Get the next ply that was actually played (after current position)
      const currentPly = this.game.position.ply;
      const branchPlies = this.game.ptn.branchPlies;
      // At starting position (plyIndex 0), return the first ply
      if (
        this.game.position.plyIndex === 0 &&
        !this.game.position.plyIsDone &&
        branchPlies.length > 0
      ) {
        return branchPlies[0];
      }
      if (!currentPly) return null;
      const currentIndex = currentPly.index;
      // If ply is done, show the next ply; if not done, show the current ply
      const targetIndex = this.game.position.plyIsDone
        ? currentIndex + 1
        : currentIndex;
      return branchPlies.find((p) => p.index === targetIndex) || null;
    },
    isInteractive() {
      return !!(this.botState && this.botState.isInteractiveEnabled);
    },
    isInteractiveLocked() {
      return !!(this.botState && this.botState.lockedTPS);
    },
    lockedQueueLength() {
      return (this.botState.lockedQueue || []).length;
    },
    lockedPly() {
      if (!this.isInteractiveLocked) return null;
      const plyID = this.botState.lockedPlyID;
      if (plyID == null) return null;
      return this.allPlies[plyID] || null;
    },
    displayedPlyInfo() {
      // While locked interactively, show the locked ply
      if (this.isInteractiveLocked && this.lockedPly) {
        return {
          ply: this.lockedPly,
          done: !!this.botState.lockedPlyIsDone,
        };
      }
      // Otherwise prefer the next played ply (shown as undone)
      if (this.nextPlayedPly) {
        return { ply: this.nextPlayedPly, done: false };
      }
      // Fallback to the current ply as done (e.g. live analysis at last ply)
      const currentPly = this.game.position.ply;
      if (currentPly && this.game.position.plyIsDone) {
        return { ply: currentPly, done: true };
      }
      return null;
    },
    canLockInteractive() {
      // Can only lock if there's a valid ply to lock (boardPly exists with an ID)
      const boardPly = this.game.position.boardPly;
      return !!(boardPly && boardPly.id != null);
    },
    allPlies() {
      return this.game.ptn.allPlies;
    },
    isGameEnd() {
      return (
        this.game.position.isGameEnd && !this.game.position.isGameEndDefault
      );
    },
    hasResults() {
      return !isEmpty(this.positions);
    },
    // Saved results are stored under the engine's label
    hasCurrentSavedResults() {
      return (
        !!this.bot &&
        this.$store.getters["game/suggestions"](this.tps).some(
          (s) => s.botName === this.bot.label
        )
      );
    },
    hasSavedResults() {
      const names = this.$store.getters["analysis/savedBotNamesWithResults"];
      return !!this.bot && !!names && names.has(this.bot.label);
    },
    suggestions() {
      // Return all bot suggestions without filtering duplicates
      return this.positions[this.tps] || [];
    },
    displayedSuggestions() {
      return this.suggestions.slice(0, 8);
    },
    isAnalyzingLive() {
      return (
        this.botState &&
        (this.botState.isAnalyzingPosition ||
          this.botState.isAnalyzingGame ||
          this.botState.isAnalyzingBranch ||
          this.botState.isInteractiveEnabled ||
          this.botState.isRunning)
      );
    },
    configuredMultiPvCount() {
      const optionSources = [
        this.botOptions,
        this.localBotSettings[this.botID]?.options,
        this.$store.state.analysis.botSettings[this.botID]?.options,
        this.bot?.settings?.options,
      ];
      for (const options of optionSources) {
        if (options) {
          for (const [key, value] of Object.entries(options)) {
            if (key.toLowerCase() === "multipv") {
              const numValue = Number(value);
              if (!isNaN(numValue) && numValue > 0) {
                return Math.min(8, Math.max(1, numValue));
              }
            }
          }
        }
      }

      const metaOptionSources = [
        this.$store.state.analysis.customBots[this.botID]?.meta?.presetOptions,
        this.$store.state.analysis.botMetas[this.botID]?.presetOptions,
        this.$store.state.analysis.botMetas[this.botID]?.options,
        this.bot?.meta?.presetOptions,
        this.bot?.meta?.options,
      ];
      for (const options of metaOptionSources) {
        if (options) {
          for (const [key, option] of Object.entries(options)) {
            if (key.toLowerCase() === "multipv") {
              const val = option?.value ?? option?.default;
              const numValue = Number(val);
              if (!isNaN(numValue) && numValue > 0) {
                return Math.min(8, Math.max(1, numValue));
              }
            }
          }
        }
      }

      return null;
    },
    // How many rows the suggestion area occupies when it isn't full: while a
    // search runs, when one ends with nothing, and as filler under a short
    // result list. All three read this one number, so a position moving
    // between those states doesn't resize the panel.
    placeholderRows() {
      const base =
        this.configuredMultiPvCount !== null
          ? this.configuredMultiPvCount
          : this.modeResultsCount;
      // Branch/game analysis holds the height of the previous position's
      // results, so a sweep doesn't make the panel jump per position.
      if (
        this.botState &&
        (this.botState.isAnalyzingGame || this.botState.isAnalyzingBranch)
      ) {
        return Math.min(8, Math.max(base, this.prevSuggestionsCount || 1));
      }
      return Math.min(8, Math.max(1, base));
    },
    missingSuggestionPlaceholders() {
      if (!this.displayedSuggestions.length) {
        return 0;
      }

      return Math.max(
        0,
        this.placeholderRows - this.displayedSuggestions.length
      );
    },
    modeResultsCount() {
      // Find the mode (most repeated number) of results across positions with results for this bot
      const positionArrays = Object.values(this.positions).filter(
        (arr) => arr.length > 0
      );
      if (positionArrays.length) {
        const counts = {};
        for (const arr of positionArrays) {
          counts[arr.length] = (counts[arr.length] || 0) + 1;
        }
        let mode = 1;
        let maxFreq = 0;
        for (const [value, freq] of Object.entries(counts)) {
          if (freq > maxFreq) {
            maxFreq = freq;
            mode = parseInt(value, 10);
          }
        }
        return Math.min(8, Math.max(this.configuredMultiPvCount || 1, mode));
      }
      // If no results yet, fallback to configured MultiPV if available
      if (this.configuredMultiPvCount !== null) {
        return this.configuredMultiPvCount;
      }
      return 1;
    },
    isActiveBot() {
      return (
        this.$store.state.analysis.analysisSource === "engines" &&
        this.botID === this.$store.state.analysis.botID &&
        !this.$store.state.analysis.preferSavedResults
      );
    },
    showFullPVs() {
      return this.$store.state.analysis.showFullPVs;
    },
    showContinuation() {
      return this.$store.state.analysis.showContinuation;
    },
    enableLogging: {
      get() {
        return this.localBotSettings[this.botID]?.enableLogging || false;
      },
      set(value) {
        this.$set(this.localBotSettings[this.botID], "enableLogging", value);
      },
    },
    insertEvalMarks() {
      return this.$store.state.analysis.insertEvalMarks;
    },
    // Only engines that expose an origin trace declare `tinueOrigin`, and
    // only a position with a proven tinue has an origin to trace.
    canFindOrigin() {
      return !!(
        this.botState &&
        "tinueOrigin" in this.botState &&
        this.displayedSuggestions.length
      );
    },
    // The located origin, shown in place of the button. Null while there
    // is nothing to show, which is also what brings the button back.
    // Looked up by board position: one walk proves the whole span from the
    // origin forward, so stepping along that line keeps showing the same
    // origin without re-running anything, and stepping off it shows none.
    tinueOrigin() {
      const origins = this.botState && this.botState.tinueOrigins;
      return (origins && origins[this.tps]) || null;
    },
    // The ply *output* — components bind to outputs, and PlyChip expects
    // one. The Ply instance the walk used lives on the Game and stays out
    // of the view layer.
    //
    // The recorded id is re-checked against the position it was recorded
    // for: ply ids are per-game, so an entry made before a game switch
    // would otherwise resolve to whatever ply now holds that id.
    tinueOriginPly() {
      const origin = this.tinueOrigin;
      if (!origin) {
        return null;
      }
      const plies = this.game.ptn && this.game.ptn.allPlies;
      const ply = (plies && plies[origin.plyID]) || null;
      return ply && ply.tpsBefore === origin.plyTps ? ply : null;
    },
    // "at least" when the walk stopped on an unresolved position: what was
    // confirmed still holds, the origin is simply no later than this.
    tinueOriginLabel() {
      const origin = this.tinueOrigin;
      return origin && origin.status === "unknown"
        ? this.$t("analysis.originAtLeast")
        : this.$t("analysis.origin");
    },
    // A tinue search that proved nothing. Present only for engines that
    // report a verdict (the tinue solver), and only when the answer was
    // "none" — a found tinue speaks for itself through the suggestions.
    // Gated on the TPS it was reached from, like `tinueOrigin`: "no tinuë
    // here" is a claim about one position, and navigating away leaves it
    // asserting something about a board that is no longer on screen.
    tinueVerdict() {
      const verdict = this.botState && this.botState.tinueVerdict;
      if (!verdict || verdict.tinue || verdict.tps !== this.tps) {
        return null;
      }
      return verdict;
    },
    // Split into a bold lead and a caption so the verdict reads at a
    // glance and the qualification sits underneath it.
    tinueVerdictText() {
      const verdict = this.tinueVerdict;
      if (!verdict) {
        return { label: "", detail: "" };
      }
      // A lost position outranks both of the others: the side to move having
      // no tinuë is true there and reads as though the position were fine.
      if (verdict.lostIn) {
        return {
          label: this.$t("analysis.tinueLost"),
          detail: this.$tc("analysis.tinueLost_detail", verdict.lostIn),
        };
      }
      if (verdict.aborted) {
        return {
          label: this.$t("analysis.tinueSearchIncomplete"),
          detail: this.$t("analysis.tinueSearchIncomplete_detail", {
            plies: verdict.searchedPlies || "?",
          }),
        };
      }
      // "full" scope has ruled out every move, so it can say "no tinue"
      // outright. Tak-chain scope has only ruled out tak chains.
      const key = verdict.scope === "full" ? "noTinue" : "noTakChainTinue";
      return {
        label: this.$t(`analysis.${key}`),
        detail: this.$t(`analysis.${key}_detail`),
      };
    },
    // Whether the settings panel has anything to show for this engine
    hasBotSettings() {
      const settings = this.localBotSettings[this.botID] || {};
      return (
        this.botID === "tei" ||
        Boolean(this.botMeta.requiresConnect) ||
        this.limitTypes.length > 0 ||
        ["normalizeEvaluation", "autoMarkTinue", "findNonTakTinue"].some(
          (key) => key in settings
        )
      );
    },
    limitTypes() {
      const types = [];
      if (this.bot && this.botMeta.limitTypes) {
        if ("depth" in this.botMeta.limitTypes) {
          types.push({
            label: this.$t("analysis.Depth"),
            value: "depth",
            ...this.botMeta.limitTypes.depth,
          });
        }
        if ("nodes" in this.botMeta.limitTypes) {
          types.push({
            label: this.$t("analysis.Nodes"),
            value: "nodes",
            hint:
              this.botMeta.softNodesCap > 1
                ? this.$t("analysis.nodesSoftHint")
                : undefined,
            ...this.botMeta.limitTypes.nodes,
          });
        }
        if ("movetime" in this.botMeta.limitTypes) {
          types.push({
            label: this.$t("analysis.movetime"),
            value: "movetime",
            ...this.botMeta.limitTypes.movetime,
          });
        }
      }
      return types;
    },
    // Nodes per second, scaled to its size (842 N/s, 267 kN/s, 1.40 MN/s)
    scaledNps() {
      return formatCount(this.botState.nps || 0);
    },
    npsText() {
      return this.scaledNps.text;
    },
    npsLabel() {
      return NPS_LABELS[this.scaledNps.tier];
    },
    areBotOptionsApplied() {
      return this.bot && isEqual(this.botOptions, this.bot.getOptions());
    },
    botName() {
      return this.botMeta.name || this.bot?.label || null;
    },
    suggestionEngineKey() {
      return this.botName != null ? this.botName : this.botID || "";
    },
  },
  methods: {
    copyErrorDetail() {
      this.$store.dispatch("ui/COPY", { text: this.botState.errorDetail });
    },
    findTinueOrigin() {
      // Pass the id only. Resolving it to a Ply instance is the bot's job,
      // via $game — components bind to the reactive output objects, which
      // is exactly what those outputs exist for.
      // The walk must start from the ply whose tpsBefore *is* the current
      // board position, which is the next ply once the current one is
      // done. Starting from position.ply instead traces from a position
      // one ply earlier, and the result then keys to a TPS that never
      // matches the drawer's, so nothing renders.
      const position = this.game.position;
      const ply = position.plyIsDone ? position.nextPly : position.ply;
      if (ply && this.bot.findOrigin) {
        this.bot.findOrigin(ply.id);
      }
    },
    goToOrigin() {
      const origin = this.tinueOrigin;
      if (origin) {
        // Land on the side of the ply the chip is showing: a played move
        // puts the board after it, an unplayed one before it.
        this.$store.dispatch("game/GO_TO_PLY", {
          plyID: origin.plyID,
          isDone: !!origin.plyIsDone,
        });
      }
    },
    selectNewBot(value) {
      this.$emit("select", { index: this.index, botId: value });
    },
    selectActiveBot() {
      this.$store.dispatch("analysis/SELECT_ENGINE", this.botID);
    },
    removeBot() {
      this.$emit("remove", this.index);
    },
    moveUp() {
      this.$emit("move-up", this.index);
    },
    moveDown() {
      this.$emit("move-down", this.index);
    },
    moveToTop() {
      this.$emit("move-to-top", this.index);
    },
    moveToBottom() {
      this.$emit("move-to-bottom", this.index);
    },
    toggleBotSettings() {
      this.showBotSettings = !this.showBotSettings;
      if (this.showBotSettings) {
        this.expanded = true;
      }
    },
    async setBotOptions() {
      const settings = cloneDeep(this.localBotSettings);
      settings[this.botID].options = Object.assign(
        settings[this.botID].options || {},
        this.botOptions
      );
      await this.$store.dispatch("analysis/SET", ["botSettings", settings]);
      this.bot.applyOptions();
    },
    isEqual,
    resetBotOption(name, option) {
      if ("default" in option) {
        this.$set(this.botOptions, name, option.default);
      } else {
        this.$delete(this.botOptions, name);
      }
    },
    async presetBotOption(name) {
      const value = this.botOptions[name];
      const isApplied = isEqual(value, this.bot.getOptions()[name]);
      const success = await this.$store.dispatch(
        "analysis/SET_BOT_OPTION_PRESET",
        { botID: this.botID, name, value }
      );
      // Re-apply if the engine is already initialized with a different value,
      // or initialize it if this was the last option awaiting a choice.
      if (
        success &&
        (this.botState.isReady ? !isApplied : !this.bot.hasOptions)
      ) {
        this.bot.applyOptions();
      }
    },
    saveLog() {
      const file = new File(
        [
          this.botLog
            .map((l) => `${l.received ? "<<" : ">>"} ${l.message}`)
            .join("\n"),
        ],
        `${this.bot.label}_${new Date().toISOString()}.txt`,
        {
          type: "text/plain",
        }
      );
      exportFile(file.name, file);
    },
    scrollLog() {
      if (this.$refs.botLog && this.localBotSettings[this.botID].log) {
        this.$refs.botLog.scrollTo(this.botLog.length, "end-force");
      }
    },
    toggleLogScroll() {
      if ((this.autoScrollLog = !this.autoScrollLog)) {
        this.scrollLog();
      }
    },
    clearLog() {
      this.bot.clearLog();
      this.autoScrollLog = true;
    },
    saveAllResultsToNotes() {
      this.bot.saveEvalComments();
    },
    saveCurrentPositionToNotes() {
      if (!this.bot) {
        return;
      }
      this.bot.saveEvalComments(this.tps);
    },
    clearUnsavedResults() {
      if (!this.hasResults) {
        return;
      }
      const before = cloneDeep(this.positions);
      this.bot.clearResults();
      this.notifyUndo({
        icon: "delete_all_outline",
        message: this.$t("success.resultsCleared"),
        handler: () => {
          this.$store.commit("analysis/SET_BOT_POSITIONS", {
            botID: this.botID,
            positions: before,
          });
        },
      });
    },
    deleteCurrentPositionSavedResults() {
      if (!this.hasCurrentSavedResults) {
        return;
      }
      this.$store.dispatch("game/REMOVE_POSITION_BOT_ANALYSIS_NOTES", {
        tps: this.tps,
        botName: this.bot.label,
      });
      this.notifyUndo({
        icon: "delete",
        message: this.$t("success.resultsDeleted"),
        handler: () => {
          this.$store.dispatch("game/UNDO");
        },
      });
    },
    deleteSavedResults() {
      if (!this.hasSavedResults) {
        return;
      }
      this.$store.dispatch("game/REMOVE_BOT_ANALYSIS_NOTES", this.bot.label);
      if (this.$store.state.analysis.analysisSource === "saved") {
        this.$store.dispatch("analysis/SYNC_SAVED_ENGINE");
      }
      this.notifyUndo({
        icon: "delete_all",
        message: this.$t("success.resultsDeleted"),
        handler: () => {
          this.$store.dispatch("game/UNDO");
        },
      });
    },
    clearCurrentPositionResults() {
      if (!this.hasResults || !this.suggestions.length) {
        return;
      }
      const tps = this.tps;
      const before = cloneDeep(this.positions[tps]);
      this.$store.commit("analysis/DELETE_BOT_POSITION", {
        botID: this.botID,
        tps: this.tps,
      });
      this.notifyUndo({
        icon: "delete",
        message: this.$t("success.resultsCleared"),
        handler: () => {
          if (before) {
            this.$store.commit("analysis/SET_BOT_POSITION", {
              botID: this.botID,
              tps,
              suggestions: before,
            });
          }
        },
      });
    },
    goToAnalysisPly() {
      if (this.bot && this.botState.analyzingPly) {
        // Select this bot in the toolbar
        this.bot.selectInToolbar();
        this.$store.dispatch("game/GO_TO_PLY", {
          plyID: this.botState.analyzingPly.id,
          isDone: this.botState.tps === this.botState.analyzingPly.tpsAfter,
        });
      }
    },
    goToDisplayedPly() {
      if (!this.bot || !this.displayedPlyInfo) {
        return;
      }
      const { ply } = this.displayedPlyInfo;
      // Select this bot in the toolbar
      this.bot.selectInToolbar();
      // For a locked ply, honor its stored plyIsDone so the user jumps to the
      // exact analyzed position. For other cases (nextPlayedPly or current
      // ply shown as done), navigate with isDone=true to land on the ply.
      const isDone = this.isInteractiveLocked
        ? !!this.botState.lockedPlyIsDone
        : true;
      this.$store.dispatch("game/GO_TO_PLY", { plyID: ply.id, isDone });
    },
    toggleInteractiveLock() {
      if (this.bot && this.bot.toggleInteractiveLock) {
        this.bot.toggleInteractiveLock();
      }
    },
    analyzePosition() {
      try {
        if (!this.botState.isAnalyzingPosition) {
          this.bot.analyzeCurrentPosition();
        } else {
          this.bot.terminate();
        }
      } catch (error) {}
    },
    analyzeBranch() {
      try {
        if (!this.botState.isAnalyzingBranch) {
          this.bot.analyzeBranch();
        } else {
          this.bot.terminate();
        }
      } catch (error) {}
    },
    analyzeGame() {
      try {
        if (!this.botState.isAnalyzingGame) {
          this.bot.analyzeGame();
        } else {
          this.bot.terminate();
        }
      } catch (error) {}
    },
    toggleInteractiveAnalysis() {
      if (this.bot && this.bot.isInteractiveAvailable) {
        this.bot.isInteractiveEnabled = !this.bot.isInteractiveEnabled;
      }
    },
  },
  mounted() {
    if (this.autoOpenSettings) {
      this.showBotSettings = true;
      this.expanded = true;
      this.$emit("auto-open-consumed", this.index);
    }
    this.$nextTick(() => {
      const header = this.$el.querySelector(".sticky-header");
      if (header) {
        this._headerObserver = new ResizeObserver(() => {
          this.$el.style.setProperty(
            "--header-height",
            header.offsetHeight + "px"
          );
        });
        this._headerObserver.observe(header);
      }
    });
  },
  beforeDestroy() {
    if (this._headerObserver) {
      this._headerObserver.disconnect();
    }
    clearTimeout(this._animTimer);
  },
  watch: {
    expanded() {
      this.animating = true;
      clearTimeout(this._animTimer);
      this._animTimer = setTimeout(() => {
        this.animating = false;
      }, 400);
    },
    botList() {
      this.localBotSettings = cloneDeep(this.$store.state.analysis.botSettings);
    },
    // Keep the local copy in sync when something else (e.g. EditBot dialog,
    // another drawer instance) writes to botSettings in the store. Without
    // this, localBotSettings becomes stale and the handler below would
    // clobber the external change with a stale dispatch.
    "$store.state.analysis.botSettings": {
      handler(settings) {
        if (!isEqual(settings, this.localBotSettings)) {
          this.localBotSettings = cloneDeep(settings);
        }
      },
      deep: true,
    },
    localBotSettings: {
      handler(settings) {
        if (!isEqual(settings, this.$store.state.analysis.botSettings)) {
          this.$store.dispatch("analysis/SET", ["botSettings", settings]);
        }
        if (this.botID && settings[this.botID] && settings[this.botID].log) {
          this.scrollLog();
        }
      },
      deep: true,
    },
    botLog(log) {
      if (this.$refs.botLog) {
        this.$refs.botLog.refresh(
          this.autoScrollLog ? log.length - 1 : undefined
        );
      }
    },
    bot: {
      handler(newBot) {
        if (newBot) {
          // Merge with existing botOptions to preserve user changes
          this.botOptions = { ...this.botOptions, ...newBot.getOptions() };
        }
      },
      immediate: true,
    },
    botMeta: {
      handler(newMeta) {
        // An option the engine has only just declared starts at its default
        // (or what's saved for it) rather than undefined
        if (this.bot) {
          for (const [key, value] of Object.entries(this.bot.getOptions())) {
            if (this.botOptions[key] === undefined) {
              this.$set(this.botOptions, key, value);
            }
          }
        }
        // When bot meta changes (e.g., presetOptions updated), update botOptions
        if (newMeta?.presetOptions) {
          for (const [key, option] of Object.entries(newMeta.presetOptions)) {
            if (option?.value !== undefined) {
              this.$set(this.botOptions, key, option.value);
            }
          }
        }
      },
      deep: true,
      immediate: true,
    },
    suggestions(newSuggestions) {
      // Track previous count for placeholder sizing during analysis
      if (newSuggestions.length > 0) {
        this.prevSuggestionsCount = newSuggestions.length;
      }
    },
  },
};
</script>

<style lang="scss">
.bot-suggestions {
  .sticky-header {
    position: sticky;
    top: 0;
    z-index: 2;
  }
  .sticky-controls {
    position: sticky;
    top: var(--header-height, 48px);
    z-index: 2;
    background-color: var(--q-color-ui);
  }
  &.animating .sticky-controls,
  &.animating .sticky-actions {
    position: relative;
    top: auto;
    bottom: auto;
  }
  .results-section {
    position: relative;
  }
  .sticky-actions {
    position: sticky;
    bottom: 0;
    z-index: 1;
  }
  .tinue-verdict {
    min-height: 36px;
  }
  .origin-move {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-family: "Source Code Pro";
    font-size: 0.9em;
    min-width: 0;

    .ptn.ply .q-chip {
      margin: 0;
    }
    .origin-move-number {
      opacity: 0.7;
    }
  }
}

.played-ply-wrap {
  max-width: 100%;
  overflow: hidden;
}

.played-ply-btn {
  max-width: 100%;
  overflow: hidden;
  min-width: 0;

  .q-btn__content {
    flex-wrap: nowrap;
    overflow: hidden;
  }
}

.bot-log {
  font-family: "Source Code Pro";
  font-size: 0.8em;
  min-height: 10em;
  height: 20vh;
  overflow-x: hidden;
  overflow-y: scroll;
  direction: rtl;

  .log-message {
    direction: ltr;
    position: relative;
    padding-left: 2em;
    word-break: break-all;

    &.sent::before {
      content: ">> ";
      position: absolute;
      left: 0;
    }
    &.received::before {
      content: "<< ";
      position: absolute;
      left: 0;
    }
  }
}
</style>
