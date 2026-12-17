import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import compression from 'compression';
import helmet from 'helmet';
import { AppModule } from './app.module';

// Fail-fast: secret & kredensial DB wajib dari env — tidak ada fallback tidak aman di kode.
function assertEnv() {
  if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
    throw new Error('JWT_SECRET wajib diisi minimal 32 karakter di apps/api/.env');
  }
  if (!process.env.DB_PASSWORD) {
    throw new Error('DB_PASSWORD wajib diisi di apps/api/.env');
  }
}

// Origin yang diizinkan: CORS_ORIGINS (pisah koma) + host lokal/private saja.
// Situs publik asing (mis. evil.example) TIDAK dipantulkan lagi.
function isAllowedOrigin(origin: string): boolean {
  const whitelist = (process.env.CORS_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (whitelist.includes(origin)) return true;
  try {
    const h = new URL(origin).hostname;
    return (
      h === 'localhost' ||
      h === '127.0.0.1' ||
      h === '::1' ||
      /^192\.168\./.test(h) ||
      /^10\./.test(h) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(h) ||
      /^100\./.test(h) // rentang Tailscale (CGNAT 100.64/10)
    );
  } catch {
    return false;
  }
}

async function bootstrap() {
  assertEnv();
  const app = await NestFactory.create(AppModule);

  // Security headers (X-Content-Type-Options, frame, HSTS, dst.)
  app.use(helmet());

  // v3.3: kompresi response — payload besar (detail perencanaan) jauh lebih ringan.
  app.use(compression({ threshold: 1024 }));

  // v3.3: validasi DTO otomatis (whitelist + transform).
  app.useGlobalPipes(new ValidationPipe({
    whitelist: true,
    transform: true,
    forbidNonWhitelisted: false,
    transformOptions: { enableImplicitConversion: true }
  }));

  // CORS: whitelist eksplisit via CORS_ORIGINS + host lokal/Tailscale/LAN (lihat isAllowedOrigin).
  app.enableCors({
    origin: (origin: string | undefined, callback: (err: Error | null, allow?: boolean) => void) => {
      if (!origin || isAllowedOrigin(origin)) {
        callback(null, true);
      } else {
        callback(new Error(`Origin tidak diizinkan: ${origin}`));
      }
    },
    credentials: true,
    methods: ['GET', 'HEAD', 'PUT', 'PATCH', 'POST', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With'],
  });

  app.setGlobalPrefix('api');

  // v3.3: timing — catat endpoint lambat (>500ms) untuk monitoring.
  app.use((req: any, res: any, next: any) => {
    const t0 = Date.now();
    res.on('finish', () => {
      const ms = Date.now() - t0;
      if (ms > 500) console.warn(`[SLOW] ${ms}ms ${req.method} ${req.originalUrl}`);
    });
    next();
  });

  // Listen di 0.0.0.0 untuk akses via Tailscale IP
  await app.listen(3000, '0.0.0.0');
  console.log('🚀 SIPEKA API running on http://0.0.0.0:3000/api');
}

bootstrap();
