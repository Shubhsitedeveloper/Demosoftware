import { requireUser } from "@/lib/auth";
import { aiEnabled } from "@/lib/ai";
import { PageHeader } from "@/components/ui/misc";
import { callingQueue, queueCount, todayProgress } from "@/components/lead/data";
import { toCallingLead } from "@/components/lead/serialize";
import { CallingClient } from "./calling-client";

export const metadata = { title: "Calling" };
export const dynamic = "force-dynamic";

export default async function CallingPage() {
  const user = await requireUser();
  const [[first], progress, remaining] = await Promise.all([callingQueue(user.id, [], 1), todayProgress(user.id), queueCount(user.id)]);
  const lead = first ? await toCallingLead(user, first) : null;
  return (
    <div className="animate-in">
      <PageHeader title="Calling mode" description="One lead at a time: due follow-ups first, then hot leads, then new leads." />
      <CallingClient initialLead={lead} initialProgress={progress} initialRemaining={remaining} aiOn={aiEnabled()} agentName={user.name.split(" ")[0]} />
    </div>
  );
}
