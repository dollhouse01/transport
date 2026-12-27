import { type OnGatewayConnection, WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import type { Server, Socket } from 'socket.io';
import type { RealtimeEvents } from '../../contract/interride-api.js';
import { AuthGuard } from '../common/auth.js';
import { config } from '../config.js';

/** Each signed-in user has one room, named by their id. Clients only listen. */
@WebSocketGateway({ namespace: '/realtime', cors: { origin: config.CORS_ORIGINS.split(',') } })
export class Realtime implements OnGatewayConnection {
  @WebSocketServer() private readonly server!: Server;

  constructor(private readonly auth: AuthGuard) {}

  async handleConnection(socket: Socket) {
    try {
      const user = await this.auth.user(socket.handshake.auth.token);
      await socket.join(user.id);
    } catch {
      socket.disconnect(true);
    }
  }

  disconnect(userId: string) {
    this.server?.in(userId).disconnectSockets(true);
  }

  send<E extends keyof RealtimeEvents>(userIds: string[], event: E, payload: RealtimeEvents[E]) {
    if (userIds.length) this.server?.to(userIds).emit(event, payload);
  }
}
