import type { Metadata } from "next"
import "./globals.css"
import Providers from "./providers"

export const metadata: Metadata = {
  title: "Argus — B2B Prospecting Intelligence",
  description: "Deep B2B research powered by Linkup + GFS",
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // suppressHydrationWarning prevents React from warning when the theme
    // init script changes the className before hydration completes.
    <html lang="en" suppressHydrationWarning>
      <head>
        {/*
          Runs synchronously before first paint — prevents FOUC.
          Reads localStorage and applies "dark" or "light" class immediately.
          Default is "dark" (primary design intent).
        */}
        <script dangerouslySetInnerHTML={{ __html: `
          try {
            var t = localStorage.getItem('theme');
            var dark = t ? t === 'dark' : true;
            document.documentElement.classList.toggle('dark', dark);
          } catch(e) {
            document.documentElement.classList.add('dark');
          }
        `}} />
      </head>
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  )
}
