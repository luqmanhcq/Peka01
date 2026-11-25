import { Controller, Get, Post, Patch, Body, Param, UseGuards, Req } from '@nestjs/common';
import { UsersService } from './users.service';
import { JwtAuthGuard, RolesGuard } from '../../common/jwt-auth.guard';
import { Roles } from '../../common/decorators';

@Controller('users')
@UseGuards(JwtAuthGuard, RolesGuard)
export class UsersController {
  constructor(private svc: UsersService) {}

  @Roles('admin') @Get()
  list() { return this.svc.list(); }

  @Roles('admin') @Post()
  create(@Body() dto: any) { return this.svc.create(dto); }

  @Roles('admin') @Patch(':id')
  update(@Param('id') id: string, @Body() dto: any) { return this.svc.update(id, dto); }

  @Roles('admin') @Post(':id/reset-password')
  resetPassword(@Param('id') id: string, @Body() body: { newPassword: string }) {
    return this.svc.resetPassword(id, body.newPassword);
  }

  @Post('change-password')
  changePassword(@Req() req: any, @Body() body: { oldPassword: string; newPassword: string }) {
    return this.svc.changePassword(req.user.id, body.oldPassword, body.newPassword);
  }
}
