import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import compression from 'compression';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);

  // v3.3: kompresi response — payload besar (detail perencanaan) jauh lebih ringan.
  app.use(compression({ threshold: 1024 }));

  // v3.3: validasi DTO otomatis (whitelist + transform).
  app.useGlobalPipes(new ValidationPipe({
    whitelist: true,
    transform: true,
    forbidNonWhitelisted: false,
    transformOptions: { enableImplicitConversion: true }
  }));

  // CORS: allow credentials dari origin manapun (dev via Tailscale/LAN/localhost)
  app.enableCors({
    origin: true,           // reflect request origin (support credentials)
    credentials: true,      // allow cookies/auth headers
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
