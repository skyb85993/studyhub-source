/** Node/Electron 전역 fetch를 GraphFetch 계약으로 변환한다 (실제 호출은 사용자 연결 시에만). */
import type { GraphFetch, GraphResponse } from './graph';

export const nodeGraphFetch: GraphFetch = async (url, init) => {
  const response = await fetch(url, {
    method: init?.method ?? 'GET',
    headers: init?.headers,
    body: init?.body,
    signal: init?.signal,
  });
  const headers: Record<string, string> = {};
  response.headers.forEach((value, key) => { headers[key.toLowerCase()] = value; });
  const graph: GraphResponse = {
    status: response.status,
    ok: response.ok,
    headers,
    json: () => response.json() as Promise<unknown>,
    arrayBuffer: () => response.arrayBuffer(),
    text: () => response.text(),
  };
  return graph;
};
