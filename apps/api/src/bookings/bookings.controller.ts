import { Body, Controller, Get, HttpCode, Param, Post, Query, UseInterceptors } from '@nestjs/common';
import { z } from 'zod';
import type {
  BookingStatus,
  CancelBookingRequest,
  CheckInRequest,
  CreateBookingRequest,
  CreateNegotiationRequest,
  DisputeRequest,
  OfferRequest,
  Party,
  ReviewRequest,
} from '../../contract/interride-api.js';
import { CurrentUser, type UserRow } from '../common/auth.js';
import { Idempotent } from '../common/idempotency.js';
import { nairaAmount, pageQuery, type Paging, queryFlag, reasonBody, shape, text, uuid, uuidParam, valid } from '../common/validation.js';
import { BookingsService } from './bookings.service.js';
import { NegotiationsService } from './negotiations.service.js';

const role = z.enum(['passenger', 'driver']).optional();
const seats = z.number().int().min(1).max(14);

const openNegotiation = shape<CreateNegotiationRequest>()(z.object({ tripId: uuid, seats, amountPerSeatKobo: nairaAmount }));
const offer = shape<OfferRequest>()(z.object({ amountPerSeatKobo: nairaAmount }));
const listNegotiations = pageQuery.extend({ role, tripId: uuid.optional(), open: queryFlag.optional() });

@Controller('negotiations')
export class NegotiationsController {
  constructor(private readonly negotiations: NegotiationsService) {}

  @Get()
  list(
    @CurrentUser() user: UserRow,
    @Query(valid(listNegotiations)) { page, pageSize, ...filter }: Paging & { role?: Party; tripId?: string; open?: boolean },
  ) {
    return this.negotiations.list(user, filter, { page, pageSize });
  }

  @Post()
  @UseInterceptors(Idempotent)
  open(@CurrentUser() user: UserRow, @Body(valid(openNegotiation)) body: CreateNegotiationRequest) {
    return this.negotiations.open(user, body);
  }

  @Get(':id')
  one(@CurrentUser() user: UserRow, @Param('id', uuidParam) id: string) {
    return this.negotiations.one(user, id);
  }

  @Post(':id/offers')
  @UseInterceptors(Idempotent)
  counter(@CurrentUser() user: UserRow, @Param('id', uuidParam) id: string, @Body(valid(offer)) body: OfferRequest) {
    return this.negotiations.counter(user, id, body.amountPerSeatKobo);
  }

  @Post(':id/accept')
  @HttpCode(200)
  @UseInterceptors(Idempotent)
  accept(@CurrentUser() user: UserRow, @Param('id', uuidParam) id: string) {
    return this.negotiations.accept(user, id);
  }

  @Post(':id/decline')
  @HttpCode(200)
  decline(@CurrentUser() user: UserRow, @Param('id', uuidParam) id: string) {
    return this.negotiations.decline(user, id);
  }
}

const createBooking = shape<CreateBookingRequest>()(z.object({ tripId: uuid, seats }));
export const bookingStatus = z.enum([
  'awaiting_payment',
  'payment_processing',
  'confirmed',
  'checked_in',
  'in_progress',
  'completed',
  'cancelled',
  'expired',
  'refund_pending',
  'refunded',
  'disputed',
  'no_show',
]);
const cancel = shape<CancelBookingRequest>()(reasonBody.extend({ refundTo: z.enum(['original', 'wallet']).optional() }));
const listBookings = pageQuery.extend({ role, status: bookingStatus.optional() });
const checkIn = shape<CheckInRequest>()(z.object({ code: z.string().trim().regex(/^\d{4}$/, 'Enter the 4 digits') }));
const dispute = shape<DisputeRequest>()(z.object({ description: text(2000, 10), evidenceFileIds: z.array(uuid).max(5).optional() }));
const message = z.object({ body: text(1000) });
const review = shape<ReviewRequest>()(z.object({ rating: z.number().int().min(1).max(5), comment: text(1000).optional() }));

@Controller('bookings')
export class BookingsController {
  constructor(private readonly bookings: BookingsService) {}

  @Get()
  list(
    @CurrentUser() user: UserRow,
    @Query(valid(listBookings)) { page, pageSize, ...filter }: Paging & { role?: Party; status?: BookingStatus },
  ) {
    return this.bookings.list(user, filter, { page, pageSize });
  }

  @Post()
  @UseInterceptors(Idempotent)
  create(@CurrentUser() user: UserRow, @Body(valid(createBooking)) body: CreateBookingRequest) {
    return this.bookings.create(user, body);
  }

  @Get(':id')
  one(@CurrentUser() user: UserRow, @Param('id', uuidParam) id: string) {
    return this.bookings.one(user, id);
  }

  @Get(':id/cancellation')
  previewCancellation(@CurrentUser() user: UserRow, @Param('id', uuidParam) id: string) {
    return this.bookings.previewCancellation(user, id);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  cancel(@CurrentUser() user: UserRow, @Param('id', uuidParam) id: string, @Body(valid(cancel)) body: CancelBookingRequest) {
    return this.bookings.cancel(user, id, body);
  }

  @Post(':id/check-in')
  @HttpCode(200)
  checkIn(@CurrentUser() user: UserRow, @Param('id', uuidParam) id: string, @Body(valid(checkIn)) body: CheckInRequest) {
    return this.bookings.checkIn(user, id, body.code);
  }

  @Post(':id/no-show')
  @HttpCode(200)
  noShow(@CurrentUser() user: UserRow, @Param('id', uuidParam) id: string) {
    return this.bookings.noShow(user, id);
  }

  @Post(':id/confirm-arrival')
  @HttpCode(200)
  confirmArrival(@CurrentUser() user: UserRow, @Param('id', uuidParam) id: string) {
    return this.bookings.confirmArrival(user, id);
  }

  @Post(':id/dispute')
  @HttpCode(200)
  dispute(@CurrentUser() user: UserRow, @Param('id', uuidParam) id: string, @Body(valid(dispute)) body: DisputeRequest) {
    return this.bookings.dispute(user, id, body);
  }

  @Get(':id/receipt')
  receipt(@CurrentUser() user: UserRow, @Param('id', uuidParam) id: string) {
    return this.bookings.receipt(user, id);
  }

  @Get(':id/messages')
  messages(@CurrentUser() user: UserRow, @Param('id', uuidParam) id: string, @Query(valid(pageQuery)) paging: Paging) {
    return this.bookings.messages(user, id, paging);
  }

  @Post(':id/messages')
  sendMessage(@CurrentUser() user: UserRow, @Param('id', uuidParam) id: string, @Body(valid(message)) body: { body: string }) {
    return this.bookings.sendMessage(user, id, body.body);
  }

  @Post(':id/review')
  review(@CurrentUser() user: UserRow, @Param('id', uuidParam) id: string, @Body(valid(review)) body: ReviewRequest) {
    return this.bookings.review(user, id, body);
  }
}
