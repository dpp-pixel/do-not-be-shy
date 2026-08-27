import { useCallback, useEffect, useReducer, useRef, useState, type CSSProperties } from 'react'
import { File as TossFile, Share } from '@apps-in-toss/web-framework'
import stationCatalog from './data/stations.json'
import { getArrivals, type Arrival, type ArrivalSource, type StatusOnlyArrival } from './api'
import { initializeRecords, syncRecords } from './records'
import pullSound1 from './assets/sounds/pull-1.mp4'
import pullSound2 from './assets/sounds/pull-2.mp4'
import pullSound3 from './assets/sounds/pull-3.mp4'

type Screen = 'home' | 'find' | 'titles' | 'pull' | 'result'
type TrainChoice = { station: string; line: string; direction: string; lineColor: string; durationMs: number; isPractice?: boolean }
type State = TrainChoice & { screen: Screen; taps: number; startedAt: number }
type Action = { type: 'START'; train?: TrainChoice } | { type: 'SHOW_FIND' } | { type: 'SHOW_TITLES' } | { type: 'PULL' } | { type: 'FINISH' } | { type: 'HOME' }

type Station = { id: string; name: string; lines: string[] }
type Badge = { id: string; icon: string; name: string; description: string; condition: string }
type StationSupport = Record<string, { source: Exclude<ArrivalSource, 'empty'>; checkedAt: number }>

const pullSounds = [pullSound1, pullSound2, pullSound3]

const practiceTrain: TrainChoice = { station: '연습', line: '2호선', direction: '내선순환', lineColor: '#0e7a54', durationMs: 40_000, isPractice: true }
const initialState: State = { screen: 'home', taps: 0, startedAt: 0, ...practiceTrain }
const realtimeSupportedLines = new Set(['1호선', '2호선', '3호선', '4호선', '5호선', '6호선', '7호선', '8호선', '9호선', '수인분당', '신분당', '경의중앙', '경춘', '경강', '서해선', '공항', 'GTX-A', '신림선', '우이신설'])
const stations = stationCatalog as Station[]
const lineOrder = ['1호선', '2호선', '3호선', '4호선', '5호선', '6호선', '7호선', '8호선', '9호선', '인천1호선', '인천2호선', '수인분당', '신분당', '경의중앙', '경춘', '경강', '서해선', '공항', 'GTX-A', '신림선', '우이신설', '김포골드라인', '의정부', '에버라인', '자기부상']
const availableLines = lineOrder.filter(line => stations.some(station => station.lines.includes(line)))
const lineColors: Record<string, string> = {
  '1호선': '#0052a4', '2호선': '#00a84d', '3호선': '#ef7c1c', '4호선': '#00a5de', '5호선': '#996cac',
  '6호선': '#cd7c2f', '7호선': '#747f00', '8호선': '#e6186c', '9호선': '#bdb092', '인천1호선': '#7ca8d5',
  '인천2호선': '#ed8b00', '수인분당': '#f5a200', '신분당': '#d4003b', '경의중앙': '#77c4a3', '경춘': '#0c8e72',
  '경강': '#003da5', '서해선': '#8fc31f', '공항': '#0090d2', 'GTX-A': '#9a6292', '신림선': '#6789ca',
  '우이신설': '#b7c452', '김포골드라인': '#a17800', '의정부': '#f5a200', '에버라인': '#56ad2d', '자기부상': '#ffcd12',
}
const colorForLine = (line: string) => lineColors[line] ?? '#0e7a54'
const stationNameWithSuffix = (name: string) => name.endsWith('역') ? name : `${name}역`
const displayLineName = (line: string) => line === '공항' ? '공항철도' : line
const displayLineWithSupport = (line: string) => `${displayLineName(line)}${realtimeSupportedLines.has(line) ? '' : ' · 미지원'}`
const milestones: Record<number, string> = {
  50: '열차가 아주 미세하게 움직인 것 같습니다.',
  100: '열차가 당신의 재촉을 감지했습니다.',
  300: '기관사가 설명하기 어려운 압박감을 느낍니다.',
  500: '열차는 이미 최선을 다하고 있다는 입장입니다.',
}
const resultRemarkFor = (taps: number) => {
  const reached = Object.keys(milestones).map(Number).filter(count => taps >= count).sort((a, b) => b - a)[0]
  return reached ? milestones[reached] : '열차가 당신의 손길을 기다렸습니다.'
}
const basicTrainGrumbles = [
  '아, 가고 있다니까요… 쪼끔만요.',
  '저도 마음은 급해요. 진짜예요.',
  '잠깐만요, 문은 닫고 가야죠!',
]
const titleTrainGrumbles = [
  { threshold: 1, message: '방금 출발했는데 벌써 찾으셨어요?' },
  { threshold: 100, message: '저도 늦고 싶어서 늦는 건 아닌데요…' },
  { threshold: 1_000, message: '앞 열차한테도 살짝 말해보실래요?' },
  { threshold: 5_000, message: '신호가 안 바뀌어서 저도 속상해요…' },
  { threshold: 10_000, message: '오늘따라 유난히 재촉하시네요. 헤헤.' },
  { threshold: 50_000, message: '네네, 열심히 달리는 중이에요!' },
  { threshold: 100_000, message: '또 오셨네요. 손가락은 괜찮으세요?' },
  { threshold: 100_000, message: '그냥 제가 쪼끔 더 빨리 가볼게요. 됐죠?' },
]
const badgeTrainGrumbles: Record<string, string> = {
  'first-session': '어라, 방금 누가 뒤에서 민 것 같은데…',
  'hundred-taps': '오늘따라 바퀴가 괜히 가벼워요.',
  'five-hundred-taps': '저 조금 빨라진 것 같지 않아요? 아주 조금요.',
  'thousand-taps': '방금 10초가 어디로 사라졌죠?',
  'commute-worker': '분명 알람은 맞춰놨는데…',
  'line-collector': '어라, 여긴 제가 알던 노선이 아닌데요?',
  'regular-hauler': '여기 오면 괜히 아는 척하고 싶어져요.',
  'after-work-puller': '저도 오늘은 일찍 퇴근하고 싶어요…',
}
const defaultPullGrumbles = [
  '네, 방금 쬐끔 당겨졌어요.',
  '앗, 또 누르셨어요?',
  '이 정도면 움직인 걸로 쳐주세요.',
  '조금씩 가고 있다니까요…',
  '네네, 힘내서 가볼게요.',
]
const grumblePositions = ['side-left', 'side-right', 'bottom-left', 'bottom-right'] as const
const badges: Badge[] = [
  { id: 'first-session', icon: '🎟️', name: '일단 한 번 당겨봄', description: '대답은 없었지만 버튼은 확실히 눌렸어요.', condition: '한 세션 1회' },
  { id: 'hundred-taps', icon: '☝️', name: '백 번 말하면 오겠지', description: '100번 재촉해서 무려 0.1초를 당겼어요.', condition: '한 세션 100회' },
  { id: 'five-hundred-taps', icon: '💪', name: '열차와 밀당 실패', description: '1,000번 당겼는데 열차는 한 번도 밀지 않았어요.', condition: '한 세션 1,000회' },
  { id: 'thousand-taps', icon: '🧘', name: '생각을 멈춘 손가락', description: '10,000번쯤 누르니 이유가 중요하지 않아졌어요.', condition: '한 세션 10,000회' },
  { id: 'commute-worker', icon: '🌅', name: '회사 가기 전 선행근무', description: '회사에 가기도 전에 열차부터 당겨드렸어요.', condition: '평일 07~09시' },
  { id: 'line-collector', icon: '🗺️', name: '노선마다 한 번씩 참견', description: '서로 다른 5개 노선의 운행에 마음으로 개입했어요.', condition: '서로 다른 노선 5개' },
  { id: 'regular-hauler', icon: '📍', name: '이 역의 비공식 직원', description: '같은 역에서 5번이나 열차를 재촉했어요.', condition: '같은 역 5회' },
  { id: 'after-work-puller', icon: '🌇', name: '퇴근 열차 강제 소환술', description: '집에 갈 마음으로 열차를 직접 불러냈어요.', condition: '평일 18~24시' },
]
const readStringList = (key: string) => {
  try { return JSON.parse(localStorage.getItem(key) || '[]') as string[] } catch { return [] }
}
const readStationSupport = () => {
  try {
    const saved = JSON.parse(localStorage.getItem('dangyeocheol-station-support') || '{}') as StationSupport
    const fresh = Object.fromEntries(Object.entries(saved).filter(([, value]) => Date.now() - value.checkedAt < 24 * 60 * 60 * 1000))
    return fresh as StationSupport
  } catch { return {} }
}

function reducer(state: State, action: Action): State {
  if (action.type === 'START') {
    const train = action.train ?? practiceTrain
    return { ...state, ...train, isPractice: train.isPractice ?? false, screen: 'pull', taps: 0, startedAt: Date.now() }
  }
  if (action.type === 'SHOW_FIND') return { ...state, screen: 'find' }
  if (action.type === 'SHOW_TITLES') return { ...state, screen: 'titles' }
  if (action.type === 'PULL' && state.screen === 'pull') return { ...state, taps: state.taps + 1 }
  if (action.type === 'FINISH') return { ...state, screen: 'result' }
  if (action.type === 'HOME') return initialState
  return state
}

const formatArrival = (seconds: number) => seconds <= 15 ? '잠시 후 도착' : seconds < 60 ? `${seconds}초` : `${Math.floor(seconds / 60)}분 ${seconds % 60}초`
const arrivalHasReachedStation = (status: string) => /당역\s*도착|도착\s*완료/.test(status)
const formatSeconds = (ms: number) => formatArrival(Math.ceil(ms / 1000))
const formatPulled = (taps: number) => (taps / 1000).toFixed(3)
const trainAttitudeFor = (taps: number) => taps <= 100 ? '못 들은 척' : taps <= 500 ? '한 번 힐끔' : taps <= 1_000 ? '슬슬 눈치 봄' : taps <= 3_000 ? '부담 백배' : '저도 피해자예요'
const roundedRect = (context: CanvasRenderingContext2D, x: number, y: number, width: number, height: number, radius: number) => {
  context.beginPath()
  context.roundRect(x, y, width, height, radius)
  context.fill()
}
const createResultCard = async (state: State, title: string) => {
  const canvas = document.createElement('canvas')
  canvas.width = 1080
  canvas.height = 1350
  const context = canvas.getContext('2d')
  if (!context) throw new Error('결과 카드를 만들 수 없어요.')

  const background = context.createLinearGradient(0, 0, 1080, 1350)
  background.addColorStop(0, '#f9fffb')
  background.addColorStop(1, '#dff3e8')
  context.fillStyle = background
  context.fillRect(0, 0, 1080, 1350)
  context.fillStyle = 'rgba(14,122,84,.08)'
  context.beginPath(); context.arc(990, 90, 330, 0, Math.PI * 2); context.fill()
  context.beginPath(); context.arc(70, 1260, 260, 0, Math.PI * 2); context.fill()

  context.textAlign = 'center'
  context.fillStyle = '#0e7a54'
  context.font = '700 48px sans-serif'
  context.fillText('당겨철', 540, 105)
  context.fillStyle = '#61746c'
  context.font = '28px sans-serif'
  context.fillText('견인 작업 완료', 540, 158)

  context.fillStyle = '#ffffff'
  context.shadowColor = 'rgba(14,70,48,.16)'
  context.shadowBlur = 32
  context.shadowOffsetY = 15
  roundedRect(context, 105, 220, 870, 910, 54)
  context.shadowColor = 'transparent'

  context.fillStyle = state.lineColor
  context.beginPath(); context.arc(540, 330, 68, 0, Math.PI * 2); context.fill()
  context.fillStyle = '#ffffff'
  context.font = '700 42px sans-serif'
  context.fillText(state.line.replace('호선', '').slice(0, 2), 540, 346)

  context.fillStyle = '#132a21'
  context.font = '700 42px sans-serif'
  context.fillText(stationNameWithSuffix(state.station), 540, 448)
  context.fillStyle = '#718279'
  context.font = '27px sans-serif'
  context.fillText(`${displayLineName(state.line)} · ${state.direction}`, 540, 496)

  context.fillStyle = '#0a6546'
  context.font = '700 112px sans-serif'
  context.fillText(state.taps.toLocaleString(), 540, 675)
  context.fillStyle = '#52675e'
  context.font = '32px sans-serif'
  context.fillText('번 당겼습니다', 540, 728)

  context.fillStyle = '#edf8f2'
  roundedRect(context, 175, 786, 730, 138, 30)
  context.fillStyle = '#73847c'
  context.font = '25px sans-serif'
  context.fillText('내가 당긴 시간', 350, 836)
  context.fillText('열차의 태도', 730, 836)
  context.fillStyle = '#0e7a54'
  context.font = '700 39px sans-serif'
  context.fillText(`${formatPulled(state.taps)}초`, 350, 886)
  context.fillStyle = state.lineColor
  context.fillText(trainAttitudeFor(state.taps), 730, 886)

  context.fillStyle = '#52675e'
  context.font = '27px sans-serif'
  context.fillText('정말 열심히 하셨지만 열차는 제시간에 왔습니다.', 540, 994)
  context.fillStyle = '#0e7a54'
  context.font = '700 30px sans-serif'
  context.fillText(`🏷️ ${title}`, 540, 1060)

  context.fillStyle = '#718279'
  context.font = '25px sans-serif'
  context.fillText('열차는 전기로, 우리는 마음으로 당깁니다.', 540, 1230)
  return await new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('이미지 저장에 실패했어요.')), 'image/png'))
}
const blobToBase64 = (blob: Blob) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader()
  reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '')
  reader.onerror = () => reject(reader.error)
  reader.readAsDataURL(blob)
})
const titleTiers = [
  { threshold: 0, name: '아직 손가락이 깨끗한 사람', description: '열차를 당기기 전의 평온한 상태입니다.' },
  { threshold: 1, name: '열차를 한 번 재촉한 사람', description: '첫 재촉은 늘 작고 소중하며 아무 영향도 없습니다.' },
  { threshold: 100, name: '기관사 몰래 돕는 중', description: '기관사는 도움을 요청한 적이 없습니다.' },
  { threshold: 1_000, name: '열차와 기싸움 중', description: '열차는 당신이 왜 이러는지 아직 모릅니다.' },
  { threshold: 5_000, name: '손가락만 기관차', description: '열차보다 먼저 손가락에서 증기가 날 것 같아요.' },
  { threshold: 10_000, name: '수도권 비공식 견인왕', description: '어디에서도 인정하지 않았지만 일단 왕입니다.' },
  { threshold: 50_000, name: '열차보다 바쁜 손가락', description: '열차는 한 칸 움직였고 손가락은 오만 번 움직였습니다.' },
  { threshold: 100_000, name: '인간 동력 보조 엔진', description: '열차는 전기로 가지만 마음만큼은 당신이 끌고 있습니다.' },
]
const titleFor = (total: number) => [...titleTiers].reverse().find(title => total >= title.threshold) ?? titleTiers[0]

function App() {
  const [state, dispatch] = useReducer(reducer, initialState)
  const [now, setNow] = useState(Date.now())
  const [message, setMessage] = useState('열차가 당신의 손길을 기다립니다.')
  const [pullBadgeGrumble, setPullBadgeGrumble] = useState<string | null>(null)
  const [soundEnabled, setSoundEnabled] = useState(() => localStorage.getItem('dangyeocheol-sound-enabled') !== 'false')
  const [grumbleIndex, setGrumbleIndex] = useState(0)
  const [grumblePosition, setGrumblePosition] = useState<(typeof grumblePositions)[number]>('side-left')
  const [query, setQuery] = useState('')
  const [selectedLine, setSelectedLine] = useState('전체')
  const [selectedStationId, setSelectedStationId] = useState<string | null>(null)
  const [arrivals, setArrivals] = useState<Arrival[]>([])
  const [statusOnlyArrivals, setStatusOnlyArrivals] = useState<StatusOnlyArrival[]>([])
  const [arrivalLoading, setArrivalLoading] = useState(false)
  const [arrivalError, setArrivalError] = useState('')
  const [arrivalRetry, setArrivalRetry] = useState(0)
  const [arrivalFetchedAt, setArrivalFetchedAt] = useState(Date.now())
  const [arrivalClock, setArrivalClock] = useState(Date.now())
  const [newBadgeIds, setNewBadgeIds] = useState<string[]>([])
  const [newTitleThresholds, setNewTitleThresholds] = useState<number[]>([])
  const [stationSupport, setStationSupport] = useState<StationSupport>(readStationSupport)
  const [recordRevision, setRecordRevision] = useState(0)
  const [shareMessage, setShareMessage] = useState('')
  const [speedVariant, setSpeedVariant] = useState(1)
  const lineFiltersRef = useRef<HTMLDivElement>(null)
  const savedRef = useRef(false)
  const lastPullSoundRef = useRef(-1)
  const lastBadgeGrumbleRef = useRef(-1)
  const imminentArrivalIdsRef = useRef(new Set<string>())
  const arrivalFetchedAtRef = useRef(Date.now())
  const heardImminentIdsRef = useRef(new Set<string>())
  const resultSoundPlayedRef = useRef(false)
  const badgeSoundPlayedRef = useRef(false)
  const lastSpeedVariantRef = useRef(1)
  const remaining = state.screen === 'pull' ? Math.max(0, state.durationMs - (now - state.startedAt)) : 0
  const trainPosition = 10 + (1 - remaining / state.durationMs) * 80
  const selectedStationForApi = stations.find(station => station.id === selectedStationId)
  const selectedLineForApi = selectedStationForApi ? (selectedLine === '전체' ? selectedStationForApi.lines[0] : selectedLine) : ''
  const homeRealTotal = Number(localStorage.getItem('dangyeocheol-real-total') || 0) + recordRevision * 0
  const unlockedTrainGrumbles = [
    ...basicTrainGrumbles,
    ...titleTrainGrumbles.filter(grumble => homeRealTotal >= grumble.threshold).map(grumble => grumble.message),
  ]
  const supportKey = (station: Station, line: string) => `${station.id}|${line}`
  const playUiChime = useCallback((notes: Array<{ frequency: number; delay?: number; duration?: number; volume?: number; type?: OscillatorType }>) => {
    if (!soundEnabled) return
    const audioContext = new AudioContext()
    notes.forEach(note => {
      const oscillator = audioContext.createOscillator()
      const gain = audioContext.createGain()
      const startsAt = audioContext.currentTime + (note.delay ?? 0)
      const duration = note.duration ?? 0.16
      oscillator.type = note.type ?? 'sine'
      oscillator.frequency.value = note.frequency
      gain.gain.setValueAtTime(0.0001, startsAt)
      gain.gain.exponentialRampToValueAtTime(note.volume ?? 0.08, startsAt + 0.015)
      gain.gain.exponentialRampToValueAtTime(0.0001, startsAt + duration)
      oscillator.connect(gain).connect(audioContext.destination)
      oscillator.start(startsAt)
      oscillator.stop(startsAt + duration + 0.02)
    })
    window.setTimeout(() => void audioContext.close(), 800)
  }, [soundEnabled])
  const supportFor = (station: Station, line: string) => stationSupport[supportKey(station, line)]?.source
  const downloadResultBlob = (blob: Blob) => {
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `당겨철-${state.station}-${state.taps}회.png`
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  const saveResultImage = async (title: string) => {
    try {
      const blob = await createResultCard(state, title)
      const fileName = `당겨철-${state.station}-${state.taps}회.png`
      if (TossFile.saveBase64.isSupported()) {
        await TossFile.saveBase64({ data: await blobToBase64(blob), fileName, mimeType: 'image/png' })
        setShareMessage('결과 이미지를 기기에 저장했어요.')
      } else {
        downloadResultBlob(blob)
        setShareMessage('이미지 다운로드를 요청했어요.')
      }
    } catch {
      setShareMessage('이미지 저장에 실패했어요. 다시 눌러주세요.')
    }
  }
  const shareResult = async (title: string) => {
    const shareText = `${stationNameWithSuffix(state.station)} 열차를 ${state.taps.toLocaleString()}번 당겼어요. 실제 열차는 제시간에 왔습니다.`
    try {
      const blob = await createResultCard(state, title)
      const file = new File([blob], `당겨철-${state.station}-${state.taps}회.png`, { type: 'image/png' })
      const shareData = { title: '당겨철 견인 결과', text: shareText, files: [file] }
      if (navigator.share && (!navigator.canShare || navigator.canShare({ files: [file] }))) {
        try {
          await navigator.share(shareData)
          setShareMessage('결과 이미지를 공유했어요.')
          return
        } catch (error) {
          if (error instanceof DOMException && error.name === 'AbortError') return
        }
      }
      await Share.sendMessage({ message: shareText })
      setShareMessage('기기 공유창을 열었어요. 이미지는 저장 버튼으로 보관할 수 있어요.')
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return
      setShareMessage('공유창을 열지 못했어요. 이미지 저장을 이용해주세요.')
    }
  }
  const displayStationLines = (station: Station) => station.lines.map(line => {
    if (!realtimeSupportedLines.has(line)) return `${displayLineName(line)} · 미지원`
    const source = supportFor(station, line)
    return `${displayLineName(line)}${source === 'neighbor' ? ' · 인접 역 추정' : source === 'unsupported' ? ' · 직접 미지원' : ''}`
  }).join(' / ')

  useEffect(() => {
    if (state.screen !== 'home') return
    setGrumbleIndex(index => index % unlockedTrainGrumbles.length)
    const grumbleTimer = window.setInterval(() => {
      setGrumbleIndex(index => (index + 1) % unlockedTrainGrumbles.length)
      setGrumblePosition(previous => {
        const candidates = grumblePositions.filter(position => position !== previous)
        return candidates[Math.floor(Math.random() * candidates.length)]
      })
    }, 3_200)
    return () => window.clearInterval(grumbleTimer)
  }, [state.screen, unlockedTrainGrumbles.length])

  useEffect(() => {
    initializeRecords().then(synced => {
      if (synced) setRecordRevision(revision => revision + 1)
    })
  }, [])

  useEffect(() => {
    if (state.screen !== 'find' || !selectedStationForApi || !selectedLineForApi) {
      imminentArrivalIdsRef.current.clear()
      setArrivals([])
      setStatusOnlyArrivals([])
      setArrivalError('')
      return
    }
    if (!realtimeSupportedLines.has(selectedLineForApi)) {
      imminentArrivalIdsRef.current.clear()
      setArrivals([])
      setStatusOnlyArrivals([])
      setArrivalLoading(false)
      setArrivalError('')
      return
    }
    const controller = new AbortController()
    let firstRequest = true
    const refresh = () => {
      if (firstRequest) setArrivalLoading(true)
      setArrivalError('')
      getArrivals(selectedStationForApi.name, selectedLineForApi, controller.signal)
        .then(result => {
          const fetchedAt = Date.now()
          setArrivals(previous => {
            const elapsed = Math.floor((fetchedAt - arrivalFetchedAtRef.current) / 1000)
            const previousById = new Map(previous.map(arrival => [arrival.id, arrival]))
            const incomingIds = new Set(result.arrivals.map(arrival => arrival.id))
            const hasReachedStation = (arrival: Arrival) => arrivalHasReachedStation(arrival.status)
              || result.statusOnly.some(statusArrival => arrivalHasReachedStation(statusArrival.status)
                && (statusArrival.id === arrival.id || (statusArrival.bound === arrival.bound && statusArrival.direction === arrival.direction)))
            const next = result.arrivals
              .filter(arrival => !hasReachedStation(arrival))
              .map(arrival => {
                if (!imminentArrivalIdsRef.current.has(arrival.id)) return arrival
                const oldArrival = previousById.get(arrival.id)
                const oldRemaining = oldArrival ? Math.max(0, oldArrival.seconds - elapsed) : 15
                return { ...arrival, seconds: Math.min(15, oldRemaining, arrival.seconds) }
              })
            previous.forEach(arrival => {
              if (!imminentArrivalIdsRef.current.has(arrival.id) || incomingIds.has(arrival.id) || hasReachedStation(arrival)) return
              const seconds = Math.max(0, arrival.seconds - elapsed)
              next.push({ ...arrival, seconds })
            })
            const visible = (['상행', '하행'] as const).flatMap(bound => next
              .filter(arrival => arrival.bound === bound)
              .sort((a, b) => a.seconds - b.seconds)
              .slice(0, 2)
              .map((arrival, index) => ({ ...arrival, order: (index + 1) as 1 | 2 })))
            imminentArrivalIdsRef.current = new Set(visible.filter(arrival => arrival.seconds <= 15).map(arrival => arrival.id))
            const newlyImminent = visible.filter(arrival => arrival.seconds <= 15 && !heardImminentIdsRef.current.has(arrival.id))
            if (newlyImminent.length > 0) {
              newlyImminent.forEach(arrival => heardImminentIdsRef.current.add(arrival.id))
              playUiChime([{ frequency: 659.25, duration: 0.14 }, { frequency: 880, delay: 0.12, duration: 0.22 }])
            }
            return visible
          })
          setStatusOnlyArrivals(result.statusOnly)
          if (result.source !== 'empty') {
            const source = result.source
            setStationSupport(previous => {
              const next = { ...previous, [supportKey(selectedStationForApi, selectedLineForApi)]: { source, checkedAt: fetchedAt } }
              localStorage.setItem('dangyeocheol-station-support', JSON.stringify(next))
              return next
            })
          }
          setArrivalFetchedAt(fetchedAt)
          arrivalFetchedAtRef.current = fetchedAt
          setArrivalClock(fetchedAt)
        })
        .catch(error => {
          if (error instanceof DOMException && error.name === 'AbortError') return
          if (firstRequest) { setArrivals([]); setStatusOnlyArrivals([]) }
          setArrivalError(error instanceof Error ? error.message : '도착정보를 불러오지 못했어요.')
        })
        .finally(() => {
          if (!controller.signal.aborted) setArrivalLoading(false)
          firstRequest = false
        })
    }
    refresh()
    const refreshTimer = window.setInterval(refresh, 15_000)
    return () => { controller.abort(); window.clearInterval(refreshTimer) }
  }, [state.screen, selectedStationId, selectedStationForApi, selectedLineForApi, arrivalRetry, playUiChime])

  useEffect(() => {
    if (state.screen !== 'find' || !selectedStationId) return
    const clockTimer = window.setInterval(() => setArrivalClock(Date.now()), 1_000)
    return () => window.clearInterval(clockTimer)
  }, [state.screen, selectedStationId])

  useEffect(() => {
    if (state.screen !== 'pull') return
    const timer = window.setInterval(() => setNow(Date.now()), 100)
    return () => window.clearInterval(timer)
  }, [state.screen])

  useEffect(() => {
    if (state.screen === 'pull' && remaining === 0) dispatch({ type: 'FINISH' })
  }, [remaining, state.screen])

  useEffect(() => {
    if (milestones[state.taps]) setMessage(milestones[state.taps])
  }, [state.taps])

  useEffect(() => {
    if (state.screen !== 'result' || newTitleThresholds.length === 0) return
    navigator.vibrate?.([35, 45, 65])
    if (!soundEnabled) return
    const AudioContextClass = window.AudioContext
    const audioContext = new AudioContextClass()
    const notes = [523.25, 659.25, 783.99]
    notes.forEach((frequency, index) => {
      const oscillator = audioContext.createOscillator()
      const gain = audioContext.createGain()
      const startsAt = audioContext.currentTime + index * 0.11
      oscillator.type = 'sine'
      oscillator.frequency.value = frequency
      gain.gain.setValueAtTime(0.0001, startsAt)
      gain.gain.exponentialRampToValueAtTime(0.12, startsAt + 0.025)
      gain.gain.exponentialRampToValueAtTime(0.0001, startsAt + 0.32)
      oscillator.connect(gain).connect(audioContext.destination)
      oscillator.start(startsAt)
      oscillator.stop(startsAt + 0.34)
    })
    const closeTimer = window.setTimeout(() => void audioContext.close(), 750)
    return () => { window.clearTimeout(closeTimer); void audioContext.close() }
  }, [state.screen, newTitleThresholds.length, soundEnabled])

  useEffect(() => {
    if (state.screen !== 'result' || resultSoundPlayedRef.current) return
    resultSoundPlayedRef.current = true
    playUiChime([
      { frequency: 392, duration: 0.18, volume: 0.055 },
      { frequency: 523.25, delay: 0.13, duration: 0.28, volume: 0.07 },
    ])
  }, [state.screen, playUiChime])

  useEffect(() => {
    if (state.screen !== 'result' || newBadgeIds.length === 0 || newTitleThresholds.length > 0 || badgeSoundPlayedRef.current) return
    badgeSoundPlayedRef.current = true
    const badgeTimer = window.setTimeout(() => playUiChime([
      { frequency: 740, duration: 0.07, type: 'triangle', volume: 0.06 },
      { frequency: 988, delay: 0.065, duration: 0.12, type: 'triangle', volume: 0.075 },
    ]), 320)
    return () => window.clearTimeout(badgeTimer)
  }, [state.screen, newBadgeIds.length, newTitleThresholds.length, playUiChime])

  useEffect(() => {
    if (state.screen !== 'result' || savedRef.current) return
    savedRef.current = true
    if (state.isPractice) {
      const practiceTotal = Number(localStorage.getItem('dangyeocheol-practice-total') || 0) + state.taps
      const practiceSessions = Number(localStorage.getItem('dangyeocheol-practice-sessions') || 0) + 1
      localStorage.setItem('dangyeocheol-practice-total', String(practiceTotal))
      localStorage.setItem('dangyeocheol-practice-sessions', String(practiceSessions))
      setNewBadgeIds([])
      void syncRecords().then(synced => { if (synced) setRecordRevision(revision => revision + 1) })
      return
    }
    const previousTotal = Number(localStorage.getItem('dangyeocheol-real-total') || 0)
    const total = previousTotal + state.taps
    localStorage.setItem('dangyeocheol-real-total', String(total))
    setNewTitleThresholds(titleTiers.filter(title => title.threshold > previousTotal && title.threshold <= total).map(title => title.threshold))
    const sessions = Number(localStorage.getItem('dangyeocheol-real-sessions') || 0) + 1
    localStorage.setItem('dangyeocheol-real-sessions', String(sessions))
    const visitedLines = new Set(readStringList('dangyeocheol-lines'))
    visitedLines.add(state.line)
    localStorage.setItem('dangyeocheol-lines', JSON.stringify([...visitedLines]))
    let stationCounts: Record<string, number> = {}
    try { stationCounts = JSON.parse(localStorage.getItem('dangyeocheol-station-counts') || '{}') } catch { stationCounts = {} }
    const stationRecordKey = `${state.station}|${state.line}`
    stationCounts[stationRecordKey] = (stationCounts[stationRecordKey] || 0) + 1
    localStorage.setItem('dangyeocheol-station-counts', JSON.stringify(stationCounts))
    const nowDate = new Date()
    const earned = [
      state.taps >= 1 && 'first-session', state.taps >= 100 && 'hundred-taps', state.taps >= 1_000 && 'five-hundred-taps',
      state.taps >= 10_000 && 'thousand-taps', nowDate.getDay() >= 1 && nowDate.getDay() <= 5 && nowDate.getHours() >= 7 && nowDate.getHours() < 9 && 'commute-worker',
      visitedLines.size >= 5 && 'line-collector', Object.values(stationCounts).some(count => count >= 5) && 'regular-hauler',
      nowDate.getDay() >= 1 && nowDate.getDay() <= 5 && nowDate.getHours() >= 18 && 'after-work-puller',
    ].filter(Boolean) as string[]
    const previousBadges = readStringList('dangyeocheol-real-badges')
    const newlyEarned = earned.filter(id => !previousBadges.includes(id))
    localStorage.setItem('dangyeocheol-real-badges', JSON.stringify([...new Set([...previousBadges, ...earned])]))
    setNewBadgeIds(newlyEarned)
    void syncRecords().then(synced => { if (synced) setRecordRevision(revision => revision + 1) })
  }, [state.screen, state.taps, state.line, state.station, state.isPractice])

  const start = (train?: TrainChoice) => { savedRef.current = false; resultSoundPlayedRef.current = false; badgeSoundPlayedRef.current = false; setNewBadgeIds([]); setNewTitleThresholds([]); setPullBadgeGrumble(null); setNow(Date.now()); setMessage('열차가 당신의 손길을 기다립니다.'); dispatch({ type: 'START', train }) }
  const openFind = () => { setQuery(''); setSelectedLine('전체'); setSelectedStationId(null); dispatch({ type: 'SHOW_FIND' }) }
  const liveArrivalSeconds = (arrival: Arrival) => Math.max(0, arrival.seconds - Math.floor((arrivalClock - arrivalFetchedAt) / 1000))
  const chooseTrain = (station: Station, arrival: Arrival, line = station.lines[0]) => {
    playUiChime([{ frequency: 1046.5, duration: 0.08, type: 'square', volume: 0.035 }, { frequency: 1318.5, delay: 0.075, duration: 0.12, volume: 0.05 }])
    const recentIds = readStringList('dangyeocheol-recent-stations').filter(id => id !== station.id)
    localStorage.setItem('dangyeocheol-recent-stations', JSON.stringify([station.id, ...recentIds].slice(0, 5)))
    start({ station: station.name, line, direction: arrival.direction, lineColor: colorForLine(line), durationMs: Math.max(1, liveArrivalSeconds(arrival)) * 1000 })
  }
  const pull = () => {
    const speedVariants = [1, 2, 3].filter(variant => variant !== lastSpeedVariantRef.current)
    const nextSpeedVariant = speedVariants[Math.floor(Math.random() * speedVariants.length)]
    lastSpeedVariantRef.current = nextSpeedVariant
    setSpeedVariant(nextSpeedVariant)
    if (soundEnabled) {
      const candidates = pullSounds.map((_, index) => index).filter(index => index !== lastPullSoundRef.current)
      const soundIndex = candidates[Math.floor(Math.random() * candidates.length)]
      lastPullSoundRef.current = soundIndex
      const sound = new Audio(pullSounds[soundIndex])
      sound.volume = 0.55
      void sound.play().catch(() => undefined)
    }
    const unlockedBadgeGrumbles = readStringList('dangyeocheol-real-badges')
      .map(id => badgeTrainGrumbles[id])
      .filter((badgeMessage): badgeMessage is string => Boolean(badgeMessage))
    const pullGrumbles = [...defaultPullGrumbles, ...unlockedBadgeGrumbles]
    const grumbleCandidates = pullGrumbles
      .map((_, index) => index)
      .filter(index => pullGrumbles.length === 1 || index !== lastBadgeGrumbleRef.current)
    const grumbleIndex = grumbleCandidates[Math.floor(Math.random() * grumbleCandidates.length)]
    lastBadgeGrumbleRef.current = grumbleIndex
    setPullBadgeGrumble(pullGrumbles[grumbleIndex])
    dispatch({ type: 'PULL' })
    if ((state.taps + 1) % 100 === 0) navigator.vibrate?.(18)
  }

  if (state.screen === 'home') return <main className="screen screen-home">
    <div className="topbar"><span className="logo">당겨철</span><span className="tag">beta</span><button className="my-title-link" onClick={() => dispatch({ type: 'SHOW_TITLES' })}>🏷️ 내 칭호</button></div>
    <section className="hero">
      <div className="hero-visual"><span className="hero-user-bubble"><small>나</small><strong>빨리 와…</strong><em>아니, 내가 당길게.</em></span><span className={`hero-bubble ${grumblePosition}`} key={`${grumbleIndex}-${grumblePosition}`}>{unlockedTrainGrumbles[grumbleIndex]}</span><div className="hero-emoji" aria-hidden="true">🚇</div></div>
      <p className="eyebrow">열차를 기다리는 가장 비효율적인 방법</p>
      <h1>열차가 안 와서<br /><em>직접 당기겠습니다</em></h1>
      <p className="lead">한 번에 무려 <b>0.001초</b>씩.<br /><span>1,000번 누르면 1초예요. 실제 열차는 이 사실을 모릅니다.</span></p>
    </section>
    <div className="actions">
      <button className="btn btn-primary" onClick={openFind}>내 열차 직접 당기기<span className="arrow">→</span></button>
      <button className="btn btn-ghost btn-find" onClick={() => start()}>연습 열차부터 당겨보기<span className="arrow">→</span></button>
    </div>
  </main>

  if (state.screen === 'find') {
    const normalizedQuery = query.trim().replace(/역$/, '')
    const filteredStations = stations.filter(station => {
      const matchesQuery = !normalizedQuery || station.name.includes(normalizedQuery)
      const matchesLine = selectedLine === '전체' || station.lines.includes(selectedLine)
      return matchesQuery && matchesLine
    })
    const results = filteredStations
    const selectedStation = stations.find(station => station.id === selectedStationId)
    const legacyRecentId = localStorage.getItem('dangyeocheol-recent-station')
    const recentIds = readStringList('dangyeocheol-recent-stations')
    if (legacyRecentId && !recentIds.includes(legacyRecentId)) recentIds.push(legacyRecentId)
    const recentStations = recentIds.slice(0, 5).map(id => stations.find(station => station.id === id)).filter((station): station is Station => Boolean(station))
    const visibleRecentStations = recentStations.filter(station => selectedLine === '전체' || station.lines.includes(selectedLine))
    return <main className={`screen screen-find ${selectedStation ? 'has-selection' : 'station-browser'}`}>
      <header className="find-header">
        <button className="icon-btn" onClick={() => dispatch({ type: 'HOME' })} aria-label="처음으로">‹</button>
        <div><h1>기다리는 열차 찾기</h1><p>지금 서 있는 역을 골라주세요</p></div>
        <button className="header-title-link" onClick={() => dispatch({ type: 'SHOW_TITLES' })}>🏷️ 내 칭호</button>
      </header>
      <label className="search-box"><span>⌕</span><input value={query} onChange={event => { setQuery(event.target.value); setSelectedStationId(null) }} placeholder="역 이름 검색" /><button className={query ? '' : 'hidden'} onClick={() => setQuery('')} aria-label="검색어 지우기">×</button></label>
      <div className="line-filter-wrap">
        <button className="filter-scroll filter-scroll-left" onClick={() => lineFiltersRef.current?.scrollBy({ left: -220, behavior: 'smooth' })} aria-label="이전 호선 보기">‹</button>
        <div className="line-filters" ref={lineFiltersRef} aria-label="호선 필터">{['전체', ...availableLines].map(line => <button key={line} className={`${selectedLine === line ? 'line-filter active' : 'line-filter'} ${line !== '전체' && !realtimeSupportedLines.has(line) ? 'unsupported' : ''}`} onClick={() => { setSelectedLine(line); setSelectedStationId(null) }}><span style={{ background: line === '전체' ? 'currentColor' : colorForLine(line) }} />{line === '전체' ? '전체' : displayLineWithSupport(line)}</button>)}</div>
        <button className="filter-scroll filter-scroll-right" onClick={() => lineFiltersRef.current?.scrollBy({ left: 220, behavior: 'smooth' })} aria-label="다음 호선 보기">›</button>
      </div>
      {!query && visibleRecentStations.length > 0 && <section className="recent"><h2>최근 찾은 역 · 최대 5개</h2><div className="recent-list">{visibleRecentStations.map(station => <button className="recent-chip" key={station.id} onClick={() => setSelectedStationId(station.id)}><span style={{ background: colorForLine(selectedLine === '전체' ? station.lines[0] : selectedLine) }} />{stationNameWithSuffix(station.name)}</button>)}</div></section>}
      {!selectedStation && <section className="station-list"><div className="station-list-heading"><h2>{query || selectedLine !== '전체' ? `검색 결과 · ${filteredStations.length}개` : `전체 수도권 역 · ${stations.length}개`}</h2><span>↕ 바를 드래그해 탐색</span></div><div className="station-results-scroll">{results.map(station => { const supported = station.lines.some(line => realtimeSupportedLines.has(line)); const neighborBased = station.lines.some(line => supportFor(station, line) === 'neighbor'); const stationUnsupported = station.lines.some(line => supportFor(station, line) === 'unsupported'); return <button className={`station-item ${supported ? '' : 'unsupported'}`} key={station.id} onClick={() => setSelectedStationId(station.id)}><span className="station-line" style={{ background: colorForLine(selectedLine === '전체' ? station.lines[0] : selectedLine) }} /> <span className="station-name"><b>{stationNameWithSuffix(station.name)}{!supported || stationUnsupported ? <em>실시간 미지원</em> : neighborBased ? <em>인접 역 추정</em> : null}</b><small>{displayStationLines(station)}</small></span><span className="chevron">›</span></button> })}{results.length === 0 && <div className="empty-state"><b>조건에 맞는 역이 없어요</b><p>역 이름이나 호선 필터를 바꿔보세요.</p><button onClick={() => { setQuery(''); setSelectedLine('전체') }}>필터 초기화</button></div>}</div></section>}
      {selectedStation && (() => {
        const chosenLine = selectedLine === '전체' ? selectedStation.lines[0] : selectedLine
        const lineSupported = realtimeSupportedLines.has(chosenLine)
        const hasAnyArrival = arrivals.length > 0 || statusOnlyArrivals.length > 0
        return <section className="train-picker">
          <button className="change-station" onClick={() => setSelectedStationId(null)}>‹ 다른 역 선택</button>
          <div className="selected-station"><span style={{ background: colorForLine(chosenLine) }}>{chosenLine.replace('호선', '').slice(0, 2)}</span><div><h2>{stationNameWithSuffix(selectedStation.name)}</h2><p>{displayStationLines(selectedStation)}</p></div></div>
          {selectedStation.lines.length > 1 && <div className="station-line-picker" aria-label="조회할 노선">{selectedStation.lines.map(line => <button key={line} className={`${chosenLine === line ? 'active' : ''} ${realtimeSupportedLines.has(line) ? '' : 'unsupported'}`} onClick={() => setSelectedLine(line)}><span style={{ background: colorForLine(line) }} />{displayLineWithSupport(line)}</button>)}</div>}
          <p className={lineSupported && supportFor(selectedStation, chosenLine) !== 'unsupported' ? 'live-notice' : 'unsupported-notice'}>{lineSupported ? supportFor(selectedStation, chosenLine) === 'neighbor' ? '● 인접 역 정보로 추정 중 · 15초마다 재확인' : supportFor(selectedStation, chosenLine) === 'unsupported' ? '● 이 역의 직접 정보 미지원 · 인접 역 확인 중' : '● 실시간 감소 중 · 15초마다 위치 보정' : '실시간 정보 미지원 노선'}</p><h3>{lineSupported ? '어느 열차를 기다리세요?' : '아직 이 열차는 당길 수 없어요'}</h3>
          {!lineSupported ? <div className="arrival-state unsupported"><b>{displayLineName(chosenLine)}은 실시간 정보를 받지 못해요</b><p>역은 검색할 수 있지만 열차 도착정보는 제공되지 않습니다. 환승역이라면 위에서 지원 노선을 선택해 주세요.</p></div>
            : arrivalLoading ? <div className="arrival-state"><b>열차 위치 확인 중…</b><p>서울시 관제망에 살짝 물어보고 있어요.</p></div>
            : arrivalError && !hasAnyArrival ? <div className="arrival-state error"><b>도착정보를 못 불러왔어요</b><p>{arrivalError}</p><button onClick={() => setArrivalRetry(value => value + 1)}>다시 불러오기</button></div>
            : !hasAnyArrival ? <div className="arrival-state"><b>지금 표시할 열차가 없어요</b><p>서울시 API 제공 범위 밖이거나 운행 정보가 없는 역일 수 있어요. 환승역이라면 위에서 다른 노선을 눌러보세요.</p></div>
            : (['상행', '하행'] as const).map(bound => {
              const boundArrivals = arrivals.filter(arrival => arrival.bound === bound)
              const boundStatusOnly = statusOnlyArrivals.filter(arrival => arrival.bound === bound)
              const visibleStatusOnly = boundStatusOnly.slice(0, Math.max(0, 2 - boundArrivals.length))
              const count = boundArrivals.length + visibleStatusOnly.length
              return <div className="bound-group" key={bound}><div className="bound-title"><b>{bound}</b><span>확인된 열차 {count}개</span></div>
                {boundArrivals.map(arrival => <button className="train-card" key={arrival.id} onClick={() => chooseTrain(selectedStation, arrival, chosenLine)}><div><span className="train-order">{arrival.order === 1 ? '가장 가까운 열차' : '다음 열차'}{arrival.fallback ? ` · ${arrival.basisStation}역 기준 추정` : arrival.estimated ? ` · 역간 ${chosenLine === '공항' ? 3 : 2}분 추정` : ''}</span><b>{arrival.direction}</b><small>{arrival.status}</small></div><strong>{arrival.estimated && liveArrivalSeconds(arrival) > 15 ? '약 ' : ''}{formatArrival(liveArrivalSeconds(arrival))}</strong><span className="chevron">›</span></button>)}
                {visibleStatusOnly.map(arrival => <div className="train-card train-card-status" key={arrival.id}><div><span className="train-order">운행 정보 확인</span><b>{arrival.direction}</b><small>{arrival.status}</small></div><strong>시간 미제공</strong></div>)}
                {count === 0 && <p className="no-bound-train">{bound} 열차가 레이더 밖으로 도망갔어요. 잠시 후 다시 잡아볼게요.</p>}
              </div>
            })}
        </section>
      })()}
    </main>
  }

  if (state.screen === 'titles') {
    const realTotal = Number(localStorage.getItem('dangyeocheol-real-total') || 0)
    const practiceTotal = Number(localStorage.getItem('dangyeocheol-practice-total') || 0)
    const unlockedBadgeIds = readStringList('dangyeocheol-real-badges')
    const currentTitle = titleFor(realTotal)
    const currentIndex = titleTiers.findIndex(title => title.threshold === currentTitle.threshold)
    const nextTitle = titleTiers[currentIndex + 1]
    const progress = nextTitle ? Math.min(100, ((realTotal - currentTitle.threshold) / (nextTitle.threshold - currentTitle.threshold)) * 100) : 100
    return <main className="screen screen-titles">
      <header className="find-header"><button className="icon-btn" onClick={() => dispatch({ type: 'HOME' })} aria-label="처음으로">‹</button><div><h1>내 칭호</h1><p>아무도 시키지 않은 견인의 역사</p></div></header>
      <section className="title-hero">
        <span>🏷️</span><small>현재 실제 칭호</small><h2>{currentTitle.name}</h2><p>{currentTitle.description}</p>
        <div className="title-total"><b>{realTotal.toLocaleString()}</b><span>번 실제로 당김</span></div>
        {nextTitle ? <div className="title-progress"><div><span>다음 칭호까지</span><b>{(nextTitle.threshold - realTotal).toLocaleString()}번</b></div><div className="title-progress-track"><i style={{ width: `${progress}%` }} /></div><small>다음 칭호는 아직 비밀이에요 · ???</small></div> : <div className="title-complete">모든 칭호를 얻었습니다. 열차보다 먼저 끝에 도착했어요.</div>}
      </section>
      <section className="title-collection"><div className="collection-heading"><h2>전체 칭호</h2><span>{currentIndex + 1} / {titleTiers.length}</span></div>{titleTiers.map((title, index) => { const unlocked = realTotal >= title.threshold; return <div className={`title-item ${unlocked ? 'unlocked' : 'locked'} ${index === currentIndex ? 'current' : ''}`} key={title.threshold}><span>{unlocked ? index === currentIndex ? '🏷️' : '✓' : '🔒'}</span><div><small>{unlocked ? `${title.threshold.toLocaleString()}회 달성` : '획득 조건'}</small><b>{unlocked ? title.name : '???'}</b><p>{unlocked ? title.description : `누적 ${title.threshold.toLocaleString()}회`}</p></div>{index === currentIndex && <em>현재</em>}</div> })}</section>
      <section className="badge-section title-badges"><div className="badge-heading"><div><small>나의 업적</small><b>{unlockedBadgeIds.length} / {badges.length}</b></div></div><div className="badge-grid">{badges.map(badge => { const unlocked = unlockedBadgeIds.includes(badge.id); return <div className={`badge-card ${unlocked ? 'unlocked' : 'locked'}`} key={badge.id}><span>{unlocked ? badge.icon : '❔'}</span><div><b>{unlocked ? badge.name : '???'}</b><small>{unlocked ? badge.description : '아직 발견하지 못한 업적'}</small><span className="badge-condition">획득: {badge.condition}</span></div></div> })}</div></section>
      {practiceTotal > 0 && <p className="practice-footnote">연습에서 누른 {practiceTotal.toLocaleString()}번은 실제 칭호에 포함되지 않았어요. 열차도 가짜였으니까요.</p>}
    </main>
  }

  if (state.screen === 'result') {
    const realTotal = Number(localStorage.getItem('dangyeocheol-real-total') || 0)
    const unlockedBadgeIds = readStringList('dangyeocheol-real-badges')
    const currentTitle = titleFor(state.isPractice ? state.taps : realTotal)
    const newTitles = titleTiers.filter(title => newTitleThresholds.includes(title.threshold))
    const newBadges = badges.filter(badge => newBadgeIds.includes(badge.id))
    return <main className="screen screen-result" style={{ '--line-color': state.lineColor } as CSSProperties}>
      <div className={`confetti ${newTitles.length > 0 ? 'title-celebration' : ''}`} style={{ color: state.lineColor }} aria-hidden="true">{newTitles.length > 0 ? '✦ 🎉 ✦ 축하해요! ✦ 🎉 ✦' : '· ✦ · ✧ ·'}</div>
      <p className="eyebrow">견인 작업 완료</p>
      <h1>열차가 도착했어요</h1>
      <div className="ticket">
        <div className="ticket-route"><span className="line-badge" style={{ background: state.lineColor }}>{state.line.replace('호선', '').slice(0, 1)}</span><div><b>{stationNameWithSuffix(state.station)}</b><small>{displayLineName(state.line)} · {state.direction}</small></div></div>
        <div className="ticket-main"><strong>{state.taps.toLocaleString()}</strong><span>번 당겼습니다</span></div>
        <div className="ticket-grid"><div><small>당긴 시간</small><b>{formatPulled(state.taps)}초</b></div><div><small>열차의 태도</small><b style={{ color: state.lineColor }}>{trainAttitudeFor(state.taps)}</b></div></div>
        <p className="verdict">{resultRemarkFor(state.taps)}</p>
      </div>
      <section className="result-share">
        <span className="result-share-sparkles" aria-hidden="true">✦ · ✧</span>
        <div className="result-share-heading"><span aria-hidden="true">📸</span><div><b>열차는 안 빨라졌지만<br />자랑은 할 수 있어요</b></div></div>
        <div className="result-share-actions">
          <button className="btn btn-share" onClick={() => void shareResult(currentTitle.name)}><span aria-hidden="true"><svg viewBox="0 0 24 24"><circle cx="18" cy="5" r="2.5" /><circle cx="6" cy="12" r="2.5" /><circle cx="18" cy="19" r="2.5" /><path d="m8.2 10.8 7.6-4.5M8.2 13.2l7.6 4.5" /></svg></span> 공유하기</button>
          <button className="btn btn-save" onClick={() => void saveResultImage(currentTitle.name)}><span aria-hidden="true"><svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2.5" /><circle cx="9" cy="9" r="2" /><path d="m5.5 17 4.2-4 3.1 2.8 2.3-2.1 3.4 3.3" /></svg></span> 이미지 저장</button>
        </div>
        <p aria-live="polite">{shareMessage}</p>
      </section>
      {!state.isPractice && (newTitles.length > 0 || newBadges.length > 0) && <section className={`unlock-summary ${newTitles.length > 0 ? 'has-new-title' : ''}`}><div className="unlock-heading"><div><span>{newTitles.length > 0 ? '🏆' : '🎉'}</span><div><small>{newTitles.length > 0 ? '열차가 공식 인정했어요' : '이번 견인으로'}</small><b>{newTitles.length > 0 ? '새 칭호를 얻었어요!' : `${newBadges.length}개를 얻었어요`}</b></div></div></div><div className="unlock-list">{newTitles.map(title => <div className="unlock-item title-unlock" key={`title-${title.threshold}`}><span>🏷️</span><div><small>새 칭호</small><b>{title.name}</b><p>{title.description}</p></div></div>)}{newBadges.map(badge => <div className="unlock-item badge-unlock" key={`badge-${badge.id}`}><span>{badge.icon}</span><div><small>새 업적</small><b>{badge.name}</b><p>{badge.description}</p></div></div>)}</div></section>}
      <div className="title-card"><span aria-hidden="true">🏷️</span><div><small>{state.isPractice ? '이번 연습 칭호' : '현재 누적 칭호'}</small><b>{currentTitle.name}</b><p>{currentTitle.description}</p>{state.isPractice && <em>연습 기록은 실제 견인 경력에 포함되지 않아요. 열차도 가짜였으니까요.</em>}</div></div>
      {!state.isPractice && <section className="badge-section">
        <div className="badge-heading"><div><small>나의 업적</small><b>{unlockedBadgeIds.length} / {badges.length}</b></div>{newBadgeIds.length > 0 && <span>새 업적 {newBadgeIds.length}개!</span>}</div>
        <div className="badge-grid">{badges.map(badge => { const unlocked = unlockedBadgeIds.includes(badge.id); const isNew = newBadgeIds.includes(badge.id); return <div className={`badge-card ${unlocked ? 'unlocked' : 'locked'} ${isNew ? 'new' : ''}`} key={badge.id}><span>{unlocked ? badge.icon : '❔'}</span><div><b>{unlocked ? badge.name : '???'}</b><small>{unlocked ? badge.description : '아직 발견하지 못한 업적'}</small><span className="badge-condition">획득: {badge.condition}</span></div>{isNew && <em>NEW</em>}</div> })}</div>
      </section>}
      <div className="actions">
        <button className="btn btn-primary" onClick={openFind}>다른 열차 선택하기</button>
        <button className="btn btn-text" onClick={() => dispatch({ type: 'HOME' })}>처음으로</button>
      </div>
    </main>
  }

  const strongerLineButton = state.line === '8호선' || state.line === '신분당'
  const pullScreenStyle = {
    '--line-color': state.lineColor,
    '--pull-light': `color-mix(in srgb, #33bb85 ${strongerLineButton ? 52 : 62}%, ${state.lineColor})`,
    '--pull-dark': `color-mix(in srgb, #0a5c3f ${strongerLineButton ? 50 : 60}%, ${state.lineColor})`,
    '--pull-base': `color-mix(in srgb, #063f2b ${strongerLineButton ? 52 : 62}%, ${state.lineColor})`,
  } as CSSProperties

  return <main className="screen screen-pull" style={pullScreenStyle}>
    {state.taps > 0 && <div key={`speed-frame-${state.taps}`} className={`speed-frame speed-frame-${speedVariant}`} aria-hidden="true"><i /></div>}
    <header className="appbar">
      <button className="icon-btn" onClick={() => dispatch({ type: 'HOME' })} aria-label="처음으로">‹</button>
      <div className="station"><b>{stationNameWithSuffix(state.station)}</b><small>{displayLineName(state.line)} · {state.direction}</small></div>
      <span className="pill pill-live">{state.isPractice ? '연습 중' : '실시간 열차'}</span>
      <button className="sound-toggle" onClick={() => setSoundEnabled(enabled => { const next = !enabled; localStorage.setItem('dangyeocheol-sound-enabled', String(next)); return next })} aria-label={soundEnabled ? '효과음 끄기' : '효과음 켜기'} title={soundEnabled ? '효과음 끄기' : '효과음 켜기'}>{soundEnabled ? '🔊' : '🔇'}</button>
    </header>
    <section className="arrival">
      <p>실제 도착까지</p><strong>{formatSeconds(remaining)}</strong>
      <div className="time-track">
        <div className="progress"><div className="progress-fill" style={{ width: `${100 - (remaining / state.durationMs) * 100}%` }} /></div>
        <div key={`train-${state.taps}`} className={state.taps > 0 ? 'arrival-train accelerating' : 'arrival-train'} style={{ left: `${trainPosition}%` }} aria-hidden="true"><i /><b>🚇</b></div>
      </div>
      <span className="arrival-station">{state.station}역으로 오는 중</span>
    </section>
    <section className="stat-row"><div className="stat"><small>내가 당긴 시간</small><b>{formatPulled(state.taps)}<i>초</i></b></div><div className="stat"><small>누른 횟수</small><b>{state.taps.toLocaleString()}<i>번</i></b></div></section>
    <div className="toast">{message}</div>
    <div className="pull-zone">{pullBadgeGrumble && state.taps > 0 && <span key={`badge-grumble-${state.taps}`} className="pull-grumble-bubble"><b>{pullBadgeGrumble}</b><small>−0.001초 감소</small></span>}<button className="pull-btn" onPointerDown={pull}><small>꾹꾹 눌러서</small><b>0.001초 당기기</b><span>☝️</span></button><p className="hint">연타할수록 열차가 가까워져요 <span>(정서적으로)</span></p></div>
  </main>
}

export default App
