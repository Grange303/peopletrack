import { createClient } from '@supabase/supabase-js';

const supabaseUrl = 'https://klbbhjlkggvmqrzenrsc.supabase.co';
const supabaseKey = 'sb_publishable_iYE6JfogzinIxfbzW2ml5g_h6_f6xm7';

export const supabase = createClient(supabaseUrl, supabaseKey);

// ---------------------------------------------------------------------
// AUTH (manager login) — added for PeopleTrack's manager sign-in.
// Managers sign in with email + password (a real Supabase account);
// employees keep using the username + PIN path and never create a session.
// ---------------------------------------------------------------------
export async function signIn(email, password) {
  const { data, error } = await supabase.auth.signInWithPassword({
    email: String(email || "").trim(),
    password: String(password || ""),
  });
  if (error) throw error;
  return data.user;
}
export async function signOut() {
  const { error } = await supabase.auth.signOut();
  if (error) throw error;
}
export async function getUser() {
  const { data } = await supabase.auth.getSession();
  return data?.session?.user || null;
}
export function onAuthChange(cb) {
  const { data } = supabase.auth.onAuthStateChange((_e, session) => cb(session?.user || null));
  return () => data?.subscription?.unsubscribe();
}

// Password recovery: a reset email links back to the app with `type=recovery`
// in the URL; supabase-js signs the user in and fires PASSWORD_RECOVERY.
export function isRecoveryLink() {
  return /type=recovery/.test(window.location.hash + window.location.search);
}
export function onPasswordRecovery(cb) {
  const { data } = supabase.auth.onAuthStateChange((event) => {
    if (event === "PASSWORD_RECOVERY") setTimeout(cb, 0);
  });
  return () => data?.subscription?.unsubscribe();
}
export async function setNewPassword(password) {
  const { error } = await supabase.auth.updateUser({ password });
  if (error) throw error;
}
