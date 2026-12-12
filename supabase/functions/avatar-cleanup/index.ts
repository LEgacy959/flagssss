import { createClient } from 'npm:@supabase/supabase-js@2.120.0';
import { createAvatarCleanupHandler } from './handler.ts';

const url = Deno.env.get('SUPABASE_URL');
const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
if (!url || !serviceRoleKey) throw new Error('Supabase cleanup configuration is missing.');

Deno.serve(createAvatarCleanupHandler({
  secret: Deno.env.get('AVATAR_CLEANUP_SECRET'),
  admin: createClient(url, serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } }),
}));
