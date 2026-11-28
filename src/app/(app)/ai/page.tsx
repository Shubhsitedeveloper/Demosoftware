import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { aiEnabled } from "@/lib/ai";
import { visibleUserIds } from "@/lib/access";
import { PageHeader } from "@/components/ui/misc";
import { AiTabs } from "./ai-tabs";

export const metadata = { title: "AI Sathi" };

export default async function AiPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const user = await requireUser();
  const { tab } = await searchParams;
  const ids = await visibleUserIds(user);
  const [cards, agents] = await Promise.all([
    db.product.findMany({ where: { active: true }, select: { id: true, name: true, bank: true }, orderBy: [{ bank: "asc" }, { name: "asc" }] }),
    db.user.findMany({
      where: { active: true, role: { in: ["AGENT", "TEAM_LEADER"] }, ...(ids ? { id: { in: ids } } : {}) },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
  ]);
  const enabled = aiEnabled();
  return (
    <div className="animate-in">
      <PageHeader title="AI Sathi" description="Call ke dauraan jawab, script, coaching aur apne data se sawal" />
      {!enabled && user.role === "ADMIN" && (
        <p className="mb-4 rounded-xl bg-warning-soft px-4 py-3 text-sm text-warning" role="status">
          AI off hai — server par <code className="font-mono">ANTHROPIC_API_KEY</code> set karein. Tab tak built-in suggestions dikh rahe hain.
        </p>
      )}
      <AiTabs
        initialTab={tab}
        cards={cards.map((c) => ({ id: c.id, label: `${c.bank} ${c.name}` }))}
        agents={agents}
        me={{ id: user.id, name: user.name, role: user.role }}
      />
    </div>
  );
}
