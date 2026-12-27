import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { z } from 'zod';
import type { FilePurpose, RegisterDeviceRequest, UpdateMeRequest } from '../../contract/interride-api.js';
import { CurrentUser, Public, type UserRow } from '../common/auth.js';
import { invalid } from '../common/errors.js';
import { RateLimit } from '../common/rate-limit.js';
import { email, pageQuery, type Paging, phone, shape, text, uuid, uuidParam, valid } from '../common/validation.js';
import { type FileRow, FilesService } from './files.service.js';
import { ProfileService } from './profile.service.js';

const updateMe = shape<UpdateMeRequest>()(
  z
    .object({
      legalName: text(120, 3),
      email: email.nullable(),
      photoFileId: uuid.nullable(),
      emergencyContact: z.object({ name: text(120), phone, relationship: text(60).optional() }).nullable(),
    })
    .partial(),
);
const upload = z.object({ purpose: z.enum(['profile_photo', 'identity', 'licence', 'selfie', 'vehicle', 'evidence']) });
const device = shape<RegisterDeviceRequest>()(z.object({ token: text(4096), platform: z.enum(['android', 'ios']) }));
const markRead = z.object({ ids: z.array(uuid).max(100).optional() });

export function sendFile(res: Response, file: FileRow, data: Buffer) {
  res
    .set({
      'Content-Type': file.mimeType,
      'Cache-Control': 'private, max-age=3600',
      'Content-Disposition': 'inline',
      // The console and the app fetch files from another origin.
      'Cross-Origin-Resource-Policy': 'cross-origin',
    })
    .send(data);
}

@Controller()
export class ProfileController {
  constructor(
    private readonly profile: ProfileService,
    private readonly files: FilesService,
  ) {}

  @Get('me')
  me(@CurrentUser() user: UserRow) {
    return this.profile.me(user);
  }

  @Patch('me')
  update(@CurrentUser() user: UserRow, @Body(valid(updateMe)) body: UpdateMeRequest) {
    return this.profile.update(user, body);
  }

  @Post('files')
  @RateLimit(30)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024, files: 1 } }))
  upload(
    @CurrentUser() user: UserRow,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body(valid(upload)) body: { purpose: FilePurpose },
  ) {
    if (!file) throw invalid('file', 'Choose a file');
    return this.files.save(user.id, body.purpose, file.buffer);
  }

  @Get('files/:id')
  async file(@CurrentUser() user: UserRow, @Param('id', uuidParam) id: string, @Res() res: Response) {
    const file = await this.files.findFor(user.id, id);
    sendFile(res, file, await this.files.content(file));
  }

  @Post('devices')
  @HttpCode(204)
  registerDevice(@CurrentUser() user: UserRow, @Body(valid(device)) body: RegisterDeviceRequest) {
    return this.profile.registerDevice(user, body);
  }

  @Delete('devices/:token')
  @HttpCode(204)
  removeDevice(@CurrentUser() user: UserRow, @Param('token') token: string) {
    return this.profile.removeDevice(user, token);
  }

  @Get('notifications')
  notifications(@CurrentUser() user: UserRow, @Query(valid(pageQuery)) paging: Paging) {
    return this.profile.notifications(user, paging);
  }

  @Post('notifications/read')
  @HttpCode(204)
  markRead(@CurrentUser() user: UserRow, @Body(valid(markRead)) body: { ids?: string[] }) {
    return this.profile.markRead(user, body.ids);
  }

  @Public()
  @Get('users/:id/reviews')
  reviews(@Param('id', uuidParam) id: string, @Query(valid(pageQuery)) paging: Paging) {
    return this.profile.reviewsOf(id, paging);
  }
}
