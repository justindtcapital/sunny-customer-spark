import type { DellFilter, DellMotion, DellRow } from "./dell-leverage";

/** Unclassified items remain visible in Both, never guessed into a single motion. */
export function matchesQuarterMotion(motion: DellMotion | null, selected: DellFilter["motion"]): boolean {
  return selected === "Both" || motion === selected;
}

type MotionRow = Pick<DellRow, "company" | "motion" | "name" | "bu">;
const normalize = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const contains = (text: string, phrase: string) => ` ${normalize(text)} `.includes(` ${normalize(phrase)} `);

/** Explicit motion, then company-specific workstream/BU evidence, then a unique company motion.
 * Ambiguous bullets keep a neutral marker rather than making a false classification. */
export function quarterBulletMotion(text: string, rows: MotionRow[]): DellMotion | null {
  const explicitIn = /\bsell[\s-]*(?:in|to)\b/i.test(text);
  const explicitWith = /\bsell[\s-]*with\b/i.test(text);
  if (explicitIn !== explicitWith) return explicitIn ? "Sell-In" : "Sell-With";
  if (explicitIn && explicitWith) return null;

  const matching = rows.filter((r) => r.company && contains(text, r.company));
  if (!matching.length) return null;
  const evidence = matching.filter((r) => {
    const name = normalize(r.name);
    const bu = normalize(r.bu).replace(/^dell /, "");
    return (name.length >= 5 && name !== normalize(r.company) && contains(text, name))
      || (bu && bu !== "bu not set" && contains(text, bu));
  });
  const supported = new Set((evidence.length ? evidence : matching).map((r) => r.motion));
  return supported.size === 1 ? [...supported][0] ?? null : null;
}