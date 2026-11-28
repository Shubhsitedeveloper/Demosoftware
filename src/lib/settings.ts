import "server-only";
import { db } from "./db";

export const SETTING_DEFAULTS = {
  agencyName: "Apni Agency",
  defaultShare: "70",
  aiLanguage: "Hinglish",
} as const;
export type SettingKey = keyof typeof SETTING_DEFAULTS;

export async function getSetting(key: SettingKey): Promise<string> {
  const row = await db.setting.findUnique({ where: { key } });
  return row?.value ?? SETTING_DEFAULTS[key];
}
export async function setSetting(key: SettingKey, value: string) {
  await db.setting.upsert({ where: { key }, create: { key, value }, update: { value } });
}
