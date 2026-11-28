'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

const LINKS = [
  { href: '/', label: 'Inicio', icon: '⌂' },
  { href: '/videos', label: 'Vídeos', icon: '▣' },
  { href: '/analytics', label: 'Analytics', icon: '◔' },
  { href: '/settings', label: 'Ajustes', icon: '⚙' }
];

export default function Nav() {
  const path = usePathname();
  return (
    <nav className="nav">
      {LINKS.map((l) => (
        <Link key={l.href} href={l.href} className={path === l.href ? 'active' : ''}>
          <span className="nav-ico">{l.icon}</span>
          {l.label}
        </Link>
      ))}
    </nav>
  );
}
