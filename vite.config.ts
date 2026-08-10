import { readFileSync } from 'node:fs'
import { defineConfig, loadEnv, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

const lineNames: Record<string, string> = {
  '1001': '1호선', '1002': '2호선', '1003': '3호선', '1004': '4호선', '1005': '5호선',
  '1006': '6호선', '1007': '7호선', '1008': '8호선', '1009': '9호선', '1063': '경의중앙',
  '1065': '공항', '1067': '경춘', '1075': '수인분당', '1077': '신분당', '1092': '우이신설',
  '1032': 'GTX-A', '1081': '경강', '1093': '서해선', '1094': '신림선',
}

const stationAliases: Record<string, string> = {
  공릉: '공릉(서울산업대입구)', 응암: '응암순환(상선)', 대모산입구: '대모산',
}

const lineStations = (() => {
  const csv = new TextDecoder('euc-kr').decode(readFileSync(new URL('./data/urban-rail-lines-20251211.csv', import.meta.url)))
  const result = new Map<string, string[]>()
  for (const row of csv.replace(/^\uFEFF/, '').split(/\r?\n/).slice(1)) {
    const columns = row.split(',')
    if (columns.length < 6 || columns[1] !== '수도권') continue
    const line = columns[3].trim()
    const station = columns[5].trim().replace(/역$/, '')
    if (!result.has(line)) result.set(line, [])
    result.get(line)!.push(station)
  }
  return result
})()

const branchedRoutes: Record<string, string[][]> = {
  '1호선': [
    ['연천', '전곡', '청산', '소요산', '동두천', '보산', '동두천중앙', '지행', '덕정', '덕계', '양주', '녹양', '가능', '의정부', '회룡', '망월사', '도봉산', '도봉', '방학', '창동', '녹천', '월계', '광운대', '석계', '신이문', '외대앞', '회기', '청량리', '제기동', '신설동', '동묘앞', '동대문', '종로5가', '종로3가', '종각', '시청', '서울역', '남영', '용산', '노량진', '대방', '신길', '영등포', '신도림', '구로'],
    ['구로', '구일', '개봉', '오류동', '온수', '역곡', '소사', '부천', '중동', '송내', '부개', '부평', '백운', '동암', '간석', '주안', '도화', '제물포', '도원', '동인천', '인천'],
    ['구로', '가산디지털단지', '독산', '금천구청', '석수', '관악', '안양', '명학', '금정', '군포', '당정', '의왕', '성균관대', '화서', '수원', '세류', '병점', '세마', '오산대', '오산', '진위', '송탄', '서정리', '평택지제', '평택', '성환', '직산', '두정', '천안', '봉명', '쌍용', '아산', '탕정', '배방', '온양온천', '신창'],
    ['금천구청', '광명'],
    ['병점', '서동탄'],
  ],
  '5호선': [
    ['방화', '개화산', '김포공항', '송정', '마곡', '발산', '우장산', '화곡', '까치산', '신정', '목동', '오목교', '양평', '영등포구청', '영등포시장', '신길', '여의도', '여의나루', '마포', '공덕', '애오개', '충정로', '서대문', '광화문', '종로3가', '을지로4가', '동대문역사문화공원', '청구', '신금호', '행당', '왕십리', '마장', '답십리', '장한평', '군자', '아차산', '광나루', '천호', '강동'],
    ['강동', '길동', '굽은다리', '명일', '고덕', '상일동', '강일', '미사', '하남풍산', '하남시청', '하남검단산'],
    ['강동', '둔촌동', '올림픽공원', '방이', '오금', '개롱', '거여', '마천'],
  ],
}

const cleanStation = (name: string) => name.replace(/\s*\([^)]*\)\s*/g, '').replace(/역$/, '').trim()
const destinationStation = (direction: string) => cleanStation(direction.replace(/행$/, '').replace(/\s*방면$/, ''))

const stationGraph = (() => {
  const graph = new Map<string, Map<string, Set<string>>>()
  const addRoute = (line: string, route: string[]) => {
    if (!graph.has(line)) graph.set(line, new Map())
    const lineGraph = graph.get(line)!
    route.map(cleanStation).forEach((station, index, stations) => {
      if (!lineGraph.has(station)) lineGraph.set(station, new Set())
      if (index > 0) lineGraph.get(station)!.add(stations[index - 1])
      if (index < stations.length - 1) lineGraph.get(station)!.add(stations[index + 1])
    })
  }
  for (const [line, stations] of lineStations) {
    if (!branchedRoutes[line]) addRoute(line, stations)
  }
  for (const [line, routes] of Object.entries(branchedRoutes)) routes.forEach(route => addRoute(line, route))
  return graph
})()

const graphDistance = (line: string, from: string, to: string) => {
  if (from === to) return 0
  const graph = stationGraph.get(line)
  if (!graph?.has(from) || !graph.has(to)) return -1
  const queue: Array<[string, number]> = [[from, 0]]
  const seen = new Set([from])
  while (queue.length) {
    const [station, distance] = queue.shift()!
    for (const next of graph.get(station) ?? []) {
      if (next === to) return distance + 1
      if (!seen.has(next)) { seen.add(next); queue.push([next, distance + 1]) }
    }
  }
  return -1
}

function subwayApi(apiKey: string): Plugin {
  const handler = async (req: any, res: any, next: () => void) => {
    if (!req.url?.startsWith('/api/arrivals')) return next()
    res.setHeader('Content-Type', 'application/json; charset=utf-8')

    if (!apiKey) {
      res.statusCode = 503
      return res.end(JSON.stringify({ message: '서울 열린데이터광장 API 키가 아직 설정되지 않았어요.' }))
    }

    try {
      const requestUrl = new URL(req.url, 'http://localhost')
      const station = requestUrl.searchParams.get('station')?.replace(/역$/, '').trim()
      const requestedLine = requestUrl.searchParams.get('line')
      if (!station || !requestedLine) {
        res.statusCode = 400
        return res.end(JSON.stringify({ message: '역과 노선을 선택해 주세요.' }))
      }

      const baseStation = cleanStation(station)
      const secondsPerStation = requestedLine === '공항' ? 180 : 120

      const fetchPayload = async (stationName: string) => {
        const apiStation = stationAliases[stationName] ?? stationName
        const endpoint = `http://swopenapi.seoul.go.kr/api/subway/${encodeURIComponent(apiKey)}/json/realtimeStationArrival/0/30/${encodeURIComponent(apiStation)}`
        const apiResponse = await fetch(endpoint)
        const payload = await apiResponse.json() as any
        if (!apiResponse.ok || payload.errorMessage?.status !== 200) {
          throw new Error(payload.errorMessage?.message || '서울시 API가 응답하지 않았어요.')
        }
        return payload
      }

      const parsePayload = (payload: any, queriedStation: string, fallback = false) => {
        const receivedAt = Date.now()
        const parsed = (payload.realtimeArrivalList ?? [])
          .filter((item: any) => (lineNames[String(item.subwayId)] ?? item.trainLineNm?.split(' ')[0]) === requestedLine)
          .map((item: any) => {
            const sourceTime = Date.parse(String(item.recptnDt ?? '').replace(' ', 'T') + '+09:00')
            const staleSeconds = Number.isFinite(sourceTime) ? Math.max(0, Math.floor((receivedAt - sourceTime) / 1000)) : 0
            const rawSeconds = Number(item.barvlDt || 0)
            const status = String(item.arvlMsg2 || item.arvlMsg3 || '운행 중')
            const stationCount = status.match(/\[?(\d+)\]?번째 전역/)?.[1]
            const minuteCount = status.match(/(\d+)분(?:\s*\d+초)?\s*후/)?.[1]
            const isCurrentStationArrival = new RegExp(`${queriedStation}\\s*도착`).test(status)
              || /(당역|현재역?)\s*도착/.test(status)
            const isCurrentStationApproach = new RegExp(`${queriedStation}\\s*(접근|진입)`).test(status)
              || /(당역|현재역?)\s*(접근|진입)|도착 임박/.test(status)
            const hasDepartedCurrentStation = status.includes(`${queriedStation} 출발`)
            const estimatedSeconds = isCurrentStationApproach ? 15
              : /전역\s*(도착|출발|진입)/.test(status) ? secondsPerStation
              : stationCount ? Number(stationCount) * secondsPerStation
              : minuteCount ? Number(minuteCount) * 60
              : 0
            const baseSeconds = isCurrentStationArrival || hasDepartedCurrentStation
              ? 0
              : rawSeconds <= 0 && estimatedSeconds > 0
                ? estimatedSeconds
                : Math.max(0, rawSeconds - staleSeconds)
            const rawBound = String(item.updnLine ?? '')
            const bound: '상행' | '하행' = rawBound.includes('상행') || rawBound.includes('내선') ? '상행' : '하행'
            const direction = String(item.trainLineNm ?? '').replace(/\s*-\s*[^-]+$/, '').trim() || `${rawBound} 방면`
            const destination = destinationStation(direction)
            const neighborToDestination = graphDistance(requestedLine, queriedStation, destination)
            const targetToDestination = graphDistance(requestedLine, baseStation, destination)
            const headsTowardTarget = !fallback || (neighborToDestination > 0 && targetToDestination >= 0
              && neighborToDestination === targetToDestination + 1)
            return {
              id: `${fallback ? `fallback-${queriedStation}-` : ''}${item.btrainNo}-${item.ordkey}`,
              bound,
              direction,
              seconds: baseSeconds + (fallback ? secondsPerStation : 0),
              status,
              estimated: fallback || rawSeconds <= 0,
              fallback,
              basisStation: fallback ? queriedStation : undefined,
              hasDepartedCurrentStation: !fallback && hasDepartedCurrentStation,
              headsTowardTarget,
            }
          })
          .filter((item: any) => item.seconds > 0 && !item.hasDepartedCurrentStation && item.headsTowardTarget)
          .filter((item: any, index: number, items: any[]) => !item.estimated || items.findIndex(other =>
            other.estimated && other.bound === item.bound && other.direction === item.direction && other.status === item.status,
          ) === index)
          .sort((a: any, b: any) => a.seconds - b.seconds)

        return (['상행', '하행'] as const).flatMap(bound =>
          parsed.filter((item: any) => item.bound === bound).slice(0, 2).map((item: any, index: number) => ({ ...item, order: index + 1 })),
        )
      }

      let directError: unknown
      const directPayload = await fetchPayload(baseStation).catch(error => {
        directError = error
        return { realtimeArrivalList: [] }
      })
      let arrivals = parsePayload(directPayload, baseStation)
      let statusOnly: any[] = []
      let source: 'direct' | 'neighbor' | 'unsupported' | 'empty' = arrivals.length > 0 ? 'direct' : 'empty'
      let neighborApiAvailable = false

      if (arrivals.length === 0) {
        const neighbors = [...(stationGraph.get(requestedLine)?.get(baseStation) ?? [])]

        const fallbackResults = await Promise.all(neighbors.map(async neighbor => {
          try {
            return { arrivals: parsePayload(await fetchPayload(neighbor), neighbor, true), available: true }
          } catch {
            return { arrivals: [], available: false }
          }
        }))
        neighborApiAvailable = fallbackResults.some(result => result.available)
        const candidates = fallbackResults.flatMap(result => result.arrivals).sort((a: any, b: any) => a.seconds - b.seconds)
        arrivals = (['상행', '하행'] as const).flatMap(bound => {
          const seen = new Set<string>()
          return candidates.filter((item: any) => {
            const key = `${item.bound}-${item.direction}-${item.status}`
            if (item.bound !== bound || seen.has(key)) return false
            seen.add(key)
            return true
          }).slice(0, 2).map((item: any, index: number) => ({ ...item, order: index + 1 }))
        })
        if (arrivals.length > 0) source = 'neighbor'
      } else {
        const representedIds = new Set(arrivals.map((item: any) => item.id))
        const statusOnlyCandidates = (directPayload.realtimeArrivalList ?? [])
          .filter((item: any) => {
            const status = String(item.arvlMsg2 || item.arvlMsg3 || '')
            return (lineNames[String(item.subwayId)] ?? item.trainLineNm?.split(' ')[0]) === requestedLine
              && Number(item.barvlDt || 0) <= 0
              && !representedIds.has(`${item.btrainNo}-${item.ordkey}`)
              && !status.includes(`${baseStation} 출발`)
              && !status.includes(`${baseStation} 도착`)
              && !/(당역|현재역?)\s*도착/.test(status)
          })
          .map((item: any) => {
            const rawBound = String(item.updnLine ?? '')
            return {
              id: `status-${item.btrainNo}-${item.ordkey}`,
              bound: rawBound.includes('상행') || rawBound.includes('내선') ? '상행' : '하행',
              direction: String(item.trainLineNm ?? '').replace(/\s*-\s*[^-]+$/, '').trim() || `${rawBound} 방면`,
              status: item.arvlMsg2 || item.arvlMsg3 || '운행 중',
            }
          })
        statusOnly = (['상행', '하행'] as const).flatMap(bound => {
          const seen = new Set<string>()
          return statusOnlyCandidates.filter((item: any) => {
            const key = `${item.bound}-${item.direction}-${item.status}`
            if (item.bound !== bound || seen.has(key)) return false
            seen.add(key)
            return true
          }).slice(0, 2)
        })
      }

      if (directError && arrivals.length === 0) {
        if (neighborApiAvailable) source = 'unsupported'
        else throw directError
      }

      res.statusCode = 200
      return res.end(JSON.stringify({ arrivals, statusOnly, source }))
    } catch (error) {
      res.statusCode = 502
      return res.end(JSON.stringify({ message: error instanceof Error ? error.message : '도착정보 조회에 실패했어요.' }))
    }
  }

  return {
    name: 'subway-api-proxy',
    configureServer(server) { server.middlewares.use(handler) },
    configurePreviewServer(server) { server.middlewares.use(handler) },
  }
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  return { plugins: [react(), subwayApi(env.SEOUL_SUBWAY_API_KEY)] }
})
