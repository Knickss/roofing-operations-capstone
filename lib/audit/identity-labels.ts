import type { AuditReadEvent } from "./read";

type Identity = { id: string; name: string; roleLabel: string };
export function compareAuditIdentities(left: Identity, right: Identity) {
  return left.name.localeCompare(right.name, "en", { sensitivity: "base" }) || left.id.localeCompare(right.id);
}

export function auditIdentityLabel(identity: Identity) {
  return identity.name === "Not recorded"
    ? `Not recorded · ${identity.id}`
    : `${identity.name} · ${identity.roleLabel}`;
}

export function auditActorLabel(actor: AuditReadEvent["actor"]) {
  return actor.type === "SYSTEM" || actor.type === "UNAUTHENTICATED" ? actor.name : auditIdentityLabel(actor);
}

export function groupAuditActors(actors: readonly AuditReadEvent["actor"][]) {
  return [
    { label: "People", actors: actors.filter((actor) => actor.type === "USER" && actor.name !== "Not recorded") },
    { label: "System processes", actors: actors.filter((actor) => actor.type === "SYSTEM") },
    { label: "Unidentified / historical", actors: actors.filter((actor) => actor.type === null || actor.type === "UNAUTHENTICATED" || (actor.type === "USER" && actor.name === "Not recorded")) },
  ].map((group) => ({ ...group, actors: group.actors.sort(compareAuditIdentities) })).filter((group) => group.actors.length);
}
