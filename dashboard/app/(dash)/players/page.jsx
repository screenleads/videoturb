import { redirect } from 'next/navigation';

// La configuración del player se abre desde el menú ⋮ de cada vídeo
export default function PlayersRedirect() {
  redirect('/videos');
}
