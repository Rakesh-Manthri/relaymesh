import type { Metadata } from "next";
import "@fontsource-variable/inter";
import "@fontsource-variable/jetbrains-mono";
import { Providers } from "@/components/providers";
import "./globals.css";

export const metadata: Metadata = {
  title: "RelayMesh — Open-Source Multiplayer AI Rooms",
  description:
    "Self-hostable, open-source multi-user AI group chat workspace with BYOK key vault, side-by-side Model Arena, Private Whispers, room-scoped pgvector RAG citations, and HITL-gated MCP tools.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className="dark" suppressHydrationWarning>
      <body className="antialiased">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
