'use client';

import { supabaseBrowser } from '@/lib/supabase/browser';

export default function SignOutButton() {
  async function signOut() {
    await supabaseBrowser().auth.signOut();
    window.location.href = '/login';
  }
  return (
    <button className="btn btn-ghost btn-sm" onClick={signOut}>
      Cerrar sesión
    </button>
  );
}
