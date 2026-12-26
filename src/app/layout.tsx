import type { Metadata, Viewport } from "next";
import { Inter, Outfit, JetBrains_Mono, Noto_Sans_Thai } from "next/font/google";
import { MotionConfig } from "framer-motion";
import "./globals.css";
import { LanguageProvider } from "@/lib/LanguageContext";
import { SessionProvider } from "@/lib/SessionProvider";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
});

const outfit = Outfit({
  subsets: ["latin"],
  variable: "--font-outfit",
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-jetbrains-mono",
  display: "swap",
});

const notoSansThai = Noto_Sans_Thai({
  subsets: ["thai", "latin"],
  variable: "--font-noto-thai",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Calculatorai",
  description: "Math and science formula calculator",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body
        className={`${inter.variable} ${outfit.variable} ${jetbrainsMono.variable} ${notoSansThai.variable} ${inter.className}`}
        suppressHydrationWarning
      >
        <SessionProvider>
          <LanguageProvider>
            <MotionConfig reducedMotion="user">
              {children}
            </MotionConfig>
          </LanguageProvider>
        </SessionProvider>
      </body>
    </html>
  );
}
