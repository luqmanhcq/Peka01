import { Controller, Post, Body, UseGuards, Req } from '@nestjs/common';
import { IsString, MinLength } from 'class-validator';
import { AuthService } from './auth.service';
import { JwtAuthGuard, RolesGuard } from '../../common/jwt-auth.guard';
import { IsPublic } from '../../common/decorators';

class LoginDto {
  @IsString() username: string;
  @IsString() @MinLength(1) password: string;
}

class RefreshTokenDto {
  @IsString() @MinLength(1) refreshToken: string;
}

@Controller('auth')
export class AuthController {
  constructor(private auth: AuthService) {}

  @IsPublic()
  @Post('login')
  async login(@Body() dto: LoginDto, @Req() req: any) {
    return this.auth.login(dto.username, dto.password, req?.ip);
  }

  @IsPublic()
  @Post('refresh')
  async refresh(@Body() body: RefreshTokenDto) {
    return this.auth.refresh(body.refreshToken);
  }

  @UseGuards(JwtAuthGuard)
  @Post('logout')
  async logout(@Body() body: RefreshTokenDto) {
    await this.auth.logout(body.refreshToken);
    return { ok: true };
  }
}
