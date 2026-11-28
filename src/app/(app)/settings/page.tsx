import { EyeOff, FileLock2, KeyRound, Lock, ShieldCheck, UserRound, Building2, MessageSquareText, Database, Monitor, Smartphone, UserX } from "lucide-react";
import { currentSessionHash, requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { twoStepStatus } from "@/lib/two-step";
import { getSetting } from "@/lib/settings";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/misc";
import { ROLE_LABEL } from "@/lib/constants";
import { approxIp, deviceName, isMobileAgent } from "@/lib/device";
import { ProfileForm, PasswordForm, SessionsCard, AgencyForm, TemplatesManager, PurgeForm, EraseCustomer } from "./settings-client";
import { TwoStepCard } from "./two-step-client";

export const metadata = { title: "Settings" };

function Section({ icon: Icon, title, description, children, id }: { icon: typeof Lock; title: string; description: string; children: React.ReactNode; id?: string }) {
  return (
    <Card id={id} className={id ? "scroll-mt-20" : undefined}>
      <CardHeader
        title={<span className="flex items-center gap-2"><Icon className="h-4 w-4 text-fg-subtle" aria-hidden />{title}</span>}
        description={description}
      />
      <CardBody>{children}</CardBody>
    </Card>
  );
}

export default async function SettingsPage() {
  const user = await requireUser();
  const isAdmin = user.role === "ADMIN";
  const [me, sessions, twoStep, currentHash] = await Promise.all([
    db.user.findUniqueOrThrow({ where: { id: user.id }, select: { name: true, phone: true, email: true } }),
    db.session.findMany({ where: { userId: user.id, expiresAt: { gt: new Date() } }, orderBy: { lastSeenAt: "desc" } }),
    twoStepStatus(user.id),
    currentSessionHash(),
  ]);
  const admin = isAdmin
    ? await Promise.all([
        getSetting("agencyName"),
        getSetting("defaultShare"),
        getSetting("aiLanguage"),
        db.template.findMany({ orderBy: { createdAt: "asc" } }),
      ])
    : null;

  return (
    <>
      <PageHeader title="Settings" description={`${me.email} · ${ROLE_LABEL[user.role]}`} />
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <Section icon={UserRound} title="Profile" description="Your name and phone number">
          <ProfileForm name={me.name} phone={me.phone ?? ""} />
        </Section>
        <Section icon={KeyRound} title="Change password" description="Changing it signs you out on all other devices">
          <PasswordForm />
        </Section>
        {(isAdmin || twoStep.enabled) && (
          <div className="min-w-0 lg:col-span-2">
            <Section id="two-step" icon={Smartphone} title="Two-step sign-in" description="Ask for a code from an authenticator app after your password">
              <TwoStepCard enabled={twoStep.enabled} enabledAt={twoStep.enabledAt?.toISOString() ?? null} recoveryCodesLeft={twoStep.recoveryCodesLeft} dueAt={user.twoStepDueAt?.toISOString() ?? null} required={isAdmin} />
            </Section>
          </div>
        )}
        <div className="min-w-0 lg:col-span-2">
          <Section id="devices" icon={Monitor} title="Signed-in devices" description="Every phone and computer where your account is signed in">
            <SessionsCard
              sessions={sessions
                .map((s) => ({
                  id: s.id,
                  current: s.tokenHash === currentHash,
                  device: deviceName(s.userAgent),
                  mobile: isMobileAgent(s.userAgent),
                  ip: approxIp(s.ip),
                  createdAt: s.createdAt.toISOString(),
                  lastSeenAt: s.lastSeenAt.toISOString(),
                }))
                .sort((a, b) => Number(b.current) - Number(a.current))}
            />
          </Section>
        </div>

        {admin && (
          <>
            <div className="lg:col-span-2 pt-4">
              <h2 className="text-xs font-medium tracking-wider text-fg-subtle uppercase">Admin</h2>
            </div>
            <Section icon={Building2} title="Agency" description="Name, default payout share and AI language">
              <AgencyForm agencyName={admin[0]} defaultShare={admin[1]} aiLanguage={admin[2]} />
            </Section>
            <Section icon={ShieldCheck} title="Data and privacy" description="How customer data is kept safe">
              <ul className="space-y-3 text-sm">
                <li className="flex gap-3"><FileLock2 className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden /><span><b>Encrypted phone numbers.</b> Every number is stored encrypted with AES-256-GCM. Duplicate checks use a keyed hash, not the real number.</span></li>
                <li className="flex gap-3"><EyeOff className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden /><span><b>Masking.</b> Agents and team leaders see only the last 4 digits. The number is used only through the Call or WhatsApp button, and each use is recorded.</span></li>
                <li className="flex gap-3"><Lock className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden /><span><b>Admin-only export.</b> Only an admin can download data, and every export is written to the audit log.</span></li>
                <li className="flex gap-3"><ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden /><span><b>No private data goes to the AI.</b> The AI receives only details such as income, CIBIL and city. Phone numbers, PAN, Aadhaar, emails and customer names are removed from typed text before anything is sent.</span></li>
                <li className="flex gap-3"><Database className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden /><span><b>DPDP Act.</b> A lead can be called or messaged only when consent is on record. Do-Not-Call numbers stay blocked for good, even after their data is deleted. Use the tools below to delete old data or to erase one customer on request.</span></li>
              </ul>
            </Section>
            <div className="min-w-0 lg:col-span-2">
              <Section icon={MessageSquareText} title="WhatsApp templates" description="Agents use these when sending a GroMo link">
                <TemplatesManager templates={admin[3].map((t) => ({ id: t.id, name: t.name, body: t.body }))} />
              </Section>
            </div>
            <Section icon={Database} title="Data retention" description="Permanently delete old Not Interested and Rejected leads">
              <PurgeForm twoStep={twoStep.enabled} />
            </Section>
            <Section icon={UserX} title="Erase one customer" description="For a customer who asks for their data to be deleted">
              <EraseCustomer twoStep={twoStep.enabled} />
            </Section>
          </>
        )}
      </div>
    </>
  );
}
