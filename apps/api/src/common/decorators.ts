import { SetMetadata } from '@nestjs/common';
export const IsPublic = () => SetMetadata('isPublic', true);
export const Roles = (...roles: string[]) => SetMetadata('roles', roles);
