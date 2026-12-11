import type { FeedCard } from "./signal-feed";

export interface SignalRecipient {
  name: string;
  email: string;
  company: string;
  urid?: string;
}

/** Seed the shared reviewed composer; picking a person never sends or logs an email. */
export function signalShareContext(card: FeedCard, person: SignalRecipient) {
  const source = card.sourceUrl && !card.sourceIsSearch ? `Article: ${card.sourceUrl}` : "";
  return {
    sourceKind: "note" as const,
    sourceId: `signal:${card.storedId || card.id}:${person.urid || person.email || person.name}`.slice(0, 200),
    title: `Share ${card.company}: ${card.headline}`.slice(0, 500),
    text: [`Share this signal with ${person.name}${person.company ? ` at ${person.company}` : ""}.`, card.headline, card.summary, source].filter(Boolean).join("\n\n"),
    people: [{ name: person.name, email: person.email }],
    portcos: [],
    focusCompany: person.company,
  };
}