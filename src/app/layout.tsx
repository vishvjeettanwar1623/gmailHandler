import type { Metadata } from 'next';
import './globals.css';
import AppInitializer from '../components/AppInitializer';
import { ToastContainer } from '../components/Toast';

export const metadata: Metadata = {
  title: 'Axiom Mail',
  description: 'Native desktop email client for managing multiple Gmail accounts',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className="dark" style={{ colorScheme: 'dark' }}>
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `
              try {
                document.documentElement.classList.add('dark');
              } catch (_) {}
            `,
          }}
        />
      </head>
      <body className="bg-[#0f0f0f] text-[#f0f0f0] antialiased overflow-hidden select-none">
        <AppInitializer>
          {children}
        </AppInitializer>
        <ToastContainer />
      </body>
    </html>
  );
}
