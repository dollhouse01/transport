import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import type {
  CreateTripRequest,
  LocationInput,
  SosRequest,
  StartTripRequest,
  TripSearchQuery,
  TripStatus,
  UpdateTripRequest,
} from '../../contract/interride-api.js';
import { BookingsService } from '../bookings/bookings.service.js';
import { CurrentUser, OptionalUser, Public, type UserRow } from '../common/auth.js';
import { RateLimit } from '../common/rate-limit.js';
import {
  isoDate,
  isoDateTime,
  nairaAmount,
  pageQuery,
  type Paging,
  reasonBody,
  shape,
  text,
  uuid,
  uuidParam,
  valid,
} from '../common/validation.js';
import { TripsService } from './trips.service.js';

const lat = z.number().min(-90).max(90);
const lng = z.number().min(-180).max(180);
const place = z.object({ name: text(200, 3), lat: lat.optional(), lng: lng.optional() });
const location = shape<LocationInput>()(z.object({ lat, lng, recordedAt: isoDateTime }));
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:mm');

const tripBody = z.object({
  vehicleId: uuid,
  originCityId: text(60),
  destinationCityId: text(60),
  pickup: place,
  dropoff: place,
  departureAt: isoDateTime,
  estimatedArrivalAt: isoDateTime,
  seats: z.number().int().min(1).max(14),
  farePerSeatKobo: nairaAmount,
  luggageAllowance: text(200).optional(),
  notes: text(1000).optional(),
  stops: z.array(z.object({ cityId: text(60), place })).max(10).optional(),
});
const createTrip = shape<CreateTripRequest>()(tripBody.extend({ status: z.enum(['draft', 'published']).optional() }));
const updateTrip = shape<UpdateTripRequest>()(
  tripBody.partial().refine((v) => Object.keys(v).length > 0, 'Send at least one change'),
);
const search = shape<TripSearchQuery>()(
  pageQuery.extend({
    from: text(60),
    to: text(60),
    date: isoDate,
    seats: z.coerce.number().int().min(1).max(14).optional(),
    maxFareKobo: z.coerce.number().int().positive().optional(),
    departAfter: time.optional(),
    departBefore: time.optional(),
    minRating: z.coerce.number().min(1).max(5).optional(),
    vehicle: text(50).optional(),
    sort: z.enum(['departure', 'fare', 'rating']).optional(),
  }),
);
const mine = pageQuery.extend({
  status: z.enum(['draft', 'published', 'full', 'in_progress', 'completed', 'cancelled']).optional(),
});
const start = shape<StartTripRequest>()(z.object({ location: location.optional() }));
const sos = shape<SosRequest>()(z.object({ message: text(1000).optional(), lat: lat.optional(), lng: lng.optional() }));

@Controller('trips')
export class TripsController {
  constructor(
    private readonly trips: TripsService,
    private readonly bookings: BookingsService,
  ) {}

  @Public()
  @Get('search')
  search(@Query(valid(search)) query: TripSearchQuery & Paging) {
    return this.trips.search(query);
  }

  @Get('mine')
  mine(@CurrentUser() user: UserRow, @Query(valid(mine)) { status, ...paging }: Paging & { status?: TripStatus }) {
    return this.trips.mine(user.id, status, paging);
  }

  @Public()
  @Get(':id')
  one(@Param('id', uuidParam) id: string, @OptionalUser() user?: UserRow) {
    return this.trips.one(id, user);
  }

  @Post()
  create(@CurrentUser() user: UserRow, @Body(valid(createTrip)) body: CreateTripRequest) {
    return this.trips.create(user, body);
  }

  @Patch(':id')
  update(@CurrentUser() user: UserRow, @Param('id', uuidParam) id: string, @Body(valid(updateTrip)) body: UpdateTripRequest) {
    return this.trips.update(user, id, body);
  }

  @Post(':id/publish')
  @HttpCode(200)
  publish(@CurrentUser() user: UserRow, @Param('id', uuidParam) id: string) {
    return this.trips.publish(user, id);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  cancel(@CurrentUser() user: UserRow, @Param('id', uuidParam) id: string, @Body(valid(reasonBody)) body: { reason: string }) {
    return this.trips.cancel(user, id, body.reason);
  }

  @Get(':id/bookings')
  bookingsOf(@CurrentUser() user: UserRow, @Param('id', uuidParam) id: string) {
    return this.bookings.forTrip(user, id);
  }

  @Post(':id/start')
  @HttpCode(200)
  start(@CurrentUser() user: UserRow, @Param('id', uuidParam) id: string, @Body(valid(start)) body: StartTripRequest) {
    return this.trips.start(user, id, body.location);
  }

  @Post(':id/complete')
  @HttpCode(200)
  complete(@CurrentUser() user: UserRow, @Param('id', uuidParam) id: string) {
    return this.trips.complete(user, id);
  }

  @Post(':id/location')
  @HttpCode(204)
  postLocation(@CurrentUser() user: UserRow, @Param('id', uuidParam) id: string, @Body(valid(location)) body: LocationInput) {
    return this.trips.postLocation(user, id, body);
  }

  @Get(':id/location')
  async location(@CurrentUser() user: UserRow, @Param('id', uuidParam) id: string, @Res() res: Response) {
    // Nest sends an empty body for null; the contract promises JSON.
    res.json(await this.trips.location(user, id));
  }

  @Post(':id/sos')
  @RateLimit(10)
  sos(@CurrentUser() user: UserRow, @Param('id', uuidParam) id: string, @Body(valid(sos)) body: SosRequest) {
    return this.trips.sos(user, id, body);
  }
}
