import { Logger } from '@nestjs/common';
import { createApp } from './app.js';
import { config } from './config.js';

const app = await createApp();
await app.listen(config.PORT);
new Logger('Ride2Geda').log(`API on port ${config.PORT}, ${config.PAYMENT_GATEWAY} payments`);
