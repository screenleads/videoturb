import './globals.css';

export const metadata = {
  title: 'SLeads VSL — Panel',
  description: 'Gestión de vídeos VSL, campañas, players y métricas'
};

export default function RootLayout({ children }) {
  return (
    <html lang="es">
      <body>{children}</body>
    </html>
  );
}
