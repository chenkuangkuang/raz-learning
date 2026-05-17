<script setup lang="ts">
import {computed, nextTick, onBeforeUnmount, onMounted, ref, watch} from "vue";
import Clipboard from 'clipboard';
import rawWordsACnText from '../../words-a-cn.txt?raw';
import rawWordsAText from '../../words-a.txt?raw';
import rawWordsText from '../../words.txt?raw';
import type { WordWithSentence } from "../types";

type VocabularyLoader = () => Promise<{ default: WordWithSentence[] }>
type VocabularyGroup = Record<string, VocabularyLoader>
type FireworkParticle = {
    id: number
    color: string
    dx: string
    dy: string
    rotate: string
    size: string
    duration: string
    delay: string
}
type FireworkBurst = {
    id: number
    x: number
    y: number
    particles: FireworkParticle[]
}
type ParsedLessonLine = {
    lessonNo: string
    lessonTitle: string
    words: string[]
}
type SpeakMode = 'english-then-chinese' | 'chinese-only'

const DEFAULT_VOCABULARY_NAME = 'words-a.txt'
const KEY_LOCALSTORAGE_KNOWN = "known_words"
const KEY_LOCALSTORAGE_UNCERTAIN = "uncertain_words"
const KEY_LOCALSTORAGE_LAST_VOCABULARY = "last_vocabulary"
const KEY_LOCALSTORAGE_PANEL_COLLAPSED = "panel_collapsed"
const KEY_LOCALSTORAGE_STUDY_MODE = "study_mode"
const KEY_LOCALSTORAGE_KEYBOARD_MODE = "keyboard_mode"
const FIREWORK_COLORS = ['#ffd166', '#ef476f', '#06d6a0', '#118ab2', '#f78c6b', '#fff275']
const WORD_MEANING_LABEL = '中文'

function normalizeWordToken(token: string) {
    const normalized = token.trim()
    if (!normalized) {
        return ''
    }

    // Keep the list strictly single-word so phrases or malformed entries do not leak into the UI.
    if (normalized.includes(' ') || !/^[A-Za-z-]+$/.test(normalized)) {
        return ''
    }

    return normalized
}

function parseLessonLines(text: string): ParsedLessonLine[] {
    const lessons: ParsedLessonLine[] = []

    for (const rawLine of text.split(/\r?\n/)) {
        const line = rawLine.trim()
        if (!line) {
            continue
        }

        const [lessonNo = '', lessonTitle = '', wordsPart = ''] = line.split('|').map(part => part.trim())
        if (!lessonTitle || !wordsPart) {
            continue
        }

        lessons.push({
            lessonNo,
            lessonTitle,
            words: wordsPart.split(',').map(part => part.trim()),
        })
    }

    return lessons
}

function createVocabularyItem(word: string): WordWithSentence {
    return {
        word,
        us: '',
        uk: '',
        translations: [],
        phrases: [],
        sentences: [],
    }
}

function appendTranslation(item: WordWithSentence, type: string, translation: string) {
    const normalized = translation.trim()
    if (!normalized) {
        return
    }

    const exists = item.translations.some(entry => entry.type === type && entry.translation === normalized)
    if (!exists) {
        item.translations.push({
            type,
            translation: normalized,
        })
    }
}

function parseWordsText(text: string): WordWithSentence[] {
    const wordMap = new Map<string, WordWithSentence>()

    for (const { lessonNo, lessonTitle, words: rawWords } of parseLessonLines(text)) {
        const lessonLabel = lessonNo ? `lesson ${lessonNo}` : 'lesson'

        for (const rawWord of rawWords) {
            const word = normalizeWordToken(rawWord)
            if (!word) {
                continue
            }

            const current = wordMap.get(word) ?? createVocabularyItem(word)
            appendTranslation(current, lessonLabel, lessonTitle)
            wordMap.set(word, current)
        }
    }

    return Array.from(wordMap.values())
}

function parseBilingualWordsText(englishText: string, chineseText: string): WordWithSentence[] {
    const englishLessons = parseLessonLines(englishText)
    const chineseLessons = parseLessonLines(chineseText)
    const chineseLessonMap = new Map(chineseLessons.map(lesson => [lesson.lessonNo || lesson.lessonTitle, lesson]))
    const wordMap = new Map<string, WordWithSentence>()

    for (const lesson of englishLessons) {
        const lessonKey = lesson.lessonNo || lesson.lessonTitle
        const chineseLesson = chineseLessonMap.get(lessonKey)
        const lessonLabel = lesson.lessonNo ? `lesson ${lesson.lessonNo}` : 'lesson'

        lesson.words.forEach((rawWord, index) => {
            const word = normalizeWordToken(rawWord)
            if (!word) {
                return
            }

            const current = wordMap.get(word) ?? createVocabularyItem(word)
            const chineseMeaning = chineseLesson?.words[index]?.trim() ?? ''

            appendTranslation(current, WORD_MEANING_LABEL, chineseMeaning)
            appendTranslation(current, lessonLabel, lesson.lessonTitle)
            wordMap.set(word, current)
        })
    }

    return Array.from(wordMap.values())
}

const wordsTextVocabulary = parseWordsText(rawWordsText)
const wordsATextVocabulary = parseBilingualWordsText(rawWordsAText, rawWordsACnText)

const VOCABULARY_IMPORTS: Record<string, VocabularyGroup> = {
    '本地词库': {
        [DEFAULT_VOCABULARY_NAME]: async () => ({
            default: wordsATextVocabulary,
        }),
        'words.txt': async () => ({
            default: wordsTextVocabulary,
        }),
    },
}

function hasVocabulary(name: string) {
    return Object.values(VOCABULARY_IMPORTS).some(group => name in group)
}

const knownWordsSet = ref(new Set<string>())
const knownWordsArray = ref<Array<string>>([])

const uncertainWordsSet = ref(new Set<string>())
const uncertainWordsArray = ref<Array<string>>([])


const currentVocabulary = ref<WordWithSentence[]>([])
const fireworkBursts = ref<FireworkBurst[]>([])
const isPanelCollapsed = ref(false)
const isStudyMode = ref(true)
const isKeyboardMode = ref(false)
const studyIndex = ref<number | null>(null)
const studyTransitionName = ref('study-fade')
const isCelebrationWashVisible = ref(false)
const isStudyChineseExpanded = ref(false)
const isKnownWordsModalVisible = ref(false)
const keyboardCursorIndex = ref<number | null>(null)
const wordItemRefs = ref<Array<HTMLElement | null>>([])

const studyWord = computed(() => {
    if (studyIndex.value === null) {
        return null
    }

    return currentVocabulary.value[studyIndex.value] ?? null
})

const studyChineseText = computed(() => getChineseTranslationText(studyWord.value))
const studyPhoneticText = computed(() => getPhoneticText(studyWord.value))
const studySourceText = computed(() => {
    if (!studyWord.value) {
        return []
    }

    return studyWord.value.translations
        .filter(translation => translation.type.startsWith('lesson'))
        .slice(0, 4)
        .map(translation => `${translation.type} ${translation.translation}`)
})
const vocabularyLookup = computed(() => {
    const map = new Map<string, WordWithSentence>()

    for (const list of [wordsTextVocabulary, wordsATextVocabulary, currentVocabulary.value]) {
        for (const item of list) {
            map.set(item.word, item)
        }
    }

    return map
})
const knownWordItems = computed(() => {
    return Array.from(new Set(knownWordsArray.value))
        .sort((left, right) => left.localeCompare(right))
        .map(word => {
            const item = vocabularyLookup.value.get(word) ?? createVocabularyItem(word)

            return {
                word,
                chinese: getChineseTranslationText(item),
            }
        })
})

function containsChinese(text: string) {
    return /[\u3400-\u9fff]/.test(text)
}

function getChineseTranslationText(item: WordWithSentence | null) {
    if (!item) {
        return ''
    }

    const meanings = item.translations
        .filter(({ type }) => type === WORD_MEANING_LABEL)
        .map(({ translation }) => translation.trim())
        .filter(translation => containsChinese(translation))

    return Array.from(new Set(meanings)).join('，')
}

function getPhoneticText(item: WordWithSentence | null) {
    if (!item) {
        return ''
    }

    const phonetics = [
        item.us ? `US ${item.us}` : '',
        item.uk ? `UK ${item.uk}` : '',
    ].filter(Boolean)

    return phonetics.join('  ·  ') || '暂无音标'
}

function setWordItemRef(element: Element | null, index: number) {
    wordItemRefs.value[index] = element instanceof HTMLElement ? element : null
}

function scrollKeyboardCursorIntoView() {
    nextTick(() => {
        const index = keyboardCursorIndex.value
        if (index === null) {
            return
        }

        wordItemRefs.value[index]?.scrollIntoView({
            behavior: 'smooth',
            block: 'nearest',
            inline: 'nearest',
        })
    })
}

function resetKeyboardCursor(preferUnknown = true) {
    if (!currentVocabulary.value.length) {
        keyboardCursorIndex.value = null
        return
    }

    if (preferUnknown) {
        const unknownIndex = currentVocabulary.value.findIndex(item => !knownWordsSet.value.has(item.word))
        keyboardCursorIndex.value = unknownIndex >= 0 ? unknownIndex : 0
    } else {
        keyboardCursorIndex.value = 0
    }

    scrollKeyboardCursorIntoView()
}

function shuffleWords<T>(arr: T[]) {
    const next = [...arr]
    let length = next.length
    let r = length
    let rand = 0

    while (r) {
        rand = Math.floor(Math.random() * r--)
        ;[next[r], next[rand]] = [next[rand], next[r]]
    }

    return next
}

let speakTimer: ReturnType<typeof setTimeout> | null = null
let lastSpokenWord = ''
let lastSpokenAt = 0
let fireworkId = 0
let audioContext: AudioContext | null = null
let celebrationWashTimer: ReturnType<typeof setTimeout> | null = null

function pickCuteChineseVoice() {
    if (!('speechSynthesis' in window)) {
        return null
    }

    const voices = window.speechSynthesis.getVoices()
    if (!voices.length) {
        return null
    }

    const chineseVoices = voices.filter(item => item.lang.toLowerCase().startsWith('zh'))
    if (!chineseVoices.length) {
        return null
    }

    const preferredKeywords = [
        'xiaoxiao',
        'xiaoyi',
        'xiaomeng',
        'xiaorui',
        'xiaoxuan',
        'meijia',
        'tingting',
        'hsiaochen',
        'xiaomo',
        'female',
    ]

    const scoredVoices = chineseVoices
        .map(voice => {
            const name = voice.name.toLowerCase()
            let score = 0

            preferredKeywords.forEach((keyword, index) => {
                if (name.includes(keyword)) {
                    score += 240 - index * 18
                }
            })

            if (name.includes('neural') || name.includes('natural')) {
                score += 40
            }
            if (name.includes('female') || name.includes('girl')) {
                score += 18
            }
            if (voice.localService) {
                score += 8
            }

            return { voice, score }
        })
        .sort((left, right) => right.score - left.score)

    return scoredVoices[0]?.voice ?? chineseVoices[0]
}

function ensureAudioContext() {
    if (!('AudioContext' in window)) {
        return null
    }

    audioContext ??= new window.AudioContext()
    if (audioContext.state === 'suspended') {
        audioContext.resume().catch(() => {})
    }

    return audioContext
}

function speakVocabularyItem(item: WordWithSentence, options: {
    delay?: number
    endingText?: string
    mode?: SpeakMode
    onComplete?: () => void
} = {}) {
    if (!('speechSynthesis' in window)) {
        return
    }

    const {
        delay = 0,
        endingText = '',
        mode = 'english-then-chinese',
        onComplete,
    } = options

    const now = Date.now()
    if (item.word === lastSpokenWord && now - lastSpokenAt < 300) {
        return
    }

    if (speakTimer) {
        clearTimeout(speakTimer)
    }

    speakTimer = setTimeout(() => {
        try {
            const finish = () => {
                onComplete?.()
            }

            const queuePraise = () => {
                if (!endingText) {
                    finish()
                    return
                }

                const praiseUtterance = new SpeechSynthesisUtterance(endingText)
                praiseUtterance.lang = 'zh-CN'
                praiseUtterance.rate = 1.05
                praiseUtterance.pitch = 1.55
                praiseUtterance.volume = 0.95
                const cuteVoice = pickCuteChineseVoice()
                if (cuteVoice) {
                    praiseUtterance.voice = cuteVoice
                }
                praiseUtterance.onend = finish
                window.speechSynthesis.speak(praiseUtterance)
            }

            const chineseText = getChineseTranslationText(item)
            const speakChineseMeaning = () => {
                if (!chineseText) {
                    queuePraise()
                    return
                }

                const chineseUtterance = new SpeechSynthesisUtterance(chineseText)
                chineseUtterance.lang = 'zh-CN'
                chineseUtterance.rate = 0.95
                chineseUtterance.volume = 0.82
                chineseUtterance.onend = queuePraise
                const cuteVoice = pickCuteChineseVoice()
                if (cuteVoice) {
                    chineseUtterance.voice = cuteVoice
                }
                window.speechSynthesis.speak(chineseUtterance)
            }

            if (mode === 'chinese-only' && chineseText) {
                window.speechSynthesis.cancel()
                speakChineseMeaning()
                lastSpokenWord = item.word
                lastSpokenAt = Date.now()
                return
            }

            const englishUtterance = new SpeechSynthesisUtterance(item.word)
            englishUtterance.lang = 'en-US'
            englishUtterance.rate = 1
            englishUtterance.volume = 0.7
            englishUtterance.onend = chineseText ? speakChineseMeaning : queuePraise

            window.speechSynthesis.cancel()
            window.speechSynthesis.speak(englishUtterance)
            lastSpokenWord = item.word
            lastSpokenAt = Date.now()
        } catch {
            // Ignore speech failures so UI interaction stays responsive.
        }
    }, delay)
}

function playFireworkSound() {
    try {
        const ctx = ensureAudioContext()
        if (!ctx) {
            return
        }

        const now = ctx.currentTime
        const masterGain = ctx.createGain()
        masterGain.connect(ctx.destination)
        masterGain.gain.setValueAtTime(0.0001, now)
        masterGain.gain.exponentialRampToValueAtTime(0.08, now + 0.01)
        masterGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.28)

        const boom = ctx.createOscillator()
        boom.type = 'triangle'
        boom.frequency.setValueAtTime(880, now)
        boom.frequency.exponentialRampToValueAtTime(220, now + 0.24)
        boom.connect(masterGain)
        boom.start(now)
        boom.stop(now + 0.28)

        const sparkle = ctx.createOscillator()
        sparkle.type = 'sine'
        sparkle.frequency.setValueAtTime(1320, now + 0.02)
        sparkle.frequency.exponentialRampToValueAtTime(760, now + 0.18)
        sparkle.connect(masterGain)
        sparkle.start(now + 0.02)
        sparkle.stop(now + 0.2)
    } catch {
        // Ignore audio failures so clicks still feel responsive.
    }
}

function playCelebrationSoundSequence() {
    try {
        const ctx = ensureAudioContext()
        if (!ctx) {
            return
        }

        const now = ctx.currentTime
        const melody = [659, 784, 988, 1319, 1047, 1568]

        melody.forEach((frequency, index) => {
            const noteTime = now + index * 0.11

            const toneGain = ctx.createGain()
            toneGain.connect(ctx.destination)
            toneGain.gain.setValueAtTime(0.0001, noteTime)
            toneGain.gain.exponentialRampToValueAtTime(0.06, noteTime + 0.018)
            toneGain.gain.exponentialRampToValueAtTime(0.0001, noteTime + 0.34)

            const tone = ctx.createOscillator()
            tone.type = index % 2 === 0 ? 'triangle' : 'sine'
            tone.frequency.setValueAtTime(frequency, noteTime)
            tone.frequency.exponentialRampToValueAtTime(frequency * 0.98, noteTime + 0.26)
            tone.connect(toneGain)
            tone.start(noteTime)
            tone.stop(noteTime + 0.36)

            const shimmerGain = ctx.createGain()
            shimmerGain.connect(ctx.destination)
            shimmerGain.gain.setValueAtTime(0.0001, noteTime + 0.02)
            shimmerGain.gain.exponentialRampToValueAtTime(0.035, noteTime + 0.05)
            shimmerGain.gain.exponentialRampToValueAtTime(0.0001, noteTime + 0.22)

            const shimmer = ctx.createOscillator()
            shimmer.type = 'square'
            shimmer.frequency.setValueAtTime(frequency * 2.4, noteTime + 0.02)
            shimmer.frequency.exponentialRampToValueAtTime(frequency * 1.7, noteTime + 0.2)
            shimmer.connect(shimmerGain)
            shimmer.start(noteTime + 0.02)
            shimmer.stop(noteTime + 0.22)
        })

        const bounceGain = ctx.createGain()
        bounceGain.connect(ctx.destination)
        bounceGain.gain.setValueAtTime(0.0001, now + 0.18)
        bounceGain.gain.exponentialRampToValueAtTime(0.045, now + 0.22)
        bounceGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.64)

        const bounce = ctx.createOscillator()
        bounce.type = 'triangle'
        bounce.frequency.setValueAtTime(220, now + 0.18)
        bounce.frequency.exponentialRampToValueAtTime(440, now + 0.4)
        bounce.frequency.exponentialRampToValueAtTime(330, now + 0.62)
        bounce.connect(bounceGain)
        bounce.start(now + 0.18)
        bounce.stop(now + 0.66)
    } catch {
        // Ignore audio failures so celebration visuals still run.
    }
}

async function loadVocabulary(name: string) {
    // Find the group and module that contains the selected vocabulary
    for (const group of Object.values(VOCABULARY_IMPORTS)) {
        if (name in group) {
            const module = await group[name]()
            currentVocabulary.value = shuffleWords(module.default)
            wordItemRefs.value = []
            if (isKeyboardMode.value) {
                resetKeyboardCursor()
            }
            return
        }
    }

    currentVocabulary.value = []
    wordItemRefs.value = []
    keyboardCursorIndex.value = null
}

// Add a ref to track if the Ctrl key is pressed and active word
const isCtrlPressed = ref(false);
const isSlashPressed = ref(false); // Track if / is pressed
const activeWord = ref<string | null>(null);
const panelPosition = ref({ left: 0 });
const isToolPanelAtTop = ref(true); // Add new ref for container position

// Add a ref for the selected vocabulary name
const selectedVocabulary = ref(DEFAULT_VOCABULARY_NAME)

function togglePanelCollapsed() {
    isPanelCollapsed.value = !isPanelCollapsed.value
}

function toggleKeyboardMode() {
    isKeyboardMode.value = !isKeyboardMode.value
    if (isKeyboardMode.value) {
        resetKeyboardCursor()
    } else {
        keyboardCursorIndex.value = null
    }
}

function toggleStudyMode() {
    isStudyMode.value = !isStudyMode.value
    if (!isStudyMode.value) {
        studyIndex.value = null
    }
}

function openKnownWordsModal() {
    isKnownWordsModalVisible.value = true
}

function closeKnownWordsModal() {
    isKnownWordsModalVisible.value = false
}

function moveKeyboardCursor(step: 1 | -1) {
    if (!currentVocabulary.value.length) {
        keyboardCursorIndex.value = null
        return
    }

    if (keyboardCursorIndex.value === null) {
        resetKeyboardCursor()
        return
    }

    const total = currentVocabulary.value.length
    keyboardCursorIndex.value = (keyboardCursorIndex.value + step + total) % total
    scrollKeyboardCursorIntoView()
}

function moveKeyboardCursorByDirection(direction: 'up' | 'down' | 'left' | 'right') {
    if (!currentVocabulary.value.length) {
        keyboardCursorIndex.value = null
        return
    }

    if (keyboardCursorIndex.value === null) {
        resetKeyboardCursor()
        return
    }

    const positionedItems = wordItemRefs.value
        .map((element, index) => {
            if (!element) {
                return null
            }

            const rect = element.getBoundingClientRect()
            return {
                index,
                left: rect.left,
                top: rect.top,
                centerX: rect.left + rect.width / 2,
                centerY: rect.top + rect.height / 2,
            }
        })
        .filter(Boolean) as Array<{
            index: number
            left: number
            top: number
            centerX: number
            centerY: number
        }>

    const currentItem = positionedItems.find(item => item.index === keyboardCursorIndex.value)
    if (!currentItem) {
        moveKeyboardCursor(direction === 'left' || direction === 'up' ? -1 : 1)
        return
    }

    positionedItems.sort((left, right) => {
        if (Math.abs(left.top - right.top) > 8) {
            return left.top - right.top
        }

        return left.left - right.left
    })

    const rows: typeof positionedItems[] = []
    const rowThreshold = 18
    for (const item of positionedItems) {
        const lastRow = rows[rows.length - 1]
        if (!lastRow || Math.abs(lastRow[0].top - item.top) > rowThreshold) {
            rows.push([item])
        } else {
            lastRow.push(item)
        }
    }

    rows.forEach(row => row.sort((left, right) => left.left - right.left))

    const currentRowIndex = rows.findIndex(row => row.some(item => item.index === currentItem.index))
    if (currentRowIndex < 0) {
        return
    }

    const currentRow = rows[currentRowIndex]
    const currentColumnIndex = currentRow.findIndex(item => item.index === currentItem.index)
    let targetIndex: number | null = null

    if (direction === 'left' && currentColumnIndex > 0) {
        targetIndex = currentRow[currentColumnIndex - 1].index
    }

    if (direction === 'right' && currentColumnIndex < currentRow.length - 1) {
        targetIndex = currentRow[currentColumnIndex + 1].index
    }

    if (direction === 'up' && currentRowIndex > 0) {
        const targetRow = rows[currentRowIndex - 1]
        targetIndex = targetRow.reduce((best, item) => {
            if (!best) {
                return item
            }

            return Math.abs(item.centerX - currentItem.centerX) < Math.abs(best.centerX - currentItem.centerX) ? item : best
        }, null as (typeof targetRow)[number] | null)?.index ?? null
    }

    if (direction === 'down' && currentRowIndex < rows.length - 1) {
        const targetRow = rows[currentRowIndex + 1]
        targetIndex = targetRow.reduce((best, item) => {
            if (!best) {
                return item
            }

            return Math.abs(item.centerX - currentItem.centerX) < Math.abs(best.centerX - currentItem.centerX) ? item : best
        }, null as (typeof targetRow)[number] | null)?.index ?? null
    }

    if (targetIndex !== null) {
        keyboardCursorIndex.value = targetIndex
        scrollKeyboardCursorIntoView()
    }
}

function launchFireworkFromWord(index: number) {
    const element = wordItemRefs.value[index]
    if (!element) {
        return
    }

    const rect = element.getBoundingClientRect()
    launchFireworkAt(rect.left + rect.width / 2, rect.top + rect.height / 2)
}

function handleKeyboardModeEnter() {
    if (keyboardCursorIndex.value === null) {
        resetKeyboardCursor()
        return
    }

    const item = currentVocabulary.value[keyboardCursorIndex.value]
    if (!item) {
        return
    }

    if (isStudyMode.value) {
        openStudyModal(keyboardCursorIndex.value)
        return
    }

    markWordAsKnown(item.word)
    celebrateWord(item, {
        index: keyboardCursorIndex.value,
        speakMode: 'english-then-chinese',
    })
}

function removeKnownWordFromList(word: string) {
    deleteKnownWord(word)
    if (!knownWordsSet.value.size) {
        closeKnownWordsModal()
    }
}

function handleKeydown(event: KeyboardEvent) {
    if (isKnownWordsModalVisible.value) {
        if (event.key === 'Escape' || event.key === 'Enter') {
            event.preventDefault()
            closeKnownWordsModal()
        }
        return
    }

    if (studyWord.value) {
        if (event.key === 'ArrowLeft') {
            event.preventDefault()
            moveStudyByDirection(-1)
            return
        }
        if (event.key === 'ArrowRight') {
            event.preventDefault()
            moveStudyByDirection(1)
            return
        }
        if (event.key === ' ' || event.code === 'Space') {
            event.preventDefault()
            playStudyWord()
            return
        }
        if (event.key.toLowerCase() === 'd' || event.key === 'Enter') {
            event.preventDefault()
            handleStudyKnow()
            return
        }
        if (event.key === 'Escape') {
            event.preventDefault()
            closeStudyModal()
            return
        }
    }

    if (isKeyboardMode.value) {
        if (event.key === 'ArrowLeft') {
            event.preventDefault()
            moveKeyboardCursorByDirection('left')
            return
        }
        if (event.key === 'ArrowRight') {
            event.preventDefault()
            moveKeyboardCursorByDirection('right')
            return
        }
        if (event.key === 'ArrowUp') {
            event.preventDefault()
            moveKeyboardCursorByDirection('up')
            return
        }
        if (event.key === 'ArrowDown') {
            event.preventDefault()
            moveKeyboardCursorByDirection('down')
            return
        }
        if (event.key === 'Enter') {
            event.preventDefault()
            handleKeyboardModeEnter()
            return
        }
    }

    if (event.key === 'Control' || event.key === 'Meta') {
        isCtrlPressed.value = true
    }
    if (event.key === '/' || event.keyCode === 191) {
        isSlashPressed.value = true
    }
}

function handleKeyup(event: KeyboardEvent) {
    if (event.key === 'Control' || event.key === 'Meta') {
        isCtrlPressed.value = false
        activeWord.value = null
    }
    if (event.key === '/' || event.keyCode === 191) {
        isSlashPressed.value = false
    }
}

function handleWindowBlur() {
    isCtrlPressed.value = false
    activeWord.value = null
}

function handleDocumentClick(event: MouseEvent) {
    const target = event.target as HTMLElement
    if (!target.closest('.word-item')) {
        activeWord.value = null
    }
}

// Modify onMounted to load last vocabulary
onMounted(async () => {
    // Prefer the requested default local list for this session.
    if (hasVocabulary(DEFAULT_VOCABULARY_NAME)) {
        selectedVocabulary.value = DEFAULT_VOCABULARY_NAME
    }

    isPanelCollapsed.value = localStorage.getItem(KEY_LOCALSTORAGE_PANEL_COLLAPSED) === 'true'
    const storedStudyMode = localStorage.getItem(KEY_LOCALSTORAGE_STUDY_MODE)
    if (storedStudyMode !== null) {
        isStudyMode.value = storedStudyMode === 'true'
    }
    const storedKeyboardMode = localStorage.getItem(KEY_LOCALSTORAGE_KEYBOARD_MODE)
    if (storedKeyboardMode !== null) {
        isKeyboardMode.value = storedKeyboardMode === 'true'
    }
    
    await loadVocabulary(selectedVocabulary.value)
    if (isKeyboardMode.value) {
        resetKeyboardCursor()
    }

    // 载入用户数据
    const knownWordsData = localStorage.getItem(KEY_LOCALSTORAGE_KNOWN)
    if (knownWordsData) {
        try {
            knownWordsArray.value = JSON.parse(knownWordsData)
            knownWordsSet.value = new Set(knownWordsArray.value)
        } catch {
            knownWordsArray.value = []
            knownWordsSet.value = new Set()
        }
    }
    const uncertainWordsData = localStorage.getItem(KEY_LOCALSTORAGE_UNCERTAIN)
    if (uncertainWordsData) {
        try {
            uncertainWordsArray.value = JSON.parse(uncertainWordsData)
            uncertainWordsSet.value = new Set(uncertainWordsArray.value)
        } catch {
            uncertainWordsArray.value = []
            uncertainWordsSet.value = new Set()
        }
    }

    window.addEventListener('keydown', handleKeydown)
    window.addEventListener('keyup', handleKeyup)
    window.addEventListener('blur', handleWindowBlur)
    document.addEventListener('click', handleDocumentClick)
})

onBeforeUnmount(() => {
    window.removeEventListener('keydown', handleKeydown)
    window.removeEventListener('keyup', handleKeyup)
    window.removeEventListener('blur', handleWindowBlur)
    document.removeEventListener('click', handleDocumentClick)

    if (speakTimer) {
        clearTimeout(speakTimer)
    }

    if ('speechSynthesis' in window) {
        window.speechSynthesis.cancel()
    }
})

watch(knownWordsArray, () => {
    localStorage.setItem(KEY_LOCALSTORAGE_KNOWN, JSON.stringify(knownWordsArray.value));
}, { deep: true });

watch(uncertainWordsArray, () => {
    localStorage.setItem(KEY_LOCALSTORAGE_UNCERTAIN, JSON.stringify(uncertainWordsArray.value));
}, { deep: true });

// Add watch for selectedVocabulary
watch(selectedVocabulary, (newValue) => {
    localStorage.setItem(KEY_LOCALSTORAGE_LAST_VOCABULARY, newValue)
})

watch(isPanelCollapsed, (newValue) => {
    localStorage.setItem(KEY_LOCALSTORAGE_PANEL_COLLAPSED, String(newValue))
})

watch(isStudyMode, (newValue) => {
    localStorage.setItem(KEY_LOCALSTORAGE_STUDY_MODE, String(newValue))
})

watch(isKeyboardMode, (newValue) => {
    localStorage.setItem(KEY_LOCALSTORAGE_KEYBOARD_MODE, String(newValue))
})

function addKnownWord(word: string) {
    if (knownWordsSet.value.has(word)) {
        return
    }

    knownWordsSet.value.add(word)
    knownWordsArray.value.push(word)
}

function deleteKnownWord(word: string) {
    knownWordsSet.value.delete(word)
    knownWordsArray.value = knownWordsArray.value.filter(w => w !== word)
}

function addUncertainWord(word: string) {
    if (uncertainWordsSet.value.has(word)) {
        return
    }

    uncertainWordsSet.value.add(word)
    uncertainWordsArray.value.push(word)
}

function deleteUncertainWord(word: string) {
    uncertainWordsSet.value.delete(word)
    uncertainWordsArray.value = uncertainWordsArray.value.filter(w => w !== word)
}

// Modify handleVocabularyChange to remove URL update
async function handleVocabularyChange(event: Event) {
    const select = event.target as HTMLSelectElement
    selectedVocabulary.value = select.value
    await loadVocabulary(selectedVocabulary.value)
    activeWord.value = null
    studyIndex.value = null
}

// Modify reloadPage function to just shuffle
function reloadPage() {
    currentVocabulary.value = shuffleWords(currentVocabulary.value)
    wordItemRefs.value = []
    if (isKeyboardMode.value) {
        resetKeyboardCursor(false)
    }
}

function markWordAsKnown(word: string) {
    if (uncertainWordsSet.value.has(word)) {
        deleteUncertainWord(word)
    }
    addKnownWord(word)
}

function markWordAsUncertain(word: string) {
    if (knownWordsSet.value.has(word)) {
        deleteKnownWord(word)
    }
    addUncertainWord(word)
}

function launchFirework(event?: MouseEvent) {
    if (!event) {
        return
    }

    launchFireworkAt(event.clientX, event.clientY)
}

function launchFireworkAt(x: number, y: number, options?: { particleCount?: number, distanceScale?: number }) {
    const burstId = fireworkId++
    const particleCount = options?.particleCount ?? 12
    const distanceScale = options?.distanceScale ?? 1
    const particles = Array.from({ length: particleCount }, (_, index) => {
        const angle = (Math.PI * 2 * index) / particleCount
        const distance = (52 + (index % 4) * 20 + Math.random() * 18) * distanceScale
        const degrees = `${(angle * 180) / Math.PI}deg`

        return {
            id: burstId * 100 + index,
            color: FIREWORK_COLORS[index % FIREWORK_COLORS.length],
            dx: `${Math.cos(angle) * distance}px`,
            dy: `${Math.sin(angle) * distance}px`,
            rotate: degrees,
            size: `${18 + (index % 3) * 8 + Math.random() * 10}px`,
            duration: `${760 + (index % 4) * 90}ms`,
            delay: `${index * 18}ms`,
        }
    })

    fireworkBursts.value.push({
        id: burstId,
        x,
        y,
        particles,
    })

    setTimeout(() => {
        fireworkBursts.value = fireworkBursts.value.filter(burst => burst.id !== burstId)
    }, 900)
}

function launchStudyFirework() {
    const viewportWidth = window.innerWidth
    const viewportHeight = window.innerHeight
    const bursts = [
        { x: viewportWidth * 0.1, y: viewportHeight * 0.28, delay: 0, particleCount: 24, distanceScale: 2.4 },
        { x: viewportWidth * 0.28, y: viewportHeight * 0.18, delay: 90, particleCount: 26, distanceScale: 2.7 },
        { x: viewportWidth * 0.5, y: viewportHeight * 0.14, delay: 180, particleCount: 30, distanceScale: 3 },
        { x: viewportWidth * 0.72, y: viewportHeight * 0.18, delay: 290, particleCount: 26, distanceScale: 2.7 },
        { x: viewportWidth * 0.9, y: viewportHeight * 0.28, delay: 400, particleCount: 24, distanceScale: 2.4 },
        { x: viewportWidth * 0.22, y: viewportHeight * 0.58, delay: 520, particleCount: 22, distanceScale: 2.2 },
        { x: viewportWidth * 0.5, y: viewportHeight * 0.68, delay: 640, particleCount: 24, distanceScale: 2.5 },
        { x: viewportWidth * 0.78, y: viewportHeight * 0.58, delay: 760, particleCount: 22, distanceScale: 2.2 },
    ]

    isCelebrationWashVisible.value = true
    if (celebrationWashTimer) {
        clearTimeout(celebrationWashTimer)
    }
    celebrationWashTimer = window.setTimeout(() => {
        isCelebrationWashVisible.value = false
    }, 1300)
    playCelebrationSoundSequence()

    for (const burst of bursts) {
        window.setTimeout(() => {
            launchFireworkAt(burst.x, burst.y, { particleCount: burst.particleCount, distanceScale: burst.distanceScale })
        }, burst.delay)
    }
}

function celebrateWord(item: WordWithSentence, options?: {
    event?: MouseEvent
    index?: number
    speakMode?: SpeakMode
}) {
    speakVocabularyItem(item, {
        delay: 40,
        mode: options?.speakMode ?? 'chinese-only',
    })
    if (options?.event) {
        launchFirework(options.event)
    } else if (typeof options?.index === 'number') {
        launchFireworkFromWord(options.index)
    }
    playFireworkSound()
}

function openStudyModal(index: number) {
    studyTransitionName.value = 'study-fade'
    studyIndex.value = index
    isStudyChineseExpanded.value = false
}

function closeStudyModal() {
    studyIndex.value = null
    isStudyChineseExpanded.value = false
}

function findStudyIndexByOffset(startIndex: number, step: 1 | -1) {
    const total = currentVocabulary.value.length
    if (total <= 1) {
        return null
    }

    for (let offset = 1; offset < total; offset++) {
        const index = (startIndex + step * offset + total) % total
        const candidate = currentVocabulary.value[index]
        if (candidate && !knownWordsSet.value.has(candidate.word)) {
            return index
        }
    }

    return null
}

function moveStudyByDirection(step: 1 | -1) {
    if (studyIndex.value === null) {
        return
    }

    const nextIndex = findStudyIndexByOffset(studyIndex.value, step)
    if (nextIndex !== null) {
        studyTransitionName.value = step === 1 ? 'study-slide-next' : 'study-slide-prev'
        studyIndex.value = nextIndex
        isStudyChineseExpanded.value = false
    }
}

function goToNextStudyWord() {
    if (studyIndex.value === null) {
        return
    }

    const nextIndex = findStudyIndexByOffset(studyIndex.value, 1)
    if (nextIndex === null) {
        closeStudyModal()
        alert('这一轮学习完成啦！')
        return
    }

    studyTransitionName.value = 'study-slide-next'
    studyIndex.value = nextIndex
    isStudyChineseExpanded.value = false
}

function goToPreviousStudyWord() {
    moveStudyByDirection(-1)
}

function playStudyWord() {
    if (!studyWord.value) {
        return
    }

    speakVocabularyItem(studyWord.value, {
        delay: 20,
    })
}

function handleStudyKnow(event?: MouseEvent) {
    if (!studyWord.value) {
        return
    }

    const currentItem = studyWord.value
    markWordAsKnown(currentItem.word)
    launchStudyFirework()
    speakVocabularyItem(currentItem, {
        delay: 40,
        mode: 'english-then-chinese',
        onComplete: closeStudyModal,
    })
}

// Update handleWordClick to accept event and check isSlashPressed
function handleWordClick(item: WordWithSentence, index: number, event?: MouseEvent) {
    if (isKeyboardMode.value && event) {
        keyboardCursorIndex.value = index
        scrollKeyboardCursorIntoView()
        return
    }

    if (!isCtrlPressed.value && !isSlashPressed.value && knownWordsSet.value.has(item.word)) {
        deleteKnownWord(item.word)
        return
    }

    if (isStudyMode.value) {
        openStudyModal(index)
        return
    }

    if (isSlashPressed.value) {
        markWordAsUncertain(item.word)
        return
    }
    if (isCtrlPressed.value) {
        deleteKnownWord(item.word)
    } else {
        markWordAsKnown(item.word)
    }

    celebrateWord(item, { event, index })
}

function handleWordContextMenu(item: WordWithSentence, event: MouseEvent) {
    if (isKeyboardMode.value) {
        return
    }

    activeWord.value = item.word
    calculatePanelPosition(event)
}

function calculatePanelPosition(event: MouseEvent) {
    const wordElement = event.currentTarget as HTMLElement;
    const panelWidth = 300; // min-width from CSS
    const screenWidth = window.innerWidth;
    const offsetLeft = wordElement.offsetLeft;

    if (screenWidth > offsetLeft + panelWidth) {
        panelPosition.value.left = 0;
    } else {
        panelPosition.value.left = offsetLeft + panelWidth - screenWidth + 30;
    }
}

function exportConfigToClipboard() {
    // Deduplicate each array independently
    const uniqueKnown = Array.from(new Set(knownWordsArray.value));
    const uniqueUncertain = Array.from(new Set(uncertainWordsArray.value));
    
    const config = {
        known: uniqueKnown,
        uncertain: uniqueUncertain,
        lastVocabulary: selectedVocabulary.value
    };
    const json = JSON.stringify(config, null, 2);
    const tempBtn = document.createElement('button');
    tempBtn.setAttribute('data-clipboard-text', json);
    document.body.appendChild(tempBtn);
    const clipboard = new Clipboard(tempBtn);
    tempBtn.click();
    clipboard.destroy();
    document.body.removeChild(tempBtn);
    alert('配置已复制到剪贴板！');
}

function resetProgress() {
    const shouldReset = window.confirm('确认清空已掌握和待复习记录吗？')
    if (!shouldReset) {
        return
    }

    knownWordsArray.value = []
    knownWordsSet.value = new Set()
    uncertainWordsArray.value = []
    uncertainWordsSet.value = new Set()
    localStorage.removeItem(KEY_LOCALSTORAGE_KNOWN)
    localStorage.removeItem(KEY_LOCALSTORAGE_UNCERTAIN)
    activeWord.value = null
    studyIndex.value = null

    alert('学习记录已重置。')
}

async function importConfigFromClipboard() {
    try {
        const text = await navigator.clipboard.readText();
        const config = JSON.parse(text);
        if (Array.isArray(config.known) && Array.isArray(config.uncertain)) {
            knownWordsArray.value = config.known;
            knownWordsSet.value = new Set(config.known);
            uncertainWordsArray.value = config.uncertain;
            uncertainWordsSet.value = new Set(config.uncertain);
            localStorage.setItem(KEY_LOCALSTORAGE_KNOWN, JSON.stringify(config.known));
            localStorage.setItem(KEY_LOCALSTORAGE_UNCERTAIN, JSON.stringify(config.uncertain));
            
            // Import last vocabulary if it exists
            if (config.lastVocabulary) {
                selectedVocabulary.value = config.lastVocabulary;
                await loadVocabulary(config.lastVocabulary);
            }
            
            alert('配置已导入！');
        } else {
            alert('剪贴板内容格式不正确');
        }
    } catch (e) {
        alert('读取或解析剪贴板内容失败');
    }
}
</script>

<template>
    <div :class="[
            'select-container',
            { 'container-bottom': !isToolPanelAtTop },
            { 'is-collapsed': isPanelCollapsed },
        ]">

        <div class="logo-wrapper">
            <div v-if="!isPanelCollapsed" class="logo-main">
                <img class="logo" src="./github-mark.png" alt="logo"/>
                <a class="link" target="_blank" href="https://github.com/KyleBing/vocabulary">GITHUB: VOCABULARY</a>
            </div>
            <button :class="['panel-toggle-btn', { collapsed: isPanelCollapsed }]" @click.stop="togglePanelCollapsed">
                <span class="panel-toggle-icon">⚙</span>
                <span>{{ isPanelCollapsed ? 'Setting' : '折叠' }}</span>
            </button>
        </div>

        <div class="select-content">
            <select v-model="selectedVocabulary" @change="handleVocabularyChange" class="form-select form-select-sm">
                <optgroup v-for="(group, groupName) in VOCABULARY_IMPORTS" :key="groupName" :label="groupName">
                    <option v-for="(_, name) in group" :key="name" :value="name">{{ name }}</option>
                </optgroup>
            </select>

            <div class="info-wrapper">
                <button type="button" class="info-item info-item-button" @click="openKnownWordsModal">
                    <div class="count">{{ knownWordsSet.size }}</div>
                    <div class="label">已掌握</div>
                </button>
                <div class="info-item">
                    <div class="count">{{ uncertainWordsSet.size }}</div>
                    <div class="label">待复习</div>
                </div>
                <div class="info-item">
                    <div class="count">{{ currentVocabulary.length }}</div>
                    <div class="label">此词库</div>
                </div>
            </div>
            <div class="mode-row">
                <button
                    @click="toggleStudyMode"
                    :class="['btn btn-sm', isStudyMode ? 'btn-success' : 'btn-outline-secondary']"
                >
                    学习模式：{{ isStudyMode ? '开' : '关' }}
                </button>
                <label :class="['keyboard-mode-toggle', { active: isKeyboardMode }]">
                    <input type="checkbox" :checked="isKeyboardMode" @change="toggleKeyboardMode">
                    <span class="keyboard-mode-toggle__track">
                        <span class="keyboard-mode-toggle__thumb"></span>
                    </span>
                    <span>键盘模式：{{ isKeyboardMode ? '开' : '关' }}</span>
                </label>
            </div>
            <div class="btn-wrapper">
                <button @click="importConfigFromClipboard" class="btn btn-secondary btn-sm">导入配置</button>
                <button @click="exportConfigToClipboard" class="btn btn-secondary btn-sm">导出配置</button>
                <button @click="resetProgress" class="btn btn-danger btn-sm">重置进度</button>
                <button @click="reloadPage" class="btn btn-warning btn-sm">刷新布局</button>
            </div>
        </div>



        <div 
            :class="['top-bottom-button', { 'up': isToolPanelAtTop, 'bottom': !isToolPanelAtTop }]"
            @click="isToolPanelAtTop = !isToolPanelAtTop" >
            <svg v-if="isToolPanelAtTop" xmlns="http://www.w3.org/2000/svg" width="16" height="16" fill="white" viewBox="0 0 16 16">
                <path d="M7.247 11.14L2.451 5.658C1.885 5.013 2.345 4 3.204 4h9.592a1 1 0 0 1 .753 1.659l-4.796 5.48a1 1 0 0 1-1.506 0z"/>
            </svg>
            <svg v-else xmlns="http://www.w3.org/2000/svg" width="16" height="16" fill="white" viewBox="0 0 16 16">
                <path d="M7.247 4.86l-4.796 5.481c-.566.647-.106 1.659.753 1.659h9.592a1 1 0 0 0 .753-1.659l-4.796-5.48a1 1 0 0 0-1.506 0z"/>
            </svg>
        </div>
    </div>


    <div class="word-list">
        <div :class="[
                'word-item',
                {known: knownWordsSet.has(item.word)},
                {uncertain: uncertainWordsSet.has(item.word)},
                {selected: keyboardCursorIndex === index},
                {'keyboard-mode': isKeyboardMode},
              ]"
             @click="handleWordClick(item, index, $event)"
             @contextmenu.prevent="handleWordContextMenu(item, $event)"
             v-for="(item, index) in currentVocabulary"
             :key="item.word"
             :ref="(element) => setWordItemRef(element, index)"
        >
            <div class="word">{{ item.word }}</div>


            <div class="translation-panel" v-if="activeWord === item.word" :style="`left: ${-panelPosition.left}px`">
                <div class="translation-list">
                    <div class="translation-item" v-for="translation in item.translations" :key="translation.translation">
                        <div class="type">{{ translation.type }}</div>
                        <div class="translation">{{ translation.translation }}</div>
                    </div>
                </div>
                <div class="sentence-list" v-if="item.sentences && item.sentences.length > 0">
                    <div class="sentence-item" v-for="sentence in item.sentences" :key="sentence.sentence">
                        <div class="sentence-en">{{ sentence.sentence }}</div>
                        <div class="sentence-cn">{{ sentence.translation }}</div>
                    </div>
                </div>
            </div>
        </div>
    </div>

    <div v-if="studyWord" class="study-modal-mask" @click.self="closeStudyModal">
        <div class="study-modal">
            <button type="button" class="study-close" @click.stop="closeStudyModal" aria-label="关闭弹窗">×</button>
            <Transition :name="studyTransitionName" mode="out-in">
                <div :key="studyWord.word" class="study-card">
                    <div class="study-hero">
                        <div class="study-copy">
                            <div class="study-tag">学习模式</div>
                            <div class="study-word">{{ studyWord.word }}</div>
                            <div class="study-pronunciation">{{ studyPhoneticText }}</div>
                            <button
                                v-if="studyChineseText"
                                type="button"
                                class="study-translation-toggle"
                                @click="isStudyChineseExpanded = !isStudyChineseExpanded"
                            >
                                {{ isStudyChineseExpanded ? '收起中文' : '显示中文' }}
                            </button>
                            <div v-if="studyChineseText && isStudyChineseExpanded" class="study-translation">{{ studyChineseText }}</div>
                            <div v-else-if="!studyChineseText" class="study-translation empty">当前词库暂无中文释义，将只播放英文。</div>
                            <div class="study-source">
                                <span v-for="source in studySourceText" :key="source">{{ source }}</span>
                            </div>
                        </div>
                        <div class="study-buddy" aria-hidden="true">
                            <span class="study-buddy__spark study-buddy__spark--1"></span>
                            <span class="study-buddy__spark study-buddy__spark--2"></span>
                            <span class="study-buddy__spark study-buddy__spark--3"></span>
                            <span class="study-buddy__shadow"></span>
                            <span class="study-buddy__halo"></span>
                            <span class="study-buddy__wand">
                                <span class="study-buddy__wand-stick"></span>
                                <span class="study-buddy__wand-star"></span>
                            </span>
                            <div class="study-buddy__body">
                                <span class="study-buddy__ear study-buddy__ear--left"></span>
                                <span class="study-buddy__ear study-buddy__ear--right"></span>
                                <span class="study-buddy__arm study-buddy__arm--left"></span>
                                <span class="study-buddy__arm study-buddy__arm--right"></span>
                                <span class="study-buddy__eye study-buddy__eye--left"></span>
                                <span class="study-buddy__eye study-buddy__eye--right"></span>
                                <span class="study-buddy__cheek study-buddy__cheek--left"></span>
                                <span class="study-buddy__cheek study-buddy__cheek--right"></span>
                                <span class="study-buddy__mouth"></span>
                                <span class="study-buddy__belly"></span>
                                <span class="study-buddy__foot study-buddy__foot--left"></span>
                                <span class="study-buddy__foot study-buddy__foot--right"></span>
                            </div>
                        </div>
                    </div>
                    <div class="study-nav">
                        <button @click="goToPreviousStudyWord" class="btn btn-outline-secondary btn-sm">上一个 ←</button>
                        <button @click="goToNextStudyWord" class="btn btn-outline-secondary btn-sm">下一个 →</button>
                    </div>
                    <div class="study-actions">
                        <button @click="playStudyWord" class="btn btn-secondary btn-sm">播放 Space</button>
                        <button @click="handleStudyKnow($event)" class="btn btn-success btn-sm">会 D / Enter</button>
                    </div>
                </div>
            </Transition>
        </div>
    </div>

    <div v-if="isKnownWordsModalVisible" class="study-modal-mask" @click.self="closeKnownWordsModal">
        <div class="known-modal">
            <div class="known-modal__header">
                <button type="button" class="study-close" @click.stop="closeKnownWordsModal" aria-label="关闭已掌握列表">×</button>
                <div class="known-modal__title">已掌握单词</div>
                <div class="known-modal__meta">{{ knownWordItems.length }} 个</div>
            </div>
            <div v-if="knownWordItems.length" class="known-modal__body">
                <div class="known-modal__tags">
                    <div v-for="item in knownWordItems" :key="item.word" class="known-tag">
                        <button
                            type="button"
                            class="known-tag__remove"
                            title="移出已掌握"
                            aria-label="移出已掌握"
                            @click="removeKnownWordFromList(item.word)"
                        >×</button>
                        <div class="known-tag__word">{{ item.word }}</div>
                        <div v-if="item.chinese" class="known-tag__translation">{{ item.chinese }}</div>
                    </div>
                </div>
            </div>
            <div v-else class="known-modal__body">
                <div class="known-modal__empty">还没有已掌握的单词。</div>
            </div>
        </div>
    </div>

    <div class="firework-layer" aria-hidden="true">
        <div :class="['celebration-wash', { active: isCelebrationWashVisible }]" />
        <div
            v-for="burst in fireworkBursts"
            :key="burst.id"
            class="firework-burst"
            :style="{ left: `${burst.x}px`, top: `${burst.y}px` }"
        >
            <span
                v-for="particle in burst.particles"
                :key="particle.id"
                class="firework-particle"
                :style="{
                    '--dx': particle.dx,
                    '--dy': particle.dy,
                    '--rotate': particle.rotate,
                    '--spark-size': particle.size,
                    '--spark-duration': particle.duration,
                    '--firework-color': particle.color,
                    '--firework-delay': particle.delay,
                }"
            />
        </div>
    </div>
</template>

<style scoped lang="scss">
@import "vocabulary";
</style>
