import type { Metadata } from "next";
import { Roboto, Roboto_Serif } from "next/font/google";
import { SignOutButton } from "@/components/SignOutButton";
import "./globals.css";

const roboto = Roboto({
  weight: ["300", "400", "500", "700", "900"],
  variable: "--font-roboto",
  subsets: ["latin"],
});

const robotoSerif = Roboto_Serif({
  weight: ["300", "400", "600", "700"],
  style: ["normal", "italic"],
  variable: "--font-roboto-serif",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Pautas Viva",
  description: "Painel de pautas da redação",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="pt-BR">
      <body
        className={`${roboto.className} ${roboto.variable} ${robotoSerif.variable} min-h-screen bg-white text-black antialiased`}
      >
        {children}
        <SignOutButton />
      </body>
    </html>
  );
}
