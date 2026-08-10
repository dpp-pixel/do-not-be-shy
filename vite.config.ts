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

      const baseStation = station.replace(/\s*\([^)]*\)\s*/g, '').trim()
      const apiStation = stationAliases[baseStation] ?? baseStation
      const endpoint = `http://swopenapi.seoul.go.kr/api/subway/${encodeURIComponent(apiKey)}/json/realtimeStationArrival/0/30/${encodeURIComponent(apiStation)}`
      const apiResponse = await fetch(endpoint)
      const payload = await apiResponse.json() as any
      if (!apiResponse.ok || payload.errorMessage?.status !== 200) {
        throw new Error(payload.errorMessage?.message || '서울시 API가 응답하지 않았어요.')
      }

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
          const isCurrentStation = status.includes(`${baseStation} 도착`) || /진입|도착 임박/.test(status)
          const hasDepartedCurrentStation = status.includes(`${baseStation} 출발`)
          const estimatedSeconds = isCurrentStation ? 10
            : /전역 (도착|출발)/.test(status) ? 120
            : stationCount ? Number(stationCount) * 120
            : minuteCount ? Number(minuteCount) * 60
            : 0
          const estimated = rawSeconds <= 0 && estimatedSeconds > 0
          const seconds = estimated ? estimatedSeconds : Math.max(0, rawSeconds - staleSeconds)
          const rawBound = String(item.updnLine ?? '')
          const bound: '상행' | '하행' = rawBound.includes('상행') || rawBound.includes('내선') ? '상행' : '하행'
          const destination = String(item.trainLineNm ?? '').replace(/\s*-\s*[^-]+$/, '').trim()
          return {
            id: `${item.btrainNo}-${item.ordkey}`,
            bound,
            direction: destination || `${rawBound} 방면`,
            seconds,
            status,
            estimated,
            hasDepartedCurrentStation,
          }
        })
        .filter((item: any) => item.seconds > 0 && !item.hasDepartedCurrentStation)
        .sort((a: any, b: any) => a.seconds - b.seconds)

      const arrivals = (['상행', '하행'] as const).flatMap(bound =>
        parsed.filter((item: any) => item.bound === bound).slice(0, 2).map((item: any, index: number) => ({ ...item, order: index + 1 })),
      )
      const estimatedIds = new Set(parsed.filter((item: any) => item.estimated).map((item: any) => item.id))
      const statusOnlyCandidates = (payload.realtimeArrivalList ?? [])
        .filter((item: any) => {
          const status = String(item.arvlMsg2 || item.arvlMsg3 || '')
          return (lineNames[String(item.subwayId)] ?? item.trainLineNm?.split(' ')[0]) === requestedLine
            && Number(item.barvlDt || 0) <= 0
            && !estimatedIds.has(`${item.btrainNo}-${item.ordkey}`)
            && !status.includes(`${baseStation} 출발`)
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
      const statusOnly = (['상행', '하행'] as const).flatMap(bound => {
        const seen = new Set<string>()
        return statusOnlyCandidates.filter((item: any) => {
          const key = `${item.bound}-${item.direction}-${item.status}`
          if (item.bound !== bound || seen.has(key)) return false
          seen.add(key)
          return true
        }).slice(0, 2)
      })
      res.statusCode = 200
      return res.end(JSON.stringify({ arrivals, statusOnly }))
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
