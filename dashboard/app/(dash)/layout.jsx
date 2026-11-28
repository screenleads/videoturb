import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import Nav from '@/components/Nav';
import SignOutButton from '@/components/SignOutButton';

export default async function DashLayout({ children }) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect('/login');

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <span className="logo">⚡</span> SLeads VSL
        </div>
        <Nav />
        <div className="sidebar-foot">
          <div className="user-email" title={user.email}>{user.email}</div>
          <SignOutButton />
        </div>
      </aside>
      <main className="main">{children}</main>
    </div>
  );
}
