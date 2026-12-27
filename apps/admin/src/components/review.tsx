import type { ActionState } from "@/app/actions";
import { ConfirmAction } from "@/components/forms";
import type { VerificationStatus } from "@/lib/api/interride-api";

const EFFECT = {
  driver: ["They can publish trips as soon as one of their vehicles is also approved.", "They can't publish trips while suspended. They can still travel as a passenger."],
  vehicle: ["The owner can publish trips with this vehicle if they are approved as a driver.", "No new trips can be published with this vehicle."],
  customer: ["Their identity is confirmed. If KYC is required, they can now book.", "Their identity no longer counts as confirmed."],
  company: ["Its buses and timetable can be used.", "Its timetable can't be used while it is suspended."],
  bus: ["It can be put on the timetable.", "It can't be put on the timetable while suspended."],
} as const;

/** Approve, ask for more, reject or suspend. Only the steps that make sense for the current status are offered. */
export function ReviewButtons({ action, id, what, status, warning }: {
  action: (state: ActionState, form: FormData) => Promise<ActionState>;
  id: string;
  what: keyof typeof EFFECT;
  status: VerificationStatus;
  /** Something to know before approving, for example that no check has passed. */
  warning?: string;
}) {
  if (status === "not_submitted") return null;
  const approved = status === "approved";
  return (
    <div className="actions">
      {!approved && <ConfirmAction action={action} values={{ id, decision: "approve" }} button={`Approve ${what}`} tone="primary" title={`Approve this ${what}?`}
        body={[warning, EFFECT[what][0]].filter(Boolean).join(" ")} confirm="Approve" />}
      <ConfirmAction action={action} values={{ id, decision: "request_update" }} button="Ask for more" title="Ask for more information"
        body="The approval waits until they send it and you look again." reason="What do they need to send? They will see this." confirm="Send request" />
      {!approved && status !== "rejected" && <ConfirmAction action={action} values={{ id, decision: "reject" }} button="Reject" tone="danger" title={`Reject this ${what}?`}
        body="They will be told the reason." reason="Reason. They will see this." confirm="Reject" />}
      {approved && <ConfirmAction action={action} values={{ id, decision: "suspend" }} button={`Suspend ${what}`} tone="danger" title={`Suspend this ${what}?`}
        body={EFFECT[what][1]} reason="Reason. They will see this." confirm="Suspend" />}
    </div>
  );
}
