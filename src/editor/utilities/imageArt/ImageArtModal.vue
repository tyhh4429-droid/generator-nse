<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, watch } from 'vue'
import { storageGet, storageSet } from '../../../storage'
import type { GroupId } from '../../../chart/groups'
import type { ConnectorGuideColor, NoteObject } from '../../../chart/note'
import type { StageId } from '../../../chart/stages'
import { pushState, state } from '../../../history'
import { defaultStageId } from '../../../history/stages'
import { i18n } from '../../../i18n'
import FileField from '../../../modals/form/FileField.vue'
import FormModal from '../../../modals/form/FormModal.vue'
import NumberField from '../../../modals/form/NumberField.vue'
import SelectField from '../../../modals/form/SelectField.vue'
import { createSlideId } from '../../../state/entities/slides'
import { addNote } from '../../../state/mutations/slides/note'
import { createTransaction } from '../../../state/transaction'
import { interpolateRaw } from '../../../utils/interpolate'
import { toImageArtGroupName } from '../../asciiArt'
import {
    MAX_IMAGE_ART_ANCHORS,
    getVerticalImageArtRuns,
    paintImageArtPreview,
    rasterizeImageArt,
    type BinaryImageArt,
    type ImageArtForeground,
} from '../../imageArt'
import { rasterizePixelArt } from '../../imageArt/pixelArt/rasterize'
import { notify } from '../../notification'
import { switchToolTo } from '../../tools'
import { view } from '../../view'

const emit = defineEmits<{
    close: []
}>()

const fileName = ref<string>()
const source = shallowRef<HTMLCanvasElement>()
const pixelArtSource = shallowRef<HTMLCanvasElement>()
type ImageArtMode = 'normal' | 'pixelArt'
const mode = ref<ImageArtMode>('normal')
const activeSource = computed(() =>
    mode.value === 'pixelArt'
        ? pixelArtSource.value
        : source.value,
)

type ImageArtSettings = {
    mode: ImageArtMode
    startBeat: number
    left: number
    width: number
    rowSpacing: number
    anchorWidth: number
    threshold: number
    foreground: ImageArtForeground
    color: ConnectorGuideColor
}

const savedSettings = storageGet(
    'utilities.imageArt.settings',
    {},
) as Partial<ImageArtSettings>
const mode = ref<ImageArtMode>(
    savedSettings.mode === 'pixelArt' ? 'pixelArt' : 'normal',
)

const getNumber = (value: unknown, fallback: number) =>
    typeof value === 'number' && Number.isFinite(value) ? value : fallback

const startBeat = ref(getNumber(savedSettings.startBeat, 0))
const left = ref(getNumber(savedSettings.left, -6.5))
const width = ref(getNumber(savedSettings.width, 13))
const rowSpacing = ref(getNumber(savedSettings.rowSpacing, 0.125))
const anchorWidth = ref(getNumber(savedSettings.anchorWidth, 0.5))
const threshold = ref(getNumber(savedSettings.threshold, 128))

const foreground = ref<ImageArtForeground>(
    savedSettings.foreground === 'light' ? 'light' : 'dark',
)

const color = ref<ConnectorGuideColor>(
    savedSettings.color === 'yellow' ? 'yellow' : 'green',
)
const error = ref('')
const isLoading = ref(false)
const isGenerating = ref(false)
const previewCanvas = ref<HTMLCanvasElement>()
    watch(
    [startBeat, left, width, rowSpacing, anchorWidth, threshold, foreground, color, mode],
    () => {
        storageSet('utilities.imageArt.settings', {
            startBeat: startBeat.value,
            left: left.value,
            width: width.value,
            rowSpacing: rowSpacing.value,
            anchorWidth: anchorWidth.value,
            threshold: threshold.value,
            foreground: foreground.value,
            color: color.value,
            mode: mode.value,
        })
    },
)

const emptyArt = (): BinaryImageArt => ({
    width: 0,
    height: 0,
    pixels: new Uint8Array(),
    count: 0,
})
const art = ref<BinaryImageArt>(emptyArt())
const runs = computed(() => getVerticalImageArtRuns(art.value))
const anchorCount = computed(() => runs.value.length * 2)

const refreshArt = () => {
    const currentSource = activeSource.value

    if (!currentSource) {
        art.value = emptyArt()
    } else {
        const rasterize =
            mode.value === 'pixelArt'
                ? rasterizePixelArt
                : rasterizeImageArt

        art.value = rasterize(
            currentSource,
            threshold.value,
            foreground.value,
            width.value,
            anchorWidth.value,
        )

        error.value = !art.value.count
            ? i18n.value.utilities.imageArt.empty
            : anchorCount.value > MAX_IMAGE_ART_ANCHORS
              ? i18n.value.utilities.imageArt.tooMany
              : ''
    }

    void nextTick(() => {
        if (previewCanvas.value) {
            paintImageArtPreview(previewCanvas.value, art.value)
        }
    })
}

watch(
    [activeSource, threshold, foreground, width, anchorWidth],
    refreshArt,
    { immediate: true },
)
const loadFile = async (file: File) => {
    isLoading.value = true
    error.value = ''

    try {
        const bitmap = await createImageBitmap(file)

        const scale = Math.min(
            1,
            1024 / Math.max(bitmap.width, bitmap.height),
        )

        const canvasWidth = Math.max(1, Math.round(bitmap.width * scale))
        const canvasHeight = Math.max(1, Math.round(bitmap.height * scale))

        const normalCanvas = document.createElement('canvas')
        normalCanvas.width = canvasWidth
        normalCanvas.height = canvasHeight

        const normalContext = normalCanvas.getContext('2d', {
            willReadFrequently: true,
        })

        if (!normalContext) throw new Error('Canvas is unavailable')

        normalContext.drawImage(
            bitmap,
            0,
            0,
            canvasWidth,
            canvasHeight,
        )

        const pixelCanvas = document.createElement('canvas')
        pixelCanvas.width = canvasWidth
        pixelCanvas.height = canvasHeight

        const pixelContext = pixelCanvas.getContext('2d', {
            willReadFrequently: true,
        })

        if (!pixelContext) throw new Error('Canvas is unavailable')

        pixelContext.imageSmoothingEnabled = false

        pixelContext.drawImage(
            bitmap,
            0,
            0,
            canvasWidth,
            canvasHeight,
        )
        
        bitmap.close()
        fileName.value = file.name
        source.value = normalCanvas
        pixelArtSource.value = pixelCanvas
    } catch {
        source.value = undefined
        fileName.value = undefined
        art.value = emptyArt()
        error.value = i18n.value.utilities.imageArt.invalid
        pixelArtSource.value = undefined
    } finally {
        isLoading.value = false
    }
}

const toNote = (groupId: GroupId, stageId: StageId, column: number, beat: number): NoteObject => ({
    groupId,
    stageId,
    beat,
    noteType: 'anchor',
    isAttached: false,
    left: left.value + column * anchorWidth.value,
    size: anchorWidth.value,
    isCritical: false,
    flickDirection: 'none',
    isFake: true,
    sfx: 'none',
    isConnectorSeparator: false,
    connectorType: 'guide',
    connectorEase: 'linear',
    connectorIsFake: true,
    connectorActiveIsCritical: false,
    connectorGuideColor: color.value,
    connectorGuideAlpha: 1,
    connectorLayer: 'top',
    connectorIsPassThrough: false,
    connectorPresentation: 'default',
})

const generate = () => {
    if (isGenerating.value) return
    error.value = ''

    if (!activeSource.value || !fileName.value) {
        error.value = i18n.value.utilities.imageArt.select
        return
    }
    if (!art.value.count) {
        error.value = i18n.value.utilities.imageArt.empty
        return
    }
    if (anchorCount.value > MAX_IMAGE_ART_ANCHORS) {
        error.value = i18n.value.utilities.imageArt.tooMany
        return
    }

    isGenerating.value = true
    const transaction = createTransaction(state.value)
    const groupId = transaction.createGroup(toImageArtGroupName(fileName.value))
    const stageId = view.stageId ?? defaultStageId.value
    const selected = []

    for (const run of runs.value) {
        const slideId = createSlideId()
        const bottomBeat = startBeat.value + (art.value.height - 1 - run.endRow) * rowSpacing.value
        const topBeat = startBeat.value + (art.value.height - run.startRow) * rowSpacing.value

        selected.push(
            ...addNote(transaction, slideId, toNote(groupId, stageId, run.column, bottomBeat)),
            ...addNote(transaction, slideId, toNote(groupId, stageId, run.column, topBeat)),
        )
    }

    const message = interpolateRaw(
        i18n.value.utilities.imageArt.generated,
        `${runs.value.length}, run.column, topBeat)),
        )
    }

    const message = interpolateRaw(
        i18n.value.utilities.imageArt.generated,
        `${runs.value.length}`,
        `${selected.length}`,
    )
    pushState(() => message, transaction.commit(selected))
    switchToolTo('select')
    notify(() => message)
    emit('close')
    isGenerating.value = false
}
</script>

<template>
    <FormModal :title="i18n.utilities.imageArt.title" @close="$emit('close')" @submit="generate">
        <FileField :label="i18n.utilities.imageArt.image" :value="fileName" @select="loadFile" />
        <SelectField
            v-model="mode"
            label="Image Processing Mode"
            :options="[
                ['Normal', 'normal'],
                ['Pixel Art', 'pixelArt'],
            ]"
        />
        <div class="grid grid-cols-2 gap-2">
            <NumberField
                v-model="startBeat"
                :label="i18n.utilities.imageArt.startBeat"
                :min="0"
                :step="0.25"
            />
            <NumberField v-model="left" :label="i18n.utilities.imageArt.left" :step="0.25" />
            <NumberField
                v-model="width"
                :label="i18n.utilities.imageArt.width"
                :min="0.125"
                :max="128"
                :step="0.125"
            />
            <NumberField
                v-model="rowSpacing"
                :label="i18n.utilities.imageArt.rowSpacing"
                :min="0.001"
                :step="0.001"
            />
            <NumberField
                v-model="anchorWidth"
                :label="i18n.utilities.imageArt.anchorWidth"
                :min="0.125"
                :max="128"
                :step="0.125"
            />
            <SelectField
                v-model="foreground"
                :label="i18n.utilities.imageArt.foreground"
                :options="[
                    [i18n.utilities.imageArt.dark, 'dark'],
                    [i18n.utilities.imageArt.light, 'light'],
                ]"
            />
            <SelectField
                v-model="color"
                :label="i18n.utilities.imageArt.color"
                :options="[
                    [i18n.utilities.imageArt.green, 'green'],
                    [i18n.utilities.imageArt.yellow, 'yellow'],
                ]"
            />
        </div>

        <label class="flex flex-col gap-1">
            <span class="flex justify-between">
                <span>{{ i18n.utilities.imageArt.threshold }}</span>
                <span>{{ threshold }}</span>
            </span>
            <input v-model.number="threshold" type="range" min="0" max="255" step="1" />
        </label>

        <div
            class="flex min-h-20 items-center justify-center overflow-hidden rounded bg-preview p-2"
        >
            <canvas
                ref="previewCanvas"
                class="max-h-56 max-w-full"
                style="image-rendering: pixelated"
                :aria-label="i18n.utilities.imageArt.preview"
                role="img"
            />
        </div>

        <div class="flex justify-between text-xs text-white/60">
            <span>{{ i18n.utilities.imageArt.preview }}</span>
            <span v-if="isLoading">{{ i18n.utilities.imageArt.loading }}</span>
            <span v-else-if="art.width && art.height">
                {{
                    interpolateRaw(
                        i18n.utilities.imageArt.resolution,
                        `${art.width}`,
                        `${art.height}`,
                        `${runs.length}`,
                        `${anchorCount}`,
                    )
                }}
            </span>
        </div>
        <div v-if="error" class="text-sm text-red-400">{{ error }}</div>
    </FormModal>
</template>
