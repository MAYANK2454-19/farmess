import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { BrandLogo } from "@/components/brand-logo";
import { MarketPricesExplorer } from "@/features/market-data/market-prices-explorer";
import { LanguageSwitcher } from "@/i18n/language-switcher";
import { getFarmessSession } from "@/lib/auth/session";

export const metadata: Metadata = {
  title: "Mandi prices",
  description:
    "Compare reported mandi prices for a crop across markets, with the date and source of every price. No account needed.",
};

/**
 * Mandi prices for anyone, without an account. Reported prices are public
 * government data, so comparing them needs no sign-in. Listing produce, making
 * or answering offers and requesting transport or storage still do.
 */
export default async function PublicMarketsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await getFarmessSession();
  // Members get the same screen inside their workspace, starting from their saved area.
  if (session?.role === "farmer" || session?.role === "buyer") {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(await searchParams)) {
      if (typeof value === "string") query.set(key, value);
    }
    const suffix = query.toString();
    redirect(`/${session.role}/markets${suffix ? `?${suffix}` : ""}`);
  }

  return (
    <div className="public-page">
      <div className="field-ground">
        <header className="landing-header">
          <Link href="/" aria-label="Farmess home">
            <BrandLogo size={36} tone="light" />
          </Link>
          <nav className="landing-nav" aria-label="Site">
            <Link href="/">About Farmess</Link>
            <LanguageSwitcher tone="dark" />
            <Link href="/login" className="button button-accent">
              Sign in
            </Link>
          </nav>
        </header>
      </div>

      <MarketPricesExplorer audience="visitor" />

      <footer className="landing-footer">
        <BrandLogo size={28} />
        <span>
          Market data source: OGD India / AGMARKNET daily reports. Built by CodeFarm · Team 13.
        </span>
      </footer>
    </div>
  );
}
