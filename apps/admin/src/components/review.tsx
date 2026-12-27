import type { ActionState } from "@/app/actions";
import { ConfirmAction } from "@/components/forms";
import type { VerificationStatus } from "@/lib/api/interride-api";

/** Approve, ask for more, reject or suspend. Only the steps that make sense for the current status are offered. */
export function ReviewButtons({ action, id, what, status }: {
  action: (state: ActionState, form: FormData) => Promise<ActionState>;
  id: string;
  what: "driver" | "vehicle";
  status: VerificationStatus;
}) {
  if (status === "not_submitted") return null;
  const approved = status === "approved";
  return (
    <div className="actions">
      {!approved && <ConfirmAction action={action} values={{ id, decision: "approve" }} button={`Approve ${what}`} tone="primary" title={`Approve this ${what}?`}
        body={what === "driver" ? "They can publish trips as soon as one of their vehicles is also approved." : "The owner can publish trips with this vehicle if they are approved as a driver."} confirm="Approve" />}
      <ConfirmAction action={action} values={{ id, decision: "request_update" }} button="Ask for more" title="Ask for more information"
        body="They can't publish trips until they send it again and you approve it." reason="What do they need to send? They will see this." confirm="Send request" />
      {!approved && status !== "rejected" && <ConfirmAction action={action} values={{ id, decision: "reject" }} button="Reject" tone="danger" title={`Reject this ${what}?`}
        body="They will be told the reason." reason="Reason. They will see this." confirm="Reject" />}
      {approved && <ConfirmAction action={action} values={{ id, decision: "suspend" }} button={`Suspend ${what}`} tone="danger" title={`Suspend this ${what}?`}
        body={what === "driver" ? "They can't publish trips while suspended. They can still travel as a passenger." : "No new trips can be published with this vehicle."} reason="Reason. They will see this." confirm="Suspend" />}
    </div>
  );
}
