export type Arrival = {
  id: string
  bound: '상행' | '하행'
  order: 1 | 2
  direction: string
  seconds: number
  status: string
  estimated?: boolean
  fallback?: boolean
  basisStation?: string
}

export type StatusOnlyArrival = {
  id: string
  bound: '상행' | '하행'
  direction: string
  status: string
}

export type ArrivalSource = 'direct' | 'neighbor' | 'unsupported' | 'empty'
type ArrivalResponse = { arrivals?: Arrival[]; statusOnly?: StatusOnlyArrival[]; source?: ArrivalSource; message?: string }

export async function getArrivals(station: string, line: string, signal?: AbortSignal) {
  const query = new URLSearchParams({ station, line })
  const response = await fetch(`/api/arrivals?${query}`, { signal })
  const data = await response.json() as ArrivalResponse

  if (!response.ok) throw new Error(data.message || '도착정보를 불러오지 못했어요.')
  return { arrivals: data.arrivals ?? [], statusOnly: data.statusOnly ?? [], source: data.source ?? 'empty' }
}
