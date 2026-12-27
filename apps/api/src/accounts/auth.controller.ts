import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { z } from 'zod';
import type {
  LoginRequest,
  RefreshRequest,
  RegisterRequest,
  ResetPasswordRequest,
  VerifyOtpRequest,
} from '../../contract/interride-api.js';
import { Public } from '../common/auth.js';
import { RateLimit } from '../common/rate-limit.js';
import { email, phone, shape, text, valid } from '../common/validation.js';
import { AuthService } from './auth.service.js';

const password = z.string().min(8, 'At least 8 characters').max(200);
const code = z.string().trim().regex(/^\d{6}$/, 'Enter the 6 digits');

const register = shape<RegisterRequest>()(
  z.object({ phone, email: email.optional(), password, legalName: text(120, 3), acceptedTermsVersion: text(50) }),
);
const phoneOnly = z.object({ phone });
const verifyOtp = shape<VerifyOtpRequest>()(z.object({ phone, code }));
const login = shape<LoginRequest>()(z.object({ identifier: z.union([email, phone]), password: z.string().min(1).max(200) }));
const refresh = shape<RefreshRequest>()(z.object({ refreshToken: text(200) }));
const reset = shape<ResetPasswordRequest>()(z.object({ phone, code, newPassword: password }));

@Public()
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post('register')
  @RateLimit(10)
  register(@Body(valid(register)) body: RegisterRequest) {
    return this.auth.register(body);
  }

  @Post('resend-otp')
  @HttpCode(200)
  @RateLimit(10)
  resend(@Body(valid(phoneOnly)) body: { phone: string }) {
    return this.auth.resendOtp(body.phone);
  }

  @Post('verify-otp')
  @HttpCode(200)
  @RateLimit(20)
  verify(@Body(valid(verifyOtp)) body: VerifyOtpRequest) {
    return this.auth.verifyOtp(body.phone, body.code);
  }

  @Post('login')
  @HttpCode(200)
  @RateLimit(10)
  login(@Body(valid(login)) body: LoginRequest) {
    return this.auth.login(body);
  }

  @Post('refresh')
  @HttpCode(200)
  @RateLimit(60)
  refresh(@Body(valid(refresh)) body: RefreshRequest) {
    return this.auth.refresh(body.refreshToken);
  }

  @Post('logout')
  @HttpCode(204)
  logout(@Body(valid(refresh)) body: RefreshRequest) {
    return this.auth.logout(body.refreshToken);
  }

  @Post('forgot-password')
  @HttpCode(200)
  @RateLimit(10)
  forgot(@Body(valid(phoneOnly)) body: { phone: string }) {
    return this.auth.forgotPassword(body.phone);
  }

  @Post('reset-password')
  @HttpCode(200)
  @RateLimit(10)
  reset(@Body(valid(reset)) body: ResetPasswordRequest) {
    return this.auth.resetPassword(body.phone, body.code, body.newPassword);
  }
}
