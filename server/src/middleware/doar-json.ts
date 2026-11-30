import type { NextFunction, Request, Response } from 'express';
import { HttpError } from './errors.js';

/**
 * Ca restul aplicatiei, ne bazam pe cookie-ul SameSite=Lax si pe CORS; in plus
 * cerem ca orice POST/PUT/PATCH sa fie JSON. Un formular de pe alt site nu poate
 * trimite application/json fara preflight, iar preflight-ul il opreste CORS-ul.
 */
export function doarJson(req: Request, _res: Response, next: NextFunction): void {
  if (['POST', 'PUT', 'PATCH'].includes(req.method) && !req.is('application/json')) {
    next(new HttpError(415, 'Cererea trebuie trimisa ca JSON'));
    return;
  }
  next();
}
