import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { aiEnabled } from "@/lib/ai";
import { visibleUserIds } from "@/lib/access";
import { getSetting } from "@/lib/settings";
import { PageHeader } from "@/components/ui/misc";
import { AiTabs } from "./ai-tabs";

export const metadata = { title: "AI Assistant" };

export default async function AiPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const user = await requireUser();
  const { tab } = await searchParams;
  const ids = await visibleUserIds(user);
  const [cards, agents, language] = await Promise.all([
    db.product.findMany({ where: { active: true }, select: { id: true, name: true, bank: true }, orderBy: [{ bank: "asc" }, { name: "asc" }] }),
    db.user.findMany({
      where: { active: true, role: { in: ["AGENT", "TEAM_LEADER"] }, ...(ids ? { id: { in: ids } } : {}) },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
    getSetting("aiLanguage"),
  ]);
  const enabled = aiEnabled();
  return (
    <div className="animate-in">
      <PageHeader title="AI Assistant" description="Objection replies, call scripts, coaching and answers from your own data" />
      {!enabled && user.role !== "ADMIN" && (
        <p className="mb-4 rounded-xl bg-surface-2 px-4 py-3 text-sm text-fg-muted" role="status">
          AI is not switched on yet, so you get quick built-in answers. Ask your admin to turn AI on for answers written for each customer.
        </p>
      )}
      {!enabled && user.role === "ADMIN" && (
        <p className="mb-4 rounded-xl bg-warning-soft px-4 py-3 text-sm text-warning" role="status">
          The AI key is not set, so answers come from built-in rules and are marked &ldquo;Quick answer&rdquo;. Add <code className="font-mono">GEMINI_API_KEY</code> on the server to turn AI on.
        </p>
      )}
      <AiTabs
        initialTab={tab}
        defaultLanguage={language}
        cards={cards.map((c) => ({ id: c.id, label: `${c.bank} ${c.name}` }))}
        agents={agents}
        me={{ id: user.id, name: user.name, role: user.role }}
      />
    </div>
  );
}
