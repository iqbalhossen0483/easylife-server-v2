import { Designation } from '@/entites/user.entity';
import 'express-serve-static-core';
import { JwtPayload } from 'jsonwebtoken';

export interface JWT_Payload extends JwtPayload {
  tenantId: number;
  sub: number;
  phone: string;
  designation: Designation;
  jti: string;
}

export interface JWT_RefreshPayload extends JwtPayload {
  tenantId: number;
  sub: number;
  jti: string;
}

declare module 'express-serve-static-core' {
  namespace Express {
    interface Request {
      user: JWT_Payload;
      tenantId: number;
      accessToken: string;
    }
  }
}

type API_Meta = {
  total: number;
  limit: number;
  currentPage?: number;
  cursor?: string | null;
  totalPages: number;
};
