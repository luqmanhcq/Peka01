import { Controller, Get } from '@nestjs/common';
import { IsPublic } from './common/decorators';

@Controller()
export class AppController {
  @Get('health')
  @IsPublic()
  health() {
    return { status: 'ok', service: 'sipeka-api' };
  }
}
