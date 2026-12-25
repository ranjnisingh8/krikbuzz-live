import type { Ball } from '@krikbuzz/contract';
import { WebSocket } from 'ws';

/** A WebSocket client that keeps everything it receives. */
export function watch(baseUrl: string, query: string) {
  const socket = new WebSocket(`${baseUrl.replace(/^http/, 'ws')}/ws?${query}`);
  const messages: any[] = [];
  const waiting = new Set<() => void>();
  let refused: number | null = null;
  let closeCode: number | null = null;
  const wake = () => waiting.forEach((check) => check());
  socket.on('message', (data) => {
    messages.push(JSON.parse(String(data)));
    wake();
  });
  socket.on('unexpected-response', (_req, res) => {
    refused = res.statusCode ?? 0;
    socket.terminate();
    wake();
  });
  socket.on('close', (code) => {
    closeCode = code;
    wake();
  });
  socket.on('error', () => {});
  const viewer = {
    socket,
    messages,
    balls: () => messages.filter((m): m is Ball => m.type === 'ball'),
    seqs: () => viewer.balls().map((b) => b.seq),
    refused: () => refused,
    closeCode: () => closeCode,
    until(done: () => boolean, ms = 15_000): Promise<void> {
      return new Promise((resolve, reject) => {
        const finish = (error?: Error) => {
          clearTimeout(timer);
          waiting.delete(check);
          if (error) reject(error);
          else resolve();
        };
        const check = () => done() && finish();
        const timer = setTimeout(
          () => finish(new Error(`Timed out with ${messages.length} messages, last seq ${viewer.seqs().at(-1)}`)), ms,
        );
        waiting.add(check);
        check();
      });
    },
    opened: () =>
      new Promise<void>((resolve) => (socket.readyState === 1 ? resolve() : socket.once('open', () => resolve()))),
    close: () => socket.close(),
  };
  return viewer;
}
export type Viewer = ReturnType<typeof watch>;

/** The whole numbers from `first` to `last`. */
export const range = (first: number, last: number) =>
  Array.from({ length: Math.max(0, last - first + 1) }, (_, i) => first + i);
