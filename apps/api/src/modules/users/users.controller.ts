import { Controller, Get, Post, Patch, Body, Param, UseGuards, Req } from '@nestjs/common';
import { UsersService } from './users.service';
import { JwtAuthGuard, RolesGuard } from '../../common/jwt-auth.guard';
import { Roles } from '../../common/decorators';
import { CreateUserDto, UpdateUserDto, ResetPasswordDto, ChangePasswordDto } from './dto/users.dto';

@Controller('users')
@UseGuards(JwtAuthGuard, RolesGuard)
export class UsersController {
  constructor(private svc: UsersService) {}

  @Roles('admin') @Get()
  list() { return this.svc.list(); }

  @Roles('admin') @Get('scope-options')
  scopeOptions() { return this.svc.getScopeOptions(); }

  @Roles('admin') @Post()
  create(@Body() dto: CreateUserDto) { return this.svc.create(dto); }

  @Roles('admin') @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdateUserDto) { return this.svc.update(id, dto); }

  @Roles('admin') @Post(':id/reset-password')
  resetPassword(@Param('id') id: string, @Body() body: ResetPasswordDto) {
    return this.svc.resetPassword(id, body.newPassword);
  }

  @Post('change-password')
  changePassword(@Req() req: any, @Body() body: ChangePasswordDto) {
    return this.svc.changePassword(req.user.id, body.oldPassword, body.newPassword);
  }
}