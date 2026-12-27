import Link from "next/link";
import { deleteSchedule, setScheduleActive, updateSchedule } from "@/app/actions";
import { ConfirmAction } from "@/components/forms";
import { Days, Expiry, Status, Table, Two } from "@/components/ui";
import type { Bus, City, CompanyDetail, Schedule, Terminal } from "@/lib/api/interride-api";
import { formatDuration, formatNaira, WEEKDAYS } from "@/lib/format";

// Tables and form fields shared by the company, bus, terminal and timetable pages.

export const BusTable = ({ rows, empty = "No buses yet." }: { rows: Bus[]; empty?: string }) => (
  <Table rows={rows} empty={empty} columns={[
    { head: "Plate", cell: (b) => <Two title={<Link className="nowrap" href={`/buses/${b.id}`}>{b.plateNumber}</Link>} sub={`${b.make} ${b.model} ${b.year}`} /> },
    { head: "Company", cell: (b) => <Link href={`/companies/${b.company.id}`}>{b.company.name}</Link> },
    { head: "Seats", num: true, cell: (b) => b.seats },
    { head: "Papers", cell: (b) => <Status value={b.verification} /> },
    { head: "Service", cell: (b) => <Status value={b.service} /> },
    { head: "Insurance", cell: (b) => <Expiry date={b.insuranceExpiresOn} /> },
    { head: "Roadworthiness", cell: (b) => <Expiry date={b.roadworthinessExpiresOn} /> },
  ]} />
);

export const TerminalTable = ({ rows, empty = "No terminals yet." }: { rows: Terminal[]; empty?: string }) => (
  <Table rows={rows} empty={empty} columns={[
    { head: "Terminal", cell: (t) => <Two title={<Link href={`/terminals/${t.id}`}>{t.name}</Link>} sub={t.address} /> },
    { head: "City", cell: (t) => t.city.name },
    { head: "Open", cell: (t) => <span className="nowrap">{t.opensAt}–{t.closesAt}</span> },
    { head: "Companies", num: true, cell: (t) => t.companies.length },
    { head: "Status", cell: (t) => <Status value={t.active ? "active" : "closed"} /> },
  ]} />
);

export const DayPicker = ({ days = [1, 2, 3, 4, 5, 6, 7] }: { days?: number[] }) => (
  <fieldset className="plain-set field">
    <legend>Days</legend>
    <div className="pick">{WEEKDAYS.map((name, i) => <label key={name}><input type="checkbox" name="days" value={i + 1} defaultChecked={days.includes(i + 1)} />{name.slice(0, 3)}</label>)}</div>
  </fieldset>
);

export const ScheduleTable = ({ rows, write, empty = "No departures yet." }: { rows: Schedule[]; write: boolean; empty?: string }) => (
  <Table rows={rows} empty={empty} columns={[
    { head: "Leaves", cell: (s) => <Two title={<strong>{s.departsAt}</strong>} sub={formatDuration(s.durationMinutes)} /> },
    { head: "From", cell: (s) => <Two title={s.from.city.name} sub={<Link href={`/terminals/${s.from.id}`}>{s.from.name}</Link>} /> },
    { head: "To", cell: (s) => <Two title={s.to.city.name} sub={<Link href={`/terminals/${s.to.id}`}>{s.to.name}</Link>} /> },
    { head: "Days", cell: (s) => <Days days={s.days} /> },
    { head: "Company", cell: (s) => <Two title={<Link href={`/companies/${s.company.id}`}>{s.company.name}</Link>} sub={s.bus ? <Link href={`/buses/${s.bus.id}`}>{s.bus.plateNumber}</Link> : "No bus chosen"} /> },
    { head: "Fare", num: true, cell: (s) => formatNaira(s.farePerSeatKobo) },
    { head: "Status", cell: (s) => <Status value={s.active ? "active" : "paused"} /> },
    { head: "", num: true, cell: (s) => write && (
      <div className="row-actions">
        <ConfirmAction action={updateSchedule} values={{ id: s.id }} button="Edit" title={`${s.from.city.name} to ${s.to.city.name}`} body="Changes show on the timetable at once." confirm="Save">
          <label className="field"><span>Leaves at</span><input name="departsAt" type="time" required defaultValue={s.departsAt} /></label>
          <label className="field"><span>Fare a seat, in naira</span><input name="fare" inputMode="decimal" required defaultValue={s.farePerSeatKobo / 100} /></label>
          <DayPicker days={s.days} />
        </ConfirmAction>
        <ConfirmAction action={setScheduleActive} values={{ id: s.id, active: String(!s.active) }} button={s.active ? "Pause" : "Resume"} title={s.active ? "Pause this departure?" : "Resume this departure?"}
          body={s.active ? "It stays on the list and can be resumed." : "It runs again on its days."} confirm={s.active ? "Pause" : "Resume"} />
        <ConfirmAction action={deleteSchedule} values={{ id: s.id }} button="Delete" tone="danger" title="Delete this departure?" body="This can't be undone. To stop it for a while, pause it." confirm="Delete" />
      </div>
    ) },
  ]} />
);

export const CityField = ({ cities, value }: { cities: City[]; value?: string }) => (
  <label className="field"><span>City</span>
    <select name="cityId" required defaultValue={value ?? ""}><option value="" disabled>Choose a city</option>{cities.map((c) => <option key={c.id} value={c.id}>{c.name}, {c.state}</option>)}</select>
  </label>
);

export const CompanyFields = ({ company: c, cities }: { company?: CompanyDetail; cities: City[] }) => (
  <>
    <div className="settings">
      <label className="field"><span>Company name</span><input name="name" required maxLength={120} defaultValue={c?.name} /></label>
      <label className="field"><span>RC number</span><input name="rcNumber" required maxLength={20} defaultValue={c?.rcNumber} /><small>From the CAC certificate, for example RC123456.</small></label>
      <label className="field"><span>Phone</span><input name="phone" type="tel" required maxLength={20} defaultValue={c?.phone} /></label>
      <label className="field"><span>Email</span><input name="email" type="email" required maxLength={200} defaultValue={c?.email} /></label>
      <CityField cities={cities} value={c?.city.id} />
      <label className="field"><span>Office address</span><input name="address" required maxLength={250} defaultValue={c?.address} /></label>
      <label className="field"><span>Contact person</span><input name="contactName" required maxLength={100} defaultValue={c?.contactName} /></label>
    </div>
    <label className="field"><span>Directors</span><textarea name="directors" rows={3} defaultValue={c?.directors.map((d) => [d.name, d.phone].filter(Boolean).join(", ")).join("\n")} /><small>One on each line: name, phone.</small></label>
  </>
);

export const BusFields = ({ bus: b }: { bus?: Bus }) => (
  <>
    <label className="field"><span>Plate number</span><input name="plateNumber" required maxLength={12} defaultValue={b?.plateNumber} /></label>
    <label className="field"><span>Make</span><input name="make" required maxLength={40} defaultValue={b?.make} /></label>
    <label className="field"><span>Model</span><input name="model" required maxLength={40} defaultValue={b?.model} /></label>
    <label className="field"><span>Year</span><input name="year" type="number" required min={1980} defaultValue={b?.year} /></label>
    <label className="field"><span>Passenger seats</span><input name="seats" type="number" required min={5} max={80} defaultValue={b?.seats} /></label>
    <label className="field"><span>Insurance expires</span><input name="insuranceExpiresOn" type="date" required defaultValue={b?.insuranceExpiresOn} /></label>
    <label className="field"><span>Roadworthiness expires</span><input name="roadworthinessExpiresOn" type="date" required defaultValue={b?.roadworthinessExpiresOn} /></label>
    <label className="check"><input type="checkbox" name="airConditioned" defaultChecked={b?.airConditioned} /> Air conditioned</label>
  </>
);

export const TerminalFields = ({ terminal: t, cities, companies }: { terminal?: Terminal; cities: City[]; companies: { id: string; name: string }[] }) => (
  <>
    <div className="settings">
      <label className="field"><span>Terminal name</span><input name="name" required maxLength={100} defaultValue={t?.name} /></label>
      <CityField cities={cities} value={t?.city.id} />
      <label className="field"><span>Address</span><input name="address" required maxLength={250} defaultValue={t?.address} /></label>
      <label className="field"><span>Phone</span><input name="phone" type="tel" maxLength={20} defaultValue={t?.phone ?? ""} /></label>
      <label className="field"><span>Opens</span><input name="opensAt" type="time" required defaultValue={t?.opensAt ?? "06:00"} /></label>
      <label className="field"><span>Closes</span><input name="closesAt" type="time" required defaultValue={t?.closesAt ?? "20:00"} /></label>
      <label className="field"><span>Position on the map</span><input name="place" placeholder="9.0765, 7.3986" defaultValue={t?.lat != null && t.lng != null ? `${t.lat}, ${t.lng}` : ""} /><small>Latitude, longitude. Google Maps shows both when you press and hold a place.</small></label>
    </div>
    <fieldset className="plain-set field">
      <legend>Companies that use it</legend>
      <div className="pick">{companies.map((c) => <label key={c.id}><input type="checkbox" name="companyIds" value={c.id} defaultChecked={t?.companies.some((x) => x.id === c.id)} />{c.name}</label>)}</div>
    </fieldset>
    {t && <label className="check"><input type="checkbox" name="closed" defaultChecked={!t.active} /> Closed for now</label>}
  </>
);
