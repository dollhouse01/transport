import { Controller, Get, Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import type { PublicConfig } from '../contract/interride-api.js';
import { AuthController } from './accounts/auth.controller.js';
import { AuthService } from './accounts/auth.service.js';
import { DriversController } from './accounts/drivers.controller.js';
import { DriversService } from './accounts/drivers.service.js';
import { FilesService } from './accounts/files.service.js';
import { KycController, KycService } from './accounts/kyc.js';
import { ProfileController } from './accounts/profile.controller.js';
import { ProfileService } from './accounts/profile.service.js';
import { AccessController, AccessService } from './admin/access.js';
import { CommunityController, CommunityService } from './admin/community.js';
import { DirectoryController, DirectoryService } from './admin/directory.js';
import { FleetController, FleetService } from './admin/fleet.js';
import { KycDeskController, KycDeskService } from './admin/kyc.js';
import { MoneyController, MoneyService } from './admin/money.js';
import { OperationsController, OperationsService } from './admin/operations.js';
import { PeopleController, PeopleService } from './admin/people.js';
import { ReportsController, ReportsService } from './admin/reports.js';
import { TrackerController, TrackerService } from './admin/tracker.js';
import { ApprovalsService, WalletDeskController, WalletDeskService } from './admin/wallets.js';
import { BookingsController, NegotiationsController } from './bookings/bookings.controller.js';
import { BookingsService } from './bookings/bookings.service.js';
import { Lifecycle } from './bookings/lifecycle.js';
import { NegotiationsService } from './bookings/negotiations.service.js';
import { AuthGuard, Public } from './common/auth.js';
import { CITIES } from './common/cities.js';
import { ErrorFilter } from './common/errors.js';
import { Notifier, Sms } from './common/notify.js';
import { RateLimitGuard } from './common/rate-limit.js';
import { feeRule, SettingsService } from './common/settings.js';
import { config } from './config.js';
import { LivenessController, LivenessService } from './identity/liveness.js';
import { LivenessProvider, NoLivenessProvider, TestLivenessProvider } from './identity/liveness.provider.js';
import { Db } from './db/db.js';
import { ChecksService } from './identity/checks.service.js';
import { IdentityProvider, NoIdentityProvider, TestIdentityProvider } from './identity/provider.js';
import { Jobs } from './jobs.js';
import { Gateway } from './payments/gateway.js';
import { PaymentsController, SandboxController } from './payments/payments.controller.js';
import { PaymentsService } from './payments/payments.service.js';
import { PaystackGateway } from './payments/paystack.gateway.js';
import { PayoutsService } from './payments/payouts.service.js';
import { SandboxGateway } from './payments/sandbox.gateway.js';
import { AdminRealtime, Realtime } from './realtime/realtime.js';
import { SupportController, SupportService } from './support/support.js';
import { TripsController } from './trips/trips.controller.js';
import { TripsService } from './trips/trips.service.js';
import { TopUpsService } from './wallets/top-ups.service.js';
import { WalletsController } from './wallets/wallets.controller.js';
import { WalletsService } from './wallets/wallets.service.js';

@Public()
@Controller()
class PublicController {
  constructor(
    private readonly db: Db,
    private readonly settings: SettingsService,
  ) {}

  @Get('health')
  async health() {
    await this.db.ping();
    return { status: 'ok' };
  }

  @Get('config')
  async config(): Promise<PublicConfig> {
    const s = await this.settings.get();
    return {
      currency: 'NGN',
      fee: feeRule(s),
      maxCounterOffers: s.maxCounterOffers,
      minOfferPercent: s.minOfferPercent,
      offerExpiryMinutes: s.offerExpiryMinutes,
      paymentWindowMinutes: s.paymentWindowMinutes,
      noShowGraceMinutes: s.noShowGraceMinutes,
      cancellation: {
        fullRefundHoursBefore: s.cancelFullRefundHoursBefore,
        lateRefundPercent: s.cancelLateRefundPercent,
        feeRefundable: s.cancelFeeRefundable,
      },
      termsVersion: config.TERMS_VERSION,
      customerKycRequired: s.customerKycRequired,
      livenessRequired: s.livenessRequired,
      walletTopUpsEnabled: s.walletTopUpsEnabled,
      cities: CITIES,
    };
  }
}

const gateway = {
  provide: Gateway,
  inject: [Db],
  useFactory: (db: Db) =>
    config.PAYMENT_GATEWAY === 'paystack'
      ? new PaystackGateway({
          secretKey: config.PAYSTACK_SECRET_KEY!,
          webhookSecrets: config.PAYSTACK_WEBHOOK_SECRETS?.split(',').map((s) => s.trim()).filter(Boolean) ?? [],
          baseUrl: config.PAYSTACK_BASE_URL,
        })
      : new SandboxGateway(db),
};

const identityProvider = {
  provide: IdentityProvider,
  useFactory: () => {
    const name = config.IDENTITY_PROVIDER ?? (config.NODE_ENV === 'production' ? 'none' : 'test');
    return name === 'test' ? new TestIdentityProvider() : new NoIdentityProvider();
  },
};

const livenessProvider = {
  provide: LivenessProvider,
  useFactory: () => {
    const name = config.LIVENESS_PROVIDER ?? (config.NODE_ENV === 'production' ? 'none' : 'test');
    return name === 'test' ? new TestLivenessProvider() : new NoLivenessProvider();
  },
};

@Module({
  controllers: [
    PublicController,
    AuthController,
    ProfileController,
    LivenessController,
    KycController,
    WalletsController,
    DriversController,
    TripsController,
    NegotiationsController,
    BookingsController,
    PaymentsController,
    SandboxController,
    SupportController,
    AccessController,
    ReportsController,
    DirectoryController,
    PeopleController,
    KycDeskController,
    FleetController,
    CommunityController,
    TrackerController,
    OperationsController,
    WalletDeskController,
    MoneyController,
  ],
  providers: [
    Db,
    SettingsService,
    Notifier,
    Sms,
    AdminRealtime,
    Realtime,
    AuthGuard,
    { provide: APP_GUARD, useClass: RateLimitGuard },
    { provide: APP_GUARD, useExisting: AuthGuard },
    { provide: APP_FILTER, useClass: ErrorFilter },
    gateway,
    identityProvider,
    ChecksService,
    livenessProvider,
    LivenessService,
    WalletsService,
    TopUpsService,
    KycService,
    AuthService,
    ProfileService,
    FilesService,
    DriversService,
    Lifecycle,
    NegotiationsService,
    BookingsService,
    TripsService,
    PaymentsService,
    PayoutsService,
    SupportService,
    AccessService,
    ReportsService,
    PeopleService,
    OperationsService,
    MoneyService,
    ApprovalsService,
    WalletDeskService,
    KycDeskService,
    FleetService,
    TrackerService,
    CommunityService,
    DirectoryService,
    Jobs,
  ],
})
export class AppModule {}
