import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { PageHeader } from "@/components/ui/misc";
import { CardsView } from "./cards-view";

export const metadata = { title: "Cards & links" };

export default async function CardsPage({ searchParams }: { searchParams: Promise<{ need?: string | string[] }> }) {
  const user = await requireUser();
  const { need } = await searchParams;
  const isAdmin = user.role === "ADMIN";
  const [products, links] = await Promise.all([
    db.product.findMany({ where: isAdmin ? {} : { active: true }, orderBy: [{ active: "desc" }, { commission: "desc" }, { id: "asc" }] }),
    db.productLink.findMany({ where: { userId: user.id }, select: { productId: true, url: true } }),
  ]);
  return (
    <div className="animate-in">
      <PageHeader title="Cards & GroMo links" description={isAdmin ? "The card catalog, eligibility rules, commissions and default GroMo links" : "Which card to pitch to whom, what you earn on each, and your own GroMo links"} />
      <CardsView
        isAdmin={isAdmin}
        needLinks={need === "links"}
        share={isAdmin ? null : user.payoutShare}
        cards={products.map((p) => ({
          id: p.id, name: p.name, bank: p.bank, joiningFee: p.joiningFee, annualFee: p.annualFee, minIncome: p.minIncome, minCibil: p.minCibil,
          minAge: p.minAge, maxAge: p.maxAge, employment: p.employment, cities: p.cities, ltf: p.ltf, highlights: p.highlights,
          commission: p.commission, defaultLink: p.defaultLink, active: p.active,
        }))}
        myLinks={Object.fromEntries(links.map((l) => [l.productId, l.url]))}
      />
    </div>
  );
}
