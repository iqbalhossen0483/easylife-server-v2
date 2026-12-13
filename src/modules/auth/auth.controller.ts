import { UserToken } from '@/decorators/userToken';
import { AuthGaurd } from '@/guards/AuthGaurd';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { LoginDto } from './auth.dto';
import { AuthService } from './auth.service';

export const extractRefreshToken = (req: Request): string | undefined => {
  const header = req.headers['x-refresh-token'];
  if (typeof header === 'string' && header) return header;

  const [scheme, value] = (req.headers.authorization ?? '').split(' ');
  if (scheme?.toLowerCase() === 'bearer' && value) return value;

  return req.cookies?.refreshToken as string | undefined;
};

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('login')
  login(@Body() payload: LoginDto, @Res({ passthrough: true }) res: Response) {
    return this.authService.login(payload, res);
  }

  @Post('refresh')
  @HttpCode(200)
  refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    return this.authService.refresh(extractRefreshToken(req), res);
  }

  @UseGuards(AuthGaurd)
  @Post('logout')
  logout(
    @Res({ passthrough: true }) res: Response,
    @UserToken() token: string,
  ) {
    return this.authService.logout(res, token);
  }

  @UseGuards(AuthGaurd)
  @Get('get-profile')
  getProfile() {
    return this.authService.getProfile();
  }
}
