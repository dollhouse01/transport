import { refundPayment } from "@/app/actions";
import { ConfirmAction } from "@/components/forms";
import { formatNaira, label } from "@/lib/format";

export const AmountField = ({ maxKobo }: { maxKobo: number }) => (
  <label className="field"><span>Amount to refund, up to {formatNaira(maxKobo)}</span><input name="amount" inputMode="decimal" required defaultValue={maxKobo / 100} /></label>
);

export const RefundButton = ({ id, name, passenger, gateway, leftKobo }: { id: string; name: string; passenger: string; gateway: string; leftKobo: number }) => (
  <ConfirmAction action={refundPayment} values={{ id }} button="Refund" tone="danger" title={`Refund ${name}?`} body={`The money goes back to ${passenger}. This can't be undone.`} reason="Reason" confirm="Send refund">
    <AmountField maxKobo={leftKobo} />
    <label className="field"><span>Send it to</span>
      <select name="to">{gateway !== "wallet" && <option value="original">The card or bank they paid with, through {label(gateway)}</option>}<option value="wallet">Their InterRide wallet, within a minute</option></select>
    </label>
  </ConfirmAction>
);
