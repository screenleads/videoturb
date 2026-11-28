import { redirect } from 'next/navigation';

// Las carpetas se gestionan ahora dentro de Vídeos
export default function CampaignsRedirect() {
  redirect('/videos');
}
