import type { Metadata } from "next";
import { saveSettings } from "@/app/actions";
import { ActionForm } from "@/components/forms";
import { PageHead, Section } from "@/components/ui";
import { requireSession } from "@/lib/session";
import { inNaira, localName, SETTING_RULES, SETTING_SWITCHES, type NumberSetting, type TripRule, WEB_LIVENESS } from "@/lib/settings-rules";
import type { Settings } from "@/lib/api/interride-api";

export const metadata: Metadata = { title: "Settings" };

const TRIP_FIELDS = ["feeFixedKobo", "feePercent", "minOfferPercent", "offerExpiryMinutes", "paymentWindowMinutes", "cancelFullRefundHoursBefore", "cancelLateRefundPercent", "noShowGraceMinutes"] as const satisfies TripRule[];

function NumberField({ name, settings }: { name: NumberSetting; settings: Settings }) {
  const rule = SETTING_RULES[name];
  const value = inNaira(name) ? settings[name] / 100 : settings[name];
  const input = <input name={name} type="number" step={1} min={rule.min} max={rule.max} required defaultValue={value} />;
  return (
    <label className="field">
      <span>{rule.label.replace(" (short rides)", "")}</span>
      <div className="with-unit">{rule.unit === "₦" ? <>₦ {input}</> : <>{input} {rule.unit}</>}</div>
      <small>{rule.hint}</small>
    </label>
  );
}

export default async function SettingsPage() {
  const { api, can } = await requireSession();
  const settings = await api.settings();
  const field = (name: NumberSetting) => <NumberField key={name} name={name} settings={settings} />;
  const box = (name: keyof typeof SETTING_SWITCHES) => <label className="check"><input type="checkbox" name={name} defaultChecked={settings[name]} /> {SETTING_SWITCHES[name]}</label>;
  const feeType = (name: "feeType" | "localFeeType") => (
    <label className="field"><span>Fee type</span>
      <select name={name} defaultValue={settings[name]}><option value="fixed">Fixed amount for each booking</option><option value="percent">Percentage of the fare</option></select>
    </label>
  );
  const groups = (
    <div className="stack">
      <Section title="Long trips">
        <p className="lead">Between cities in different states.</p>
        <div className="settings">{feeType("feeType")}{TRIP_FIELDS.map(field)}</div>
        {box("cancelFeeRefundable")}
      </Section>
      <Section title="Short rides">
        <p className="lead">In and around one big city, such as Kubwa to Wuse in Abuja.</p>
        <div className="settings">{feeType("localFeeType")}{TRIP_FIELDS.map((name) => field(localName(name)))}</div>
        {box("localCancelFeeRefundable")}
      </Section>
      <Section title="Every trip"><div className="settings">{(["maxCounterOffers", "maxNegotiationsPerTrip", "completionTimeoutHours", "refundApprovalAboveKobo"] as const).map(field)}</div></Section>
      <Section title="Identity checks">
        {box("customerKycRequired")}
        {box("autoNinCheck")}
        {box("livenessRequired")}
        <label className="field narrow"><span>Who may do the liveness check on the website</span>
          <select name="webLiveness" defaultValue={settings.webLiveness}>{Object.entries(WEB_LIVENESS).map(([value, text]) => <option key={value} value={value}>{text}</option>)}</select>
          <small>A recording can be played into a browser, so a check in the app is safer.</small>
        </label>
        <small>The provider may charge for each check.</small>
      </Section>
      <Section title="Wallets">
        <p className="notice">Holding customers&apos; money may need a licence, or a licensed partner. Turn top-ups on only once that is settled.</p>
        {box("walletTopUpsEnabled")}
        <div className="settings">{(["walletLimitKobo", "walletLimitVerifiedKobo"] as const).map(field)}</div>
      </Section>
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
