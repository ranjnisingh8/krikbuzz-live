import { randomUUID } from 'node:crypto';

export interface Reply {
  status: number;
  headers: Headers;
  body: any;
}

export function createClient(baseUrl: string) {
  return async function call(
    method: string,
    path: string,
    options: { body?: unknown; token?: string; raw?: string; headers?: Record<string, string> } = {},
  ): Promise<Reply> {
    const payload = options.raw ?? (options.body === undefined ? undefined : JSON.stringify(options.body));
    const res = await fetch(baseUrl + path, {
      method,
      headers: {
        ...(payload !== undefined && { 'content-type': 'application/json' }),
        ...(options.token && { authorization: `Bearer ${options.token}` }),
        ...options.headers,
      },
      ...(payload !== undefined && { body: payload }),
    });
    const text = await res.text();
    return { status: res.status, headers: res.headers, body: text ? JSON.parse(text) : undefined };
  };
}
export type Call = ReturnType<typeof createClient>;

export const newFan = () => ({
  email: `fan-${randomUUID()}@example.com`,
  password: 'secret123',
  name: 'Asha',
});
