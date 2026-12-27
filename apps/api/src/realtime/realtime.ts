import { type OnGatewayConnection, WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import type { Server, Socket } from 'socket.io';
import type { AdminRealtimeEvents, RealtimeEvents } from '../../contract/interride-api.js';
import { allows, type AdminArea, AuthGuard } from '../common/auth.js';
import { config } from '../config.js';

const cors = { origin: config.CORS_ORIGINS.split(',') };

/** For the console. One room per admin, and one per area that the admin may read. Clients only listen. */
@WebSocketGateway({ namespace: '/admin-realtime', cors })
export class AdminRealtime implements OnGatewayConnection {
  @WebSocketServer() private readonly server!: Server;

  constructor(private readonly auth: AuthGuard) {}

  async handleConnection(socket: Socket) {
    try {
      const { admin } = await this.auth.admin(socket.handshake.auth.token);
      const areas = (['operations', 'tickets'] satisfies AdminArea[]).filter((area) => allows(admin, area));
      await socket.join([admin.id, ...areas]);
    } catch {
      socket.disconnect(true);
    }
  }

  disconnect(adminId: string) {
    this.server?.in(adminId).disconnectSockets(true);
  }

  send<E extends keyof AdminRealtimeEvents>(area: 'operations' | 'tickets', event: E, payload: AdminRealtimeEvents[E]) {
    this.server?.to(area).emit(event, payload);
  }
}

/** What the console also follows live. */
const FOR_ADMINS: (keyof RealtimeEvents)[] = ['trip.location', 'trip.updated', 'booking.updated'];

/** For the app. Each signed-in user has one room, named by their id. Clients only listen. */
@WebSocketGateway({ namespace: '/realtime', cors })
export class Realtime implements OnGatewayConnection {
  @WebSocketServer() private readonly server!: Server;

  constructor(
    private readonly auth: AuthGuard,
    private readonly admins: AdminRealtime,
  ) {}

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
    if (FOR_ADMINS.includes(event)) this.admins.send('operations', event as keyof AdminRealtimeEvents, payload as never);
  }
}
