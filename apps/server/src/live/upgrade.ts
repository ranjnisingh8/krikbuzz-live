// Accepts `/ws?matchId=<id>&since=<seq>` and refuses anything else with a plain HTTP status.
import { type Server, STATUS_CODES } from 'node:http';
import type { Duplex } from 'node:stream';
import { sinceParam } from '@krikbuzz/contract';
import type { Logger } from 'pino';
import { WebSocketServer } from 'ws';
import type { BallStore } from '../match/store.ts';
import type { Hub } from './hub.ts';

function refuse(socket: Duplex, status: number) {
  socket.end(
    `HTTP/1.1 ${status} ${STATUS_CODES[status]}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`,
  );
}

export function attachWebSocket(server: Server, store: BallStore, hub: Hub, log: Logger) {
  // Viewers never need to send us anything, so their messages may be small and are ignored.
  const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024, perMessageDeflate: false });

  server.on('upgrade', async (req, socket, head) => {
    const onError = () => socket.destroy();
    socket.on('error', onError);
    try {
      const { pathname, searchParams } = new URL(req.url ?? '', 'http://localhost');
      if (pathname !== '/ws') return refuse(socket, 404);
      const matchId = searchParams.get('matchId');
      const text = searchParams.get('since');
      const since = text === null ? null : sinceParam.safeParse(text);
      if (!matchId || (since && !since.success)) return refuse(socket, 400);
      const lastSeq = await store.lastSeq(matchId);
      if (lastSeq === null) return refuse(socket, 404);
      if (socket.destroyed) return;
      socket.off('error', onError);
      wss.handleUpgrade(req, socket, head, (ws) => {
        void hub.join(ws, matchId, {
          since: since ? since.data! : null,
          sync: searchParams.get('sync') === '1',
          lastSeq,
        });
      });
    } catch (error) {
      log.error({ err: error }, 'websocket upgrade failed');
      refuse(socket, 503);
    }
  });
}
