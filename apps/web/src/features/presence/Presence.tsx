import type { PresenceUser } from "@collab/shared";
import type { RoomStatus } from "../editor/useFileRoom";

const STATUS_LABEL: Record<RoomStatus, string> = {
  connected: "Live",
  connecting: "Connecting…",
  disconnected: "Reconnecting…",
};

/** Connection status plus one avatar per person in the file (several tabs of one person count once). */
export function Presence({ status, people }: { status: RoomStatus; people: Array<PresenceUser & { clientId: number }> }) {
  const unique = [...new Map(people.map((p) => [p.id, p])).values()];
  return (
    <div className="presence">
      <span className={`status status-${status}`}>{STATUS_LABEL[status]}</span>
      <ul className="avatars" aria-label="People in this file">
        {unique.map((p) => (
          <li key={p.id} title={p.name} style={{ background: p.color }}>
            {p.name.slice(0, 1).toUpperCase()}
          </li>
        ))}
      </ul>
    </div>
  );
}
