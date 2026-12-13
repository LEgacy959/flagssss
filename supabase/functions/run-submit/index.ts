import { authenticate, enforceRateLimit } from '../_shared/auth.ts';
import { createRunSubmitHandler } from './handler.ts';

Deno.serve(createRunSubmitHandler({ authenticate, enforceRateLimit }));
