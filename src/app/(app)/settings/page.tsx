import { cookies } from "next/headers";
import { EyeOff, FileLock2, KeyRound, Lock, ShieldCheck, UserRound, Building2, MessageSquareText, Database, Monitor } from "lucide-react";
import { requireUser, SESSION_COOKIE } from "@/lib/auth";
import { db } from "@/lib/db";
import { sha256 } from "@/lib/crypto";
import { getSetting } from "@/lib/settings";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/misc";
import { ROLE_LABEL } from "@/lib/constants";
import { ProfileForm, PasswordForm, SessionsCard, AgencyForm, TemplatesManager, PurgeForm } from "./settings-client";

export const metadata = { title: "Settings" };

function Section({ icon: Icon, title, description, children }: { icon: typeof Lock; title: string; description: string; children: React.ReactNode }) {
  return (
    <Card>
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
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const currentHash = token ? sha256(token) : "";
  const [me, sessions] = await Promise.all([
    db.user.findUniqueOrThrow({ where: { id: user.id }, select: { name: true, phone: true, email: true } }),
    db.session.findMany({ where: { userId: user.id, expiresAt: { gt: new Date() } }, orderBy: { createdAt: "desc" } }),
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
      <div className="grid gap-5 lg:grid-cols-2">
        <Section icon={UserRound} title="Profile" description="Aapka naam aur phone">
          <ProfileForm name={me.name} phone={me.phone ?? ""} />
        </Section>
        <Section icon={KeyRound} title="Password badlein" description="Badalne par baaki sab devices se logout ho jayega">
          <PasswordForm />
        </Section>
        <div className="lg:col-span-2">
          <Section icon={Monitor} title="Active devices" description="Jahan-jahan aap logged in hain">
            <SessionsCard
              sessions={sessions.map((s) => ({
                id: s.id,
                current: s.tokenHash === currentHash,
                ip: s.ip,
                userAgent: s.userAgent,
                createdAt: s.createdAt.toISOString(),
                expiresAt: s.expiresAt.toISOString(),
              }))}
            />
          </Section>
        </div>

        {admin && (
          <>
            <div className="lg:col-span-2 pt-4">
              <h2 className="text-xs font-medium tracking-wider text-fg-subtle uppercase">Admin</h2>
            </div>
            <Section icon={Building2} title="Agency" description="Naam, default payout aur AI ki bhasha">
              <AgencyForm agencyName={admin[0]} defaultShare={admin[1]} aiLanguage={admin[2]} />
            </Section>
            <Section icon={ShieldCheck} title="Data aur privacy" description="Customer data kaise surakshit rehta hai">
              <ul className="space-y-3 text-sm">
                <li className="flex gap-3"><FileLock2 className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden /><span><b>Encrypted phone numbers.</b> Har number AES-256-GCM se encrypt hokar save hota hai. Duplicate check ek keyed hash se hota hai, asli number se nahi.</span></li>
                <li className="flex gap-3"><EyeOff className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden /><span><b>Masking.</b> Agents aur Team Leaders ko sirf aakhri 4 digit dikhte hain. Call ya WhatsApp button se number khulta hai, aur har baar record hota hai.</span></li>
                <li className="flex gap-3"><Lock className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden /><span><b>Export sirf Admin.</b> Data download sirf Admin kar sakta hai, aur har export audit log mein jata hai.</span></li>
                <li className="flex gap-3"><ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden /><span><b>AI ko private data nahi jata.</b> AI ko sirf income, CIBIL, city jaisi jaankari jaati hai. Naam, number, PAN, Aadhaar kabhi nahi.</span></li>
                <li className="flex gap-3"><Database className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden /><span><b>DPDP Act.</b> Har lead ka consent record hota hai. Jinhe zaroorat nahi, unka data neeche se mitayein.</span></li>
              </ul>
            </Section>
            <div className="lg:col-span-2">
              <Section icon={MessageSquareText} title="WhatsApp templates" description="Agents inhe GroMo link bhejte waqt use karte hain">
                <TemplatesManager templates={admin[3].map((t) => ({ id: t.id, name: t.name, body: t.body }))} />
              </Section>
            </div>
            <div className="lg:col-span-2">
              <Section icon={Database} title="Data retention" description="Purane Not Interested aur Rejected leads hamesha ke liye mitayein">
                <PurgeForm />
              </Section>
            </div>
          </>
        )}
      </div>
    </>
  );
}
