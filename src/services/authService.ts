import { supabase, supabaseConfigured } from '../lib/supabase';

function client() {
  if (!supabase) throw new Error('Online-Funktionen sind nicht eingerichtet.');
  return supabase;
}

export async function signIn(email: string, password: string) {
  const { data, error } = await client().auth.signInWithPassword({ email: email.trim(), password });
  if (error) throw error;
  return data;
}

export async function signUp(email: string, password: string) {
  const { data, error } = await client().auth.signUp({
    email: email.trim(),
    password,
    options: { emailRedirectTo: `${window.location.origin}/auth` },
  });
  if (error) throw error;
  return { emailConfirmationRequired: !data.session };
}

export async function signOut() {
  const { error } = await client().auth.signOut();
  if (error) throw error;
}

export async function sendPasswordReset(email: string) {
  const { error } = await client().auth.resetPasswordForEmail(email.trim(), {
    redirectTo: `${window.location.origin}/auth?mode=reset`,
  });
  if (error) throw error;
}

export async function updatePassword(password: string) {
  const { error } = await client().auth.updateUser({ password });
  if (error) throw error;
}

export async function resendVerification(email: string) {
  const { error } = await client().auth.resend({
    type: 'signup',
    email: email.trim(),
    options: { emailRedirectTo: `${window.location.origin}/auth` },
  });
  if (error) throw error;
}

export { supabaseConfigured };
