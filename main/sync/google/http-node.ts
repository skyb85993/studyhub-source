/** 전역 fetch를 GoogleFetch 계약으로 변환 (실제 호출은 사용자 연결 시에만). */
import type { GoogleFetch, GoogleResponse } from './http';

export const nodeGoogleFetch: GoogleFetch = async (url, init) => {
  const response = await fetch(url, {
    method: init?.method ?? 'GET', headers: init?.headers, body: init?.body, signal: init?.signal,
  });
  const headers: Record<string, string> = {};
  response.headers.forEach((value, key) => { headers[key.toLowerCase()] = value; });
  const result: GoogleResponse = {
    status: response.status, ok: response.ok, headers,
    json: () => response.json() as Promise<unknown>,
    arrayBuffer: () => response.arrayBuffer(),
    text: () => response.text(),
  };
  return result;
};
