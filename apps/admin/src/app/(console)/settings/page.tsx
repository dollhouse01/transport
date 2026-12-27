import type { Metadata } from "next";
import { saveSettings } from "@/app/actions";
import { ActionForm } from "@/components/forms";
import { PageHead, Section } from "@/components/ui";
import { requireSession } from "@/lib/session";
import { SETTING_RULES, type NumberSetting } from "@/lib/settings-rules";
import type { Settings } from "@/lib/api/interride-api";

export const metadata: Metadata = { title: "Settings" };

function NumberField({ name, settings }: { name: NumberSetting; settings: Settings }) {
  const rule = SETTING_RULES[name];
  const value = name === "feeFixedKobo" ? settings[name] / 100 : settings[name];
  const input = <input name={name} type="number" step={1} min={rule.min} max={rule.max} required defaultValue={value} />;
  return (
    <label className="field">
      <span>{rule.label}</span>
      <div className="with-unit">{rule.unit === "₦" ? <>₦ {input}</> : <>{input} {rule.unit}</>}</div>
      <small>{rule.hint}</small>
    </label>
  );
}

export default async function SettingsPage() {
  const { api, can } = await requireSession();
  const settings = await api.settings();
  const field = (name: NumberSetting) => <NumberField key={name} name={name} settings={settings} />;
  const groups = (
    <div className="stack">
      <Section title="Booking fee">
        <div className="settings">
          <label className="field"><span>Fee type</span>
            <select name="feeType" defaultValue={settings.feeType}><option value="fixed">Fixed amount for each booking</option><option value="percent">Percentage of the fare</option></select>
          </label>
          {field("feeFixedKobo")}{field("feePercent")}
        </div>
      </Section>
      <Section title="Negotiation"><div className="settings">{(["minOfferPercent", "maxCounterOffers", "offerExpiryMinutes", "maxNegotiationsPerTrip"] as const).map(field)}</div></Section>
      <Section title="Payment and cancellation">
        <div className="settings">{(["paymentWindowMinutes", "cancelFullRefundHoursBefore", "cancelLateRefundPercent"] as const).map(field)}</div>
        <label className="check"><input type="checkbox" name="cancelFeeRefundable" defaultChecked={settings.cancelFeeRefundable} /> Also return the booking fee when a passenger cancels</label>
      </Section>
      <Section title="Journey"><div className="settings">{(["noShowGraceMinutes", "completionTimeoutHours"] as const).map(field)}</div></Section>
    </div>
  );
  return (
    <>
      <PageHead title="Settings" intro="New values apply to new offers and bookings. Agreed fares and existing bookings keep the terms they were made with." />
      {can("settings.write")
        ? <ActionForm action={saveSettings} submit="Save settings" saved="Settings saved." className="stack">{groups}</ActionForm>
        : <><p className="notice">Only a super admin can change these.</p><fieldset disabled className="plain-set">{groups}</fieldset></>}
    </>
  );
}
