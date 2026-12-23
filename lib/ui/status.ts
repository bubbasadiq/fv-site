// One colour rule for every status in the app.
// grey: not started or parked; blue: waiting on someone; green: done or in good standing;
// amber: needs attention soon; red: rejected, late, blocked or out of service.

export type Tone = "grey" | "blue" | "green" | "amber" | "red";

const RED = /(REJECTED|CANCELLED|LOST|NOT_AWARDED|DECLINED|BLACKLISTED|OVERDUE|BLOCKED|CRITICAL|EXPIRED|OUT_OF_SERVICE|ABSENT|TERMINATION|DISQUALIFIED|FAILED)/;
const AMBER = /(ON_HOLD|SUSPENDED|PARTIAL|PARTIALLY|HIGH|URGENT|EXPIRING|ON_LEAVE|FOLLOW_UP|RETURNED|VARIANCE|LOW_STOCK)/;
const GREEN = /(APPROVED|COMPLETED|ACTIVE|CURRENT|WON|AWARDED|ACCEPTED|DELIVERED|CLOSED|FULFILLED|SHORTLISTED|REVIEWED|RECEIVED|PAID|RECONCILED|CERTIFIED|ISSUED|POSTED|DONE|ON_DUTY|QUALIFIED|RESOLVED|SIGNED_OUT|PRESENT|VALID)/;
const BLUE = /(SUBMITTED|IN_REVIEW|UNDER_EVALUATION|IN_PROGRESS|PURSUING|SENT|SCHEDULED|PENDING|ORDERED|OPEN|NEW|CONTACTED|PREPARING|QUALIFYING|IDENTIFIED|REPORTED|INVESTIGATING|WAITING|ON_SITE|PLANNING|PROSPECTIVE)/;

export function statusTone(status: string | null | undefined): Tone {
  const code = (status ?? "").toUpperCase().replaceAll(" ", "_");
  if (!code || code === "DRAFT") return "grey";
  if (RED.test(code)) return "red";
  if (AMBER.test(code)) return "amber";
  if (/^(INACTIVE|ARCHIVED|SUPERSEDED|RETIRED|DISPOSED|EXITED|WITHDRAWN|LEFT)$/.test(code)) return "grey";
  if (GREEN.test(code)) return "green";
  if (BLUE.test(code)) return "blue";
  return "grey";
}
