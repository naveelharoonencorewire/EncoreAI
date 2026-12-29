import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { BUILD_INFO } from './common/build-info';
import { corsOrigins } from './common/cors';
import { startupFailure } from './common/startup';
import { offlineRefusal } from './common/offline-guard';
import { securityHeaders } from './common/security-headers';
import { preventCaching } from './common/cache-headers';
import { webDir } from './web/web.controller';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { attachMessageSocket } from './conversation/message-socket';
import { ConversationController } from './conversation/conversation.controller';
import { TOKEN_VERIFIER } from './auth/token-verifier';
import { EntityMiddleware } from './common/entity.middleware';

// private ranges only, since the container is published on a port so the peer is the bridge and never loopback, and a public caller is never trusted
const TRUSTED_PROXIES = 'uniquelocal';

async function bootstrap() {
  const refused = offlineRefusal();
  if (refused) {
    console.error(`[nudge/api] REFUSING TO START: ${refused}`);
    process.exit(1);
  }
  const origins = corsOrigins(process.env.NUDGE_CORS_ORIGINS);
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    cors: origins.length > 0 ? { origin: origins, credentials: true } : false,
  });
  // the caller's address, which the sign-in limiter counts against, is the proxy's until the proxy is trusted
  app.set('trust proxy', TRUSTED_PROXIES);
  app.disable('etag');
  app.use(preventCaching);
  // before any route, so the API's answers and the app shell carry the same policy
  const index = join(webDir(), 'index.html');
  app.use(securityHeaders(existsSync(index) ? readFileSync(index, 'utf8') : null));
  app.enableShutdownHooks();
  attachMessageSocket(app.getHttpServer(), {
    verifier: app.get(TOKEN_VERIFIER),
    entities: app.get(EntityMiddleware),
    conversation: app.get(ConversationController),
    origins,
  });

  const port = process.env.API_PORT ? Number(process.env.API_PORT) : 4000;

  // every line above prints while the module is built, so a start that dies here has already announced what it will never serve
  try {
    await app.listen(port);
  } catch (e) {
    console.error(`[nudge/api] COULD NOT START: ${startupFailure(e, port)}`);
    console.error('[nudge/api] anything this process logged above was never served');
    throw e;
  }
  console.log(
    `[nudge/api] listening on http://localhost:${port}` +
      ` (${BUILD_INFO.environment}, commit ${BUILD_INFO.commit}, built ${BUILD_INFO.builtAt}, node ${process.version})`,
  );

  console.log(`[nudge/api] serving with research ${process.env.NUDGE_RESEARCH === 'on' ? 'ON' : 'off'}`);
  console.log(
    origins.length > 0
      ? `[nudge/api] cors -> ${origins.join(', ')}`
      : '[nudge/api] cors -> same origin only, set NUDGE_CORS_ORIGINS to allow others',
  );
}

void bootstrap();
