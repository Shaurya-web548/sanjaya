import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Sanjaya · orbital risk and tasking",
  description:
    "Collision risk and Earth-imaging tasking closed into one loop: when an asset moves to survive, its pictures get re-planned, with the reason attached.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-void text-ink antialiased">{children}</body>
    </html>
  );
}
