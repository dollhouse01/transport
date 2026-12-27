import type { AdminRole } from "@/lib/api/interride-api";
import { ROLE_LABELS } from "@/lib/permissions";

export const RoleField = ({ value }: { value?: AdminRole }) => (
  <label className="field"><span>Role</span>
    <select name="role" defaultValue={value ?? "support"}>{Object.entries(ROLE_LABELS).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select>
  </label>
);
