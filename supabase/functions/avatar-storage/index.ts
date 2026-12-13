import { Image } from 'npm:imagescript@4.3.0';
import { authenticate, enforceRateLimit } from '../_shared/auth.ts';
import { createAvatarHandler } from './handler.ts';

Deno.serve(createAvatarHandler({
  authenticate,
  enforceRateLimit,
  decode: (image) => Image.decode(image, { maxPixels: 512 * 512, threads: 1 }),
}));
