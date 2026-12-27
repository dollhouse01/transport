import { Body, Controller, Get, HttpCode, Param, Patch, Post } from '@nestjs/common';
import { z } from 'zod';
import type {
  SubmitDriverVerificationRequest,
  UpdateVehicleRequest,
  VehicleRequest,
} from '../../contract/interride-api.js';
import { CurrentUser, type UserRow } from '../common/auth.js';
import { isoDate, shape, text, uuid, uuidParam, valid } from '../common/validation.js';
import { DriversService } from './drivers.service.js';

const verification = shape<SubmitDriverVerificationRequest>()(
  z
    .object({
      dateOfBirth: isoDate,
      identityType: z.enum(['nin', 'passport', 'voters_card']),
      identityNumber: z.string().transform((v) => v.replace(/[\s-]/g, '').toUpperCase()).pipe(z.string().regex(/^[A-Z0-9]{6,20}$/, 'Check this number')),
      identityFileId: uuid,
      licenceNumber: text(30, 5),
      licenceExpiresOn: isoDate,
      licenceFileId: uuid,
      selfieFileId: uuid,
    })
    .refine((v) => v.identityType !== 'nin' || /^\d{11}$/.test(v.identityNumber), {
      path: ['identityNumber'],
      message: 'A NIN has 11 digits',
    }),
);

const vehicleBody = z.object({
  make: text(50),
  model: text(50),
  year: z.number().int().min(1990).max(new Date().getFullYear() + 1),
  colour: text(30),
  plateNumber: z
    .string()
    .transform((v) => v.replace(/[\s-]/g, '').toUpperCase())
    .pipe(z.string().regex(/^[A-Z0-9]{5,9}$/, 'Check this plate number')),
  capacity: z.number().int().min(1).max(14),
  documents: z
    .array(
      z.object({
        type: z.enum(['registration', 'insurance', 'roadworthiness', 'ownership', 'photo']),
        fileId: uuid,
        expiresOn: isoDate.optional(),
      }),
    )
    .max(15),
});
const vehicle = shape<VehicleRequest>()(vehicleBody);
const vehicleUpdate = shape<UpdateVehicleRequest>()(
  vehicleBody.partial().refine((v) => Object.keys(v).length > 0, 'Send at least one change'),
);

@Controller()
export class DriversController {
  constructor(private readonly drivers: DriversService) {}

  @Get('drivers/verification')
  verification(@CurrentUser() user: UserRow) {
    return this.drivers.verification(user.id);
  }

  @Post('drivers/verification')
  @HttpCode(200)
  submit(@CurrentUser() user: UserRow, @Body(valid(verification)) body: SubmitDriverVerificationRequest) {
    return this.drivers.submit(user.id, body);
  }

  @Get('vehicles')
  list(@CurrentUser() user: UserRow) {
    return this.drivers.listVehicles(user.id);
  }

  @Post('vehicles')
  add(@CurrentUser() user: UserRow, @Body(valid(vehicle)) body: VehicleRequest) {
    return this.drivers.addVehicle(user.id, body);
  }

  @Get('vehicles/:id')
  one(@CurrentUser() user: UserRow, @Param('id', uuidParam) id: string) {
    return this.drivers.vehicle(user.id, id);
  }

  @Patch('vehicles/:id')
  update(
    @CurrentUser() user: UserRow,
    @Param('id', uuidParam) id: string,
    @Body(valid(vehicleUpdate)) body: UpdateVehicleRequest,
  ) {
    return this.drivers.updateVehicle(user.id, id, body);
  }
}
